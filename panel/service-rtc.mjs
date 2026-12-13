import http from 'node:http';
import { createRTCBridge, rtcBindAddresses, rtcOffer, RTC_TIMEOUT } from './rtc.mjs';
import { rtcHints, withHintCandidates } from './rtc-hints.mjs';
import { normalizeEntryBasePath } from './entry-path.mjs';
import { validFilePage } from './public/file-list.js';
import { FILE_DOWNLOAD_MAX } from './public/file-wire.js';

const error = (status, message, outcome = 'rejected') => Object.assign(Error(message), { status, outcome });
export const SERVICE_ACTIONS = Object.freeze({ state: ['GET', '/api/state'], diagnostics: ['GET', '/api/diagnostics'], files: ['GET', '/api/files'],
  'file-delete': ['POST', '/api/files/delete'],
  'forward-list': ['GET', '/api/forward'] });

// Fixed loopback requests reuse the HTTP authorization and quota checks. The
// client cannot supply a URL, credentials, headers, host, port or HTTP method.
export function localServiceRequest(port, headers, action, body, signal, entryBasePath = '/') {
  const route = SERVICE_ACTIONS[action];
  if (!Object.hasOwn(SERVICE_ACTIONS, action)) return Promise.reject(error(400, '不支持的服务操作'));
  const [method, path] = route;
  const prefix = normalizeEntryBasePath(entryBasePath).slice(0, -1);
  let query = '';
  let pageHeaders = {};
  if (action === 'files' && Object.hasOwn(body || {}, 'page')) {
    if (Object.keys(body).some(key => !['page', 'pageItems'].includes(key)) || !validFilePage(body.page) || Object.hasOwn(body, 'pageItems') && body.pageItems !== 1000) return Promise.reject(error(400, '文件列表分页参数无效'));
    if (body.pageItems === 1000) pageHeaders = { 'x-codex-file-page-items': '1000' };
    query = '?page=' + body.page;
  }
  const data = method === 'POST' ? JSON.stringify(body) : '';
  if (method === 'POST' && (!body || typeof body !== 'object' || Array.isArray(body) || Buffer.byteLength(data) > 1024)) return Promise.reject(error(400, '服务参数无效或过大'));
  return new Promise((resolve, reject) => {
    // Leave two seconds for framing, shared SCTP queues and the return trip
    // before the browser's eight-second RPC deadline.
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
    const transportError = err => err.status ? err : requestSignal.reason?.name === 'TimeoutError'
      ? Object.assign(error(504, '服务操作超时，结果未知，请刷新状态确认', 'unknown'), { code: 'local_http_timeout' })
      : Object.assign(error(502, '服务连接中断，操作结果未知，请刷新状态确认', 'unknown'), { code: 'local_http_error' });
    const req = http.request({ host: '127.0.0.1', port, path: prefix + path + query, method, signal: requestSignal,
      headers: { ...headers, ...pageHeaders, ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } }, res => {
      const chunks = []; let size = 0;
      res.on('data', chunk => { size += chunk.length; if (size > 240 * 1024) res.destroy(error(503, '服务响应过大，请使用 HTTPS', method === 'POST' ? 'unknown' : 'rejected')); else chunks.push(chunk); });
      res.once('error', err => reject(transportError(err))); res.once('end', () => {
        try { const result = JSON.parse(Buffer.concat(chunks).toString());
          if (res.statusCode !== 200) throw error(res.statusCode, result.error || '服务操作失败', result.outcome || (method === 'POST' && res.statusCode >= 500 ? 'unknown' : 'rejected'));
          resolve(result);
        } catch (err) { reject(err); }
      });
    });
    req.once('error', err => reject(transportError(err)));
    req.end(data);
  });
}

// At most eight peers (including closing), four per role, two per login.
// No desktop owner, VNC, terminal, shell input, action queue or persisted state.
export function createServiceRTC({ config, authorized, port, connectFiles, helperDownloads = false, turn }) {
  const entries = new Set(), pages = new Map(); let stopped = false;
  async function negotiate({ token, session, viewer, body, headers, signal }) {
    if (!config.webrtc) throw error(404, '服务端已关闭直连');
    if (stopped || !authorized(token)) throw error(401, '登录已失效');
    if (!/^[a-f0-9-]{16,64}$/.test(viewer || '') || Object.keys(body).some(key => !['type', 'sdp', 'hints', 'recheck', 'trickle', 'answerTrickle'].includes(key)) || body.recheck !== undefined && body.recheck !== true) throw error(400, '服务协商参数无效');
    let hints, initialOffer, offer;
    let ice;
    try {
      hints = rtcHints(body.hints); ice = await turn?.();
      initialOffer = rtcOffer(body, { ipv6: !!config.webrtcIPv6, relay: ice?.relay, hints: [hints.browser] });
      offer = withHintCandidates(initialOffer, hints.browser, { ipv6: !!config.webrtcIPv6 });
    }
    catch (err) { throw error(400, err.message); }
    const base = session.hash + ':' + viewer, key = base + (body.recheck ? ':candidate' : '');
    if (stopped || signal.aborted || !authorized(token)) throw error(401, '登录或协商已失效');
    const previous = pages.get(key);
    // The browser may retry on wake after its channel deadline. Its answered
    // offer can still hold a slot until the broader server negotiation timer.
    // Preserve established peers and offers that still have time to connect.
    if (previous?.answeredAt !== undefined && !previous.peer.hasControlChannel && performance.now() - previous.answeredAt >= RTC_TIMEOUT) {
      await previous.close();
      if (stopped || signal.aborted || !authorized(token)) throw error(401, '登录或协商已失效');
    }
    if (pages.has(key)) throw error(429, '本页面服务直连仍在运行');
    const role = session.role || 'admin';
    if (entries.size >= 8 || [...entries].filter(e => e.role === role).length >= 4 || [...entries].filter(e => e.session === session.hash).length >= 2) throw error(429, '服务直连名额已满，继续使用 HTTPS');
    const controller = new AbortController(), entry = { key, candidate: body.recheck === true, role, session: session.hash, token, peer: null };
    let candidateTimer;
    const valid = () => !stopped && !controller.signal.aborted && !signal.aborted && pages.get(entry.key) === entry && !!authorized(token);
    entry.close = () => {
      if (entry.closing) return entry.closing;
      clearTimeout(candidateTimer);
      entry.closing = Promise.resolve().then(() => entry.peer?.destroy()).finally(() => entries.delete(entry));
      controller.abort(); if (pages.get(entry.key) === entry) pages.delete(entry.key);
      return entry.closing;
    };
    entries.add(entry); pages.set(key, entry);
    if (entry.candidate) candidateTimer = setTimeout(() => { void entry.close(); }, 26000).unref();
    signal.addEventListener('abort', () => { void entry.close(); }, { once: true });
    try {
      const binds = rtcBindAddresses(config, hints.server, { offer });
      entry.peer = createRTCBridge({ ...binds, remoteHints: [hints.browser], localHint: hints.server, answerTrickle: body.answerTrickle === true, iceServers: ice?.iceServers || [], stunUrl: config.webrtcStunUrl, relay: ice?.relay, turnCa: config.selfhostCaBundle, serviceOnly: true, valid, closed: () => { void entry.close(); },
        ...(connectFiles ? { connectFiles: (channel, live, fail) => { if (entry.candidate) { void entry.close(); return; } return connectFiles(channel, live, headers, controller.signal, fail); } } : {}),
        performControl: async (action, value, live) => {
          if (!valid() || !live()) throw error(401, '登录或服务连接已失效');
          if (action === 'ping') return { ready: true, filesProtocol: connectFiles ? 1 : 0, filesWindow: connectFiles ? 16 : 4, filesDownloadMax: connectFiles ? FILE_DOWNLOAD_MAX : 0, filesDownloadVersion: connectFiles ? 1 : 0, filesAckPressure: connectFiles ? 1 : 0, helperDownloadsProtocol: connectFiles && helperDownloads ? 1 : 0 };
          if (action === 'promote') {
            if (!entry.candidate) throw error(409, '服务连接已变化');
            const previous = pages.get(base);
            clearTimeout(candidateTimer);
            pages.delete(entry.key); entry.key = base; entry.candidate = false; pages.set(base, entry);
            void previous?.close(); return { promoted: true };
          }
          if (entry.candidate) throw error(409, '候选连接尚未启用');
          const result = await localServiceRequest(port(), headers, action, value, controller.signal, config.entryBasePath);
          if (!valid() || !live()) throw error(401, '登录或服务连接已失效');
          return result;
        } });
      const answer = withHintCandidates(await entry.peer.answer(offer, body.trickle ? initialOffer : undefined), hints.server, { ipv6: !!binds.ipv6Address });
      if (!valid()) throw error(401, '登录或协商已失效');
      entry.answeredAt = performance.now();
      return answer;
    } catch (err) { await entry.close(); throw err; }
  }
  function addCandidates({ token, session, viewer, body }) {
    if (stopped || !/^[a-f0-9-]{16,64}$/.test(viewer || '')) return false;
    const base = session.hash + ':' + viewer;
    for (const key of [base, base + ':candidate']) {
      const entry = pages.get(key);
      if (entry?.token === token && entry.peer?.trickleId === body.id) return entry.peer.addCandidates(body);
    }
    return false;
  }
  function revalidate() { for (const entry of entries) if (!authorized(entry.token)) void entry.close(); }
  const timer = setInterval(revalidate, 1000).unref();
  return { negotiate, addCandidates, revalidate, async close() { stopped = true; clearInterval(timer); await Promise.allSettled([...entries].map(e => e.close())); } };
}
