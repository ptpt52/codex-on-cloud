import http from 'node:http';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuth, cookieToken, sessionCookie } from '../panel/auth.mjs';
import { canonicalLoginUsername, createLoginIdentity, renderLoginForm } from '../panel/login-identity.mjs';
import { SelfhostRegistry } from './registry.mjs';
import { ROUTE_AUTH_LIMITS, selfhostError } from './protocol.mjs';
import { TURN_TTL_MS, turnCredentials } from './turn.mjs';
import { clientAddress, loopbackAddress } from './client-address.mjs';
import { frpsProxyProbe } from './frps-admin.mjs';
import { HELP_PAGE_CSP, readHelpPage } from './help-page.mjs';
import { loadedBackendVersion } from '../native/backend-version.mjs';
import { createJSONBodies, closeUnreadBody, hasRequestBody } from '../panel/json-body.mjs';

const backendVersion = await loadedBackendVersion('center');

const PUBLIC = fileURLToPath(new URL('./public/', import.meta.url));
const ASSETS = new Map([
  ['/', ['home.html', 'text/html; charset=utf-8']],
  ['/home.js', ['home.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/admin/', ['index.html', 'text/html; charset=utf-8']],
  ['/admin/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/admin/styles.css', ['styles.css', 'text/css; charset=utf-8']],
]);
const BODY_LIMIT = 16 * 1024, PLUGIN_LIMIT = 128 * 1024;
export const CENTER_REQUEST_LIMITS = Object.freeze({ public: 32, internal: 32 });
export const CENTER_CONNECTION_LIMITS = Object.freeze({ total: 256, public: 224, internal: 32 });
const INTERNAL_PATHS = new Set(['/internal/frp-plugin', '/internal/route-auth', '/internal/healthz']);

function reply(res, status, value, headers = {}) {
  if (res.headersSent || res.destroyed) return;
  closeUnreadBody(res.req, res);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(value));
}

async function assets(helpFile, login, publicDirectory) {
  const result = new Map(); let total = 0;
  const help = helpFile ? await readHelpPage(helpFile, { optional: true }) : null;
  for (const [route, [name, type]] of ASSETS) {
    const handle = await open(join(publicDirectory, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let bytes;
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 512 * 1024 || stat.mode & 0o022) throw Error('中心前端资源权限或大小无效');
      bytes = await handle.readFile();
      if (bytes.length !== stat.size || bytes.length > 512 * 1024) throw Error('中心前端资源正在修改或超过限制');
    } finally { await handle.close(); }
    total += bytes.length; if (total > 1024 * 1024) throw Error('中心前端资源超过 1 MiB');
    if (route === '/') bytes = Buffer.from(bytes.toString('utf8').replace('<!-- custom-help-entry -->', help ? '<a id="help-entry" class="quiet home-admin" href="/help/">使用帮助</a>' : ''));
    if (route === '/admin/') bytes = Buffer.from(renderLoginForm(bytes.toString('utf8'), login, '/admin/api/login'));
    result.set(route, { bytes, type });
  }
  if (help) result.set('/help/', { bytes: help, type: 'text/html; charset=utf-8', csp: HELP_PAGE_CSP });
  return result;
}

export async function createSelfhostCenter({
  origin, host = '127.0.0.1', port = 36180, internalPort, dataDir, stateFile = join(dataDir, 'state.json'),
  username = 'admin', password, publicHost = new URL(origin).hostname, frpServerPort = 7000, frpTlsServerName = publicHost,
  frpToken, turnSecret, turnRealm = publicHost, turnTtlMs = TURN_TTL_MS, closeTunnel = async () => {}, sessionMs = 7 * 24 * 60 * 60 * 1000,
  frpsAdmin, turnRelay, helpFile, publicDirectory = PUBLIC,
} = {}) {
  const parsed = new URL(origin);
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) throw Error('中心 PUBLIC_ORIGIN 必须是 HTTP(S) 根地址');
  if (!password || typeof password !== 'string' || password.length < 16 || password.length > 512) throw Error('中心管理员密码长度无效');
  if (internalPort !== undefined && (!Number.isInteger(internalPort) || internalPort < 0 || internalPort > 65535 || internalPort !== 0 && internalPort === port)) throw Error('中心内部监听端口无效或与公共监听重复');
  if (!frpToken || typeof frpToken !== 'string' || frpToken.length < 16 || frpToken.length > 512 || /[\r\n\0]/.test(frpToken)) throw Error('frp 接入密钥长度无效');
  const authConfig = { dataDir, username, password, sessionMs, secureCookies: parsed.protocol === 'https:', nodeId: 'center_admin', entryBasePath: '/admin/', sessionRevision: 'codex-selfhost-admin-v2' };
  const login = createLoginIdentity(username, 'center');
  const web = await assets(helpFile, login, publicDirectory), auth = await createAuth(authConfig);
  const registry = await new SelfhostRegistry({ file: stateFile, host: publicHost, onClose: closeTunnel }).open();
  const proxyOnline = frpsAdmin ? frpsProxyProbe(frpsAdmin) : undefined;
  const failures = new Map(), joinRequests = new Map(), turnRequests = new Map(), publicRequests = new Map();
  // Public bodies and operations cannot consume the slots for frps Ping/Login
  // and Caddy's internal route authorization. Both classes have fixed bounds.
  const bodies = { public: createJSONBodies(), internal: createJSONBodies() };
  const requests = { public: 0, internal: 0 }, admitted = new WeakMap();
  let routeAuthRequests = 0;
  const connections = { public: new Set(), internal: new Set() }, connectionKinds = new WeakMap();
  const admitConnection = (socket, kind) => {
    const previous = connectionKinds.get(socket);
    if (previous === kind) return true;
    if (connections[kind].size >= CENTER_CONNECTION_LIMITS[kind]) return false;
    if (previous) connections[previous].delete(socket);
    else socket.once('close', () => {
      connections[connectionKinds.get(socket)].delete(socket); connectionKinds.delete(socket);
    });
    connections[kind].add(socket); connectionKinds.set(socket, kind);
    return true;
  };
  const jsonBody = (req, limit) => bodies[admitted.get(req)].read(req, limit);
  const allowedHosts = new Set([parsed.host.toLowerCase()]);
  const internalHosts = new Set([`127.0.0.1:${Number(port)}`, `localhost:${Number(port)}`]);
  if (internalPort !== undefined) for (const hostname of ['127.0.0.1', 'localhost']) internalHosts.add(`${hostname}:${internalPort}`);
  let closing = false, timer, loginBusy = 0;

  const hostAllowed = req => allowedHosts.has(String(req.headers.host || '').toLowerCase()) || loopbackAddress(req.socket.remoteAddress) && internalHosts.has(String(req.headers.host || '').toLowerCase());
  const originAllowed = req => req.headers.origin === parsed.origin;
  const session = req => auth.get(cookieToken(req.headers.cookie, authConfig));
  const requireSession = req => {
    const value = session(req); if (!value) throw selfhostError(401, '请先登录中心管理页');
    return value;
  };
  const requireWrite = (req, value = requireSession(req)) => {
    if (!originAllowed(req)) throw selfhostError(403, '请求来源无效');
    if (req.headers['x-csrf-token'] !== value.csrf) throw selfhostError(403, '请求验证失败，请刷新后重试');
    return value;
  };
  const rate = (map, key, limit, windowMs, now = Date.now()) => {
    const previous = map.get(key), value = previous?.until > now ? previous : { count: 0, until: now + windowMs };
    value.count++; map.set(key, value);
    if (map.size > 1024) map.delete(map.keys().next().value);
    if (value.count > limit) throw selfhostError(429, '请求过于频繁，请稍后再试');
  };

  async function plugin(req, res) {
    if (!loopbackAddress(req.socket.remoteAddress)) throw selfhostError(403, '内部接口不可公开访问');
    const url = new URL(req.url, 'http://internal'), body = await jsonBody(req, PLUGIN_LIMIT), content = body.content || {};
    if (process.env.SELFHOST_PLUGIN_DEBUG === '1') {
      console.error('[selfhost-plugin]', JSON.stringify({ op: url.searchParams.get('op'), keys: Object.keys(content), proxy: content.proxy_name, type: content.proxy_type, domains: content.custom_domains, locations: content.locations, metaKeys: content.metas ? Object.keys(content.metas) : content.user?.metas ? Object.keys(content.user.metas) : [], runId: content.run_id || content.user?.run_id || '' }));
    }
    const allowed = await (async () => {
      if (url.searchParams.get('op') === 'Login') return registry.authorizeLogin({ metas: content.metas, runId: content.run_id, source: content.client_address, proxyOnline });
      if (url.searchParams.get('op') === 'NewProxy') return registry.authorizeProxy({ metas: content.user?.metas, runId: content.user?.run_id, name: content.proxy_name, type: content.proxy_type, customDomains: content.custom_domains, subdomain: content.subdomain, locations: content.locations, httpUser: content.http_user, httpPwd: content.http_pwd, hostHeaderRewrite: content.host_header_rewrite, routeByHTTPUser: content.route_by_http_user, headers: content.headers, responseHeaders: content.response_headers });
      if (url.searchParams.get('op') === 'Ping') return registry.authorizePing({ metas: content.user?.metas, runId: content.user?.run_id });
      if (url.searchParams.get('op') === 'CloseProxy') { await registry.closeProxy({ metas: content.user?.metas, runId: content.user?.run_id }); return true; }
      return false;
    })();
    return reply(res, 200, allowed ? { reject: false, unchange: true } : { reject: true, reject_reason: '节点授权无效、已撤销或名称已占用' });
  }

  async function route(req, res) {
    if (!hostAllowed(req)) throw selfhostError(400, '访问域名未配置');
    if (['GET', 'HEAD'].includes(req.method) && hasRequestBody(req)) throw selfhostError(400, '此请求不接受正文');
    const url = new URL(req.url, 'http://internal'); let path = url.pathname;
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'same-origin');
    res.setHeader('x-frame-options', 'DENY');
    if (parsed.protocol === 'https:') res.setHeader('strict-transport-security', 'max-age=31536000');
    if (path === '/internal/healthz' && req.method === 'GET') {
      if (!loopbackAddress(req.socket.remoteAddress)) throw selfhostError(403, '内部接口不可公开访问');
      return reply(res, 200, { ok: true, isolated: internalPort !== undefined });
    }
    if (path === '/internal/frp-plugin') {
      if (req.method !== 'POST') throw selfhostError(405, '只允许 POST');
      return plugin(req, res);
    }
    if (path === '/internal/route-auth' && req.method === 'GET') {
      if (!loopbackAddress(req.socket.remoteAddress)) throw selfhostError(403, '内部接口不可公开访问');
      const requestPath = url.searchParams.get('path') || '', matched = requestPath.match(/^\/node\/([a-z0-9-]{1,48})\//);
      if (!matched) throw selfhostError(404, '节点路径不存在');
      const allowed = await registry.routeAllowed(matched[1]);
      res.writeHead(allowed ? 204 : 503, { 'cache-control': 'no-store', ...(allowed ? {} : { 'x-selfhost-node': 'offline' }) });
      return res.end();
    }
    if (path === '/healthz' && req.method === 'GET') return reply(res, 200, { ok: true });
    if (path === '/admin/api/login' && req.method === 'POST') {
      if (!originAllowed(req)) throw selfhostError(403, '请求来源无效');
      const client = clientAddress(req); rate(failures, client, 8, 15 * 60_000);
      const body = await jsonBody(req, 4096);
      if (loginBusy >= 2) throw selfhostError(429, '正在验证密码，请稍后重试');
      loginBusy++; let valid;
      try { valid = await auth.verify(canonicalLoginUsername(body.username, login), body.password); }
      finally { loginBusy--; }
      if (!valid) throw selfhostError(401, '管理员用户名或密码错误');
      failures.delete(client);
      const created = await auth.create({ role: 'admin', verification: body.verification === true });
      if (closing || res.destroyed || !auth.get(created.token)) throw selfhostError(401, '登录已失效，请重新登录');
      return reply(res, 200, { ok: true, csrf: created.session.csrf, username }, { 'set-cookie': [created.cookie, sessionCookie('', { ...authConfig, nodeId: 'center', entryBasePath: '/' }, true)] });
    }
    if (path === '/api/join' && req.method === 'POST') {
      const client = clientAddress(req); rate(joinRequests, client, 60, 60_000);
      const body = await jsonBody(req, 8192);
      const valid = () => { if (closing || req.aborted || res.destroyed) throw selfhostError(409, '节点接入操作已取消'); };
      const joined = await registry.join({ ...body, source: client }, { valid });
      return reply(res, 200, { ...joined, origin: parsed.origin, proxyHost: publicHost, turnEndpoint: turnSecret ? parsed.origin + '/api/turn-credentials' : null, frp: { serverAddr: publicHost, serverPort: frpServerPort, tlsServerName: frpTlsServerName, token: frpToken } });
    }
    if (path === '/api/join-result' && req.method === 'POST') {
      rate(joinRequests, clientAddress(req), 60, 60_000);
      return reply(res, 200, registry.enrollmentResult(await jsonBody(req, 4096)));
    }
    if (path === '/api/turn-credentials' && req.method === 'POST') {
      if (!turnSecret) throw selfhostError(503, 'TURN 尚未启用');
      rate(turnRequests, clientAddress(req), 120, 60_000);
      const body = await jsonBody(req, 4096), allowed = await registry.turnAuthorized(body);
      if (!allowed) throw selfhostError(401, '节点授权、连接状态或凭据无效');
      return reply(res, 200, turnCredentials({ secret: turnSecret, slug: body.slug, realm: turnRealm, ttlMs: turnTtlMs, relay: turnRelay }));
    }
    if (path === '/api/leave' && req.method === 'POST') {
      rate(joinRequests, clientAddress(req), 60, 60_000);
      const body = await jsonBody(req, 4096);
      const valid = () => { if (closing || req.aborted || res.destroyed) throw selfhostError(409, '节点退出操作已取消'); };
      return reply(res, 200, await registry.leave(body, { valid }));
    }

    if (path === '/api/public/nodes' && req.method === 'GET') {
      rate(publicRequests, clientAddress(req), 120, 60_000);
      return reply(res, 200, { nodes: registry.publicNodes() });
    }
    if (path === '/admin' && req.method === 'GET') {
      res.writeHead(308, { location: '/admin/', 'cache-control': 'no-store' }); return res.end();
    }
    if (path === '/help' && web.has('/help/') && req.method === 'GET') {
      res.writeHead(308, { location: '/help/', 'cache-control': 'no-store' }); return res.end();
    }
    // Revoke the legacy root cookie; the new revision also invalidates its stored sessions.
    if (path === '/' || path.startsWith('/admin/')) res.setHeader('set-cookie', sessionCookie('', { ...authConfig, nodeId: 'center', entryBasePath: '/' }, true));
    const asset = web.get(path);
    if (asset && req.method === 'GET') {
      res.setHeader('content-security-policy', asset.csp || "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
      res.writeHead(200, { 'content-type': asset.type, 'content-length': asset.bytes.length, 'cache-control': 'no-store' });
      return res.end(asset.bytes);
    }

    if (!path.startsWith('/admin/')) throw selfhostError(404, '资源不存在');
    path = path.slice('/admin'.length);
    const current = requireSession(req);
    // Recheck after a slow body, queued registry operation, and immediately
    // before the atomic state commit. A prior check cannot authorize later work.
    const valid = () => {
      requireWrite(req);
      if (closing || res.destroyed) throw selfhostError(409, '管理操作已取消');
    };
    const adminReply = (status, value) => { requireSession(req); return reply(res, status, value); };
    if (path === '/api/backend-version' && req.method === 'GET') return adminReply(200, { protocol: 1, components: { center: backendVersion } });
    const mutate = async (limit, action) => {
      requireWrite(req, current); const body = await jsonBody(req, limit); valid();
      return adminReply(200, await action(body, { valid }));
    };
    if (path === '/api/me' && req.method === 'GET') return reply(res, 200, { username, csrf: current.csrf, host: parsed.host });
    if (path === '/api/logout' && req.method === 'POST') {
      requireWrite(req, current); await auth.revoke(cookieToken(req.headers.cookie, authConfig));
      return reply(res, 200, { ok: true }, { 'set-cookie': sessionCookie('', authConfig, true) });
    }
    if (path === '/api/overview' && req.method === 'GET') return adminReply(200, { ...await registry.snapshot(), username, csrf: current.csrf, host: parsed.host, turn: !!turnSecret });
    if (path === '/api/status' && req.method === 'GET') return adminReply(200, { ...await registry.status(), host: parsed.host, turn: !!turnSecret });
    if (path === '/api/keys' && req.method === 'GET') { const { revision, keys } = await registry.snapshot(); return adminReply(200, { revision, keys }); }
    if (path === '/api/keys' && req.method === 'POST') {
      requireWrite(req, current); const body = await jsonBody(req, 4096); valid();
      return adminReply(201, await registry.createKey(body, { valid }));
    }
    const reissue = path.match(/^\/api\/keys\/([a-f0-9]{32})\/reissue$/);
    if (reissue && req.method === 'POST') return mutate(4096, (body, options) => registry.reissueKey(reissue[1], body, options));
    const key = path.match(/^\/api\/keys\/([a-f0-9]{32})$/), node = path.match(/^\/api\/nodes\/([a-z0-9-]{1,48})\/disconnect$/);
    if (key && req.method === 'PATCH') return mutate(4096, (body, options) => registry.updateKey(key[1], body, options));
    if (key && req.method === 'DELETE') return mutate(1024, (body, options) => registry.revoke(key[1], body, options));
    if (node && req.method === 'POST') return mutate(1024, (body, options) => registry.disconnect(node[1], body, options));
    throw selfhostError(404, '资源不存在');
  }

  const handleRequest = internalListener => (req, res) => {
    const reject = (error, close = false) => {
      if (close) {
        res.shouldKeepAlive = false; res.setHeader('connection', 'close');
        res.once('finish', () => req.destroy());
      }
      if (!error.status) console.error(`[selfhost] ${error.name}: request failed`);
      reply(res, error.status || 503, { error: error.status ? error.message : '中心服务暂时不可用', outcome: error.outcome || (['GET', 'HEAD'].includes(req.method) ? 'rejected' : 'unknown') });
    };
    let path;
    try { path = new URL(req.url, 'http://internal').pathname; } catch { reject(selfhostError(400, '请求路径无效'), true); return; }
    if (internalPort !== undefined && internalListener !== INTERNAL_PATHS.has(path)) { reject(selfhostError(404, '资源不存在'), true); return; }
    if (internalListener && !loopbackAddress(req.socket.remoteAddress)) { reject(selfhostError(403, '内部接口不可公开访问'), true); return; }
    // Keep idle sockets charged, and reclassify Caddy's reused connections for
    // each request. Only trusted local internal routes can use reserved slots.
    const kind = INTERNAL_PATHS.has(path) && loopbackAddress(req.socket.remoteAddress) && hostAllowed(req) ? 'internal' : 'public';
    const routeAuth = kind === 'internal' && path === '/internal/route-auth';
    if (closing || !admitConnection(req.socket, kind) || requests[kind] >= CENTER_REQUEST_LIMITS[kind] || routeAuth && routeAuthRequests >= ROUTE_AUTH_LIMITS.requests) { reject(selfhostError(503, '中心请求繁忙或正在关闭，请稍后重试'), true); return; }
    requests[kind]++; admitted.set(req, kind);
    if (routeAuth) routeAuthRequests++;
    // Keep abandoned reads charged until registry work actually settles. A
    // proxy timeout cannot create another unbounded tail on its storage queue.
    void route(req, res).catch(reject).finally(() => { requests[kind]--; if (routeAuth) routeAuthRequests--; admitted.delete(req); });
  };
  // The native default sweep is 30 seconds; keep the actual header release
  // close to the configured 10-second deadline on both listeners.
  const httpOptions = { connectionsCheckingInterval: 1000 };
  const server = http.createServer(httpOptions, handleRequest(false));
  const internalServer = internalPort === undefined ? undefined : http.createServer(httpOptions, handleRequest(true));
  for (const listener of [server, internalServer].filter(Boolean)) {
    listener.requestTimeout = 30_000; listener.headersTimeout = 10_000; listener.maxHeadersCount = 64;
    listener.maxConnections = internalServer ? listener === server ? CENTER_CONNECTION_LIMITS.public : CENTER_CONNECTION_LIMITS.internal : CENTER_CONNECTION_LIMITS.total;
  }
  timer = setInterval(() => { if (!closing) void registry.sweep().catch(() => {}); }, 5000); timer.unref();
  return {
    server, internalServer, registry,
    async close() {
      if (closing) return; closing = true; clearInterval(timer);
      bodies.public.close(); bodies.internal.close();
      await Promise.all([server, internalServer].filter(listener => listener?.listening).map(listener => new Promise(resolve => { listener.close(resolve); listener.closeAllConnections(); })));
      await auth.close();
    },
  };
}
