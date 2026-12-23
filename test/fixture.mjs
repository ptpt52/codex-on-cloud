import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { readUploadHeaders } from '../panel/public/file-upload.js';
import { createPanel } from '../panel/server.mjs';
import { createDesktopControls } from '../native/desktop-controls.mjs';
import { createManagerServer } from '../native/manager-server.mjs';
import { createDesktopActionServer } from '../native/desktop-actions.mjs';
import { readBackendRevisions } from '../native/backend-version.mjs';
import { readPreferences } from '../native/preferences.mjs';
import { viewportSize } from '../native/viewport.mjs';


const sourceVersions = await readBackendRevisions(), fileVersionStartedAt = Date.now();

export function browserFixture(options = {}) {
  return fixture({ fastConnect: true, seamless: true, ...options });
}

export async function fixture({ mode = 'desktop', hostHealth, maxTerminals = 4, port = 0, dataDir, username = 'admin', password = 'test_password_very_long_123', sessionMs, rfb = false, rfbSize, rfbFrameHook, rfbResumeHook, rfbUpdates = false, rfbContinuous = false, webrtc = false, fastConnect = false, seamless = false, webrtcIPv6 = false, webrtcIPv6Address, webrtcStunUrl = '', viewport = false, viewportMaximum, viewportHook, tunnelDiagnosticsUrl, serviceDiagnostics, inputHook, desktopHook, applyHook, fileDownloadHook, clipboardHook, terminalHook, terminalReadyHook, terminalViewHook, terminalHistory = '', terminalHistoryHook, terminalHistoryAlternate = false, terminalMaxCols = 500, forwardPorts = [22], forwardDownloadDir, forwardPeerFactory, uiRoot, nodeId = '', sharedEntry = false, gatewayNode = null, selfhostNode = null, publicOrigin = '', entryBasePath = '/' } = {}) {
  const directory = dataDir || await mkdtemp(join(tmpdir(), 'codex-cloud-test-'));
  const received = [];
  const inputCalls = [];
  const clipboardReads = [];
  const clipboardText = { clipboard: '', primary: '' };
  const terminalInputs = [], terminalSizes = [], terminalViews = [], terminalHistoryReads = [], terminalChildren = new Set(); let terminalConnections = 0;
  const terminalGeometry = { maxCols: terminalMaxCols };
  const files = new Map();
  const fileVersions = new WeakMap(); let fileGeneration = 0;
  const fileVersion = bytes => { if (!fileVersions.has(bytes)) fileVersions.set(bytes, createHash('sha256').update(String(++fileGeneration)).digest('hex')); return fileVersions.get(bytes); };
  const screenGeometry = { width: rfbSize?.width ?? 1600, height: rfbSize?.height ?? 1600 };
  const managementStats = { saves: 0, restarts: 0, resumes: 0, fontChanges: 0, maximizes: 0, restores: 0, viewportResizes: 0, folderOpens: 0 };
  const tunnel = { tunnelID: 'private-tunnel-id', connectorID: 'private-connector-id', connections: [
    { isConnected: true, protocol: 1, edgeAddress: '2001:db8::1' }, { isConnected: true, protocol: 1, edgeAddress: '2001:db8::2' },
    { isConnected: true, protocol: 1, edgeAddress: '192.0.2.1' }, { isConnected: false, edgeAddress: '192.0.2.2' },
  ] };
  const upstream = http.createServer(async (req, res) => {
    received.push({ method: req.method, url: req.url, headers: req.headers });
    const chunks = []; try { for await (const chunk of req) chunks.push(chunk); } catch (error) { if (req.destroyed) { res.destroy(); return; } throw error; }
    const body = Buffer.concat(chunks);
    if (req.url === '/diag/tunnel') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify(tunnel)); }
    if (req.url === '/health') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ ready: true, version: '模拟桌面 · 仅供测试', uploadProtocol: 1, quotaProtocol: 1 })); }
    if (req.url === '/backend-version') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ protocol: 1, component: 'files', revision: sourceVersions.files, startedAt: fileVersionStartedAt, pid: process.pid })); }
    if (req.url === '/files') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ uploadProtocol: 1, deleteProtocol: 1, quotaProtocol: 1, truncated: files.size > 1000, files: [...files].slice(0, 1000).map(([name, content]) => ({ name, size: content.length, modified: 1, version: fileVersion(content) })) })); }
    if (req.url.startsWith('/files/')) {
      const name = decodeURIComponent(req.url.slice('/files/'.length));
      if (req.method === 'DELETE') {
        res.setHeader('content-type', 'application/json');
        if (!files.has(name) || req.headers['if-match'] !== '"' + fileVersion(files.get(name)) + '"') { res.writeHead(412); return res.end(JSON.stringify({ error: '文件已变化，未删除；请刷新后重新选择' })); }
        files.delete(name); return res.end(JSON.stringify({ ok: true, name }));
      }
      if (req.method === 'PUT') {
        res.setHeader('content-type', 'application/json');
        let options; try { options = readUploadHeaders(req.headers); } catch (error) { res.writeHead(400); return res.end(JSON.stringify({ error: error.message })); }
        const existing = files.get(name);
        if (req.headers['x-codex-upload-quota'] === 'temporary-v1' && (files.size > 1000 || files.size >= 1000 && !(options.mode === 'replace' && existing) || [...files.values()].reduce((sum, content) => sum + content.length, 0) - (options.mode === 'replace' ? existing?.length || 0 : 0) + body.length > 1024 * 1024 * 1024)) { res.writeHead(413); return res.end(JSON.stringify({ error: '共享目录已达到临时上传配额上限' })); }
        if (options.mode === 'create' && existing) { res.writeHead(409); return res.end(JSON.stringify({ error: '已有同名文件，未覆盖' })); }
        if (options.mode === 'replace' && (!existing || fileVersion(existing) !== options.version)) { res.writeHead(412); return res.end(JSON.stringify({ error: '原文件已变化，未替换' })); }
        let actual = name;
        if (options.mode === 'rename') {
          const dot = name.lastIndexOf('.'), stem = dot > 0 ? name.slice(0, dot) : name, extension = dot > 0 ? name.slice(dot) : '';
          for (let index = 2; files.has(actual) && index <= 100; index++) actual = stem + ' (' + index + ')' + extension;
          if (files.has(actual)) { res.writeHead(409); return res.end(JSON.stringify({ error: '自动改名达到上限' })); }
        }
        files.set(actual, body); return res.end(JSON.stringify({ ok: true, name: actual, size: body.length }));
      }
      if (!files.has(name)) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: '文件不存在' })); }
      const content = files.get(name), etag = '"' + fileVersion(content) + '"';
      if (req.headers['if-match'] !== undefined && req.headers['if-match'] !== etag) {
        res.writeHead(412, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: '文件已变化，请刷新列表后重试' }));
      }
      res.setHeader('content-length', content.length); res.setHeader('etag', etag);
      if (fileDownloadHook) return fileDownloadHook(res, content);
      return res.end(content);
    }
    if (['/paste', '/key', '/terminal'].includes(req.url)) {
      received.at(-1).body = JSON.parse(body);
      res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ ok: true }));
    }
    res.writeHead(404); res.end();
  });
  const clients = new Set();
  let viewersPaused = false;
  let vncConnections = 0, vncFrames = 0, vncFullRequests = 0;
  const vnc = net.createServer(socket => {
    vncConnections++;
    clients.add(socket);
    socket.on('error', () => {});
    socket.once('close', () => clients.delete(socket));
    if (viewersPaused) return;
    if (!rfb) return socket.on('data', bytes => { received.push({ method: 'VNC', bytes }); socket.write(bytes); });
    // Minimal RFB fixture; browsers still use the real noVNC client and Unix socket bridge.
    socket.write('RFB 003.008\n');
    let phase = 0, pending = Buffer.alloc(0), sent = false, updateTimer;
    const send = full => {
      if (socket.destroyed) return;
      const width = full ? screenGeometry.width : 1, height = full ? screenGeometry.height : 1;
      const frame = Buffer.alloc(16 + width * height * 4);
      frame.writeUInt16BE(1, 2); frame.writeUInt16BE(width, 8); frame.writeUInt16BE(height, 10);
      for (let i = 16; i < frame.length; i += 4) frame.set([34, 48, 29, 0], i);
      vncFrames++; socket.write(frame);
    };
    socket.once('close', () => clearTimeout(updateTimer));
    socket.on('data', bytes => {
      pending = Buffer.concat([pending, bytes]);
      if (pending.length > 256 * 1024) return socket.destroy();
      if (phase === 0 && pending.length >= 12) { pending = pending.subarray(12); socket.write(Buffer.from([1, 1])); phase = 1; }
      if (phase === 1 && pending.length >= 1) { pending = pending.subarray(1); socket.write(Buffer.alloc(4)); phase = 2; }
      if (phase === 2 && pending.length >= 1) {
        pending = pending.subarray(1); phase = 3;
        const name = Buffer.from('SIMULATED DESKTOP - TEST ONLY');
        const header = Buffer.alloc(24);
        header.writeUInt16BE(screenGeometry.width, 0); header.writeUInt16BE(screenGeometry.height, 2);
        header.set([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0], 4);
        header.writeUInt32BE(name.length, 20); socket.write(Buffer.concat([header, name]));
      }
      if (phase !== 3) return;
      while (pending.length) {
        const type = pending[0];
        let length = { 0: 20, 2: 4, 3: 10, 4: 8, 5: 6, 6: 8, 150: 10 }[type];
        if (!length) { pending = Buffer.alloc(0); break; }
        if (pending.length < length) break;
        if (type === 2) length += pending.readUInt16BE(2) * 4;
        if (type === 6) length += pending.readUInt32BE(4);
        if (length > 256 * 1024) return socket.destroy();
        if (pending.length < length) break;
        const record = pending.subarray(0, length); pending = pending.subarray(length);
        if (type === 3) {
          if (!sent) {
            sent = true; vncFullRequests++;
            const first = () => { send(true); if (rfbContinuous && !socket.destroyed) socket.write(Buffer.from([150])); };
            if (rfbFrameHook) void Promise.resolve(rfbFrameHook()).then(first, () => socket.destroy()); else first();
          } else if (!record[1]) {
            vncFullRequests++;
            if (rfbResumeHook) void Promise.resolve(rfbResumeHook()).then(() => send(true), () => socket.destroy()); else send(true);
          } else if (rfbUpdates) {
            clearTimeout(updateTimer); updateTimer = setTimeout(() => send(false), 50);
          }
        } else if (type === 150 && rfbContinuous) {
          clearInterval(updateTimer);
          if (record[1] && rfbUpdates) updateTimer = setInterval(() => send(false), 50);
          else if (!record[1]) socket.write(Buffer.from([150]));
        }
      }
    });
  });
  const vncSocket = join(directory, 'vnc.sock');
  vnc.listen(vncSocket); await once(vnc, 'listening');
  upstream.listen(0, '127.0.0.1'); await once(upstream, 'listening');
  const upstreamUrl = `http://127.0.0.1:${upstream.address().port}`;
  const preferencesFile = join(directory, 'desktop-settings.json');
  const defaultPreferences = { width: 1600, height: viewport ? 3200 : 1600, fontSize: 15 };
  const maximum = viewportMaximum || { width: 1600, height: viewport ? 3200 : 1600 };
  const viewportControls = viewport ? {
    status: () => ({ supported: true, maximum, actual: { width: screenGeometry.width, height: screenGeometry.height } }),
    async refresh() { return this.status(); },
    async resize(value, options) {
      await viewportHook?.(value);
      const size = viewportSize(value, maximum, options); Object.assign(screenGeometry, size); managementStats.viewportResizes++;
      if (rfb) for (const socket of clients) {
        if (socket.destroyed) continue;
        const update = Buffer.alloc(16); update.writeUInt16BE(1, 2); update.writeUInt16BE(size.width, 8); update.writeUInt16BE(size.height, 10); update.writeInt32BE(-223, 12); socket.write(update);
      }
      return { actual: size, maximum };
    },
  } : undefined;
  let panePid = 4000, paneCommand = 'codex', mainName = '', terminalVisible = true, terminalChild, mainAlive = true, keeper = false;
  const auxiliary = new Map(); let activeWindow = '999', nextAuxPid = 4100;
  const controls = createDesktopControls({ root: directory, maxTerminals, runtime: directory, display: ':99', workspace: '/test-workspace', transfer: '/test-workspace/transfer',
    env: process.env, preferencesFile, defaultPreferences }, {
    viewport: viewportControls,
    actions: async (path, body) => {
      if (path !== '/transfer-directory' || Object.keys(body).length) throw Error('unsupported fixture action');
      managementStats.folderOpens++; return { ok: true };
    },
    performInput: async value => { inputCalls.push(value); const receipt = await inputHook?.(value); return receipt || (value.target === 'focused' ? { focus: { window: '123', target: 'terminal' } } : undefined); },
    readClipboard: async source => {
      clipboardReads.push(source);
      await clipboardHook?.(source);
      return { source, text: clipboardText[source], bytes: Buffer.byteLength(clipboardText[source]) };
    },
    sessionId: async () => '11111111-1111-4111-8111-111111111111',
    idleShell: async () => true,
    terminalParentPid: async pid => String(Number(pid) - 10000),
    launch: (id = 'main') => {
      if (id !== 'main') { const terminal = auxiliary.get(id); terminal.visible = true; return { exitCode: 0, signalCode: null }; }
      terminalVisible = true; terminalChild = { exitCode: null, signalCode: null }; return terminalChild;
    },
    run: async (command, args) => {
      await desktopHook?.(command, args);
      if (command === 'xdotool' && args[0] === 'getdisplaygeometry') return `${screenGeometry.width} ${screenGeometry.height}`;
      if (command === 'xdotool' && args[0] === 'search') {
        const id = args.at(-1).match(/terminal-(aux[1-7])/i)?.[1];
        if (id) return auxiliary.get(id)?.visible ? String(1000 + Number(id.slice(-1))) : '';
        return terminalVisible ? '999' : '';
      }
      if (command === 'xdotool' && args[0] === 'getactivewindow') return activeWindow;
      if (command === 'xdotool' && args[0] === 'getwindowpid') return args[1];
      if (command === 'xdotool' && args[0] === 'windowactivate') { activeWindow = args.at(-1); return ''; }
      if (command === 'xdotool' && args[0] === 'windowclose') { terminalVisible = false; if (terminalChild) terminalChild.exitCode = 0; managementStats.fontChanges++; return ''; }
      if (command === 'python3') { if (args[1] === 'maximize') managementStats.maximizes++; else managementStats.restores++; return ''; }
      if (command === 'systemctl') {
        managementStats.restarts++;
        Object.assign(screenGeometry, readPreferences(preferencesFile, defaultPreferences));
        panePid++; paneCommand = 'bash';
        for (const client of clients) client.destroy();
        return '';
      }
      if (command === 'tmux' && args.includes('respawn-pane')) { managementStats.resumes++; paneCommand = 'codex'; return ''; }
      if (command === 'tmux' && args.includes('set-environment')) return '';
      if (command === 'tmux' && args.includes('has-session')) {
        const session = args.at(-1);
        if ((keeper && session === '=codex-host') || (mainAlive && session === '=codex') || (session.startsWith('=codex-') && auxiliary.has(session.slice(7)))) return '';
        throw new Error('no session');
      }
      if (command === 'tmux' && args.includes('if-shell')) {
        const guard = args[args.indexOf('-F') + 3], action = args.at(-2);
        const match = guard.match(/,(codex(?:-aux[1-7])?):(%\d+):(\d+):1:1:0:0}/);
        if (!match) throw new Error('Unexpected mock tmux guard');
        const [, session, pane, pid] = match, id = session === 'codex' ? 'main' : session.slice(6);
        const current = id === 'main' ? mainAlive && { pid: panePid, pane: '%0' } : auxiliary.get(id);
        if (!current || String(current.pid) !== pid || (current.pane || `%${id.slice(-1)}`) !== pane) return 'STALE_TARGET';
        const rename = `set-option -t =${session}:0.0 @codex_cloud_name `;
        if (action.startsWith(rename)) {
          const label = JSON.parse(action.slice(rename.length).replace(/\\([$~])/g, '$1'));
          if (id === 'main') mainName = label; else current.name = label;
          return '';
        }
        if (action === 'new-session -d -s codex-host sleep infinity') { keeper = true; return ''; }
        if (action !== `kill-session -t =${session}`) throw new Error('Unexpected mock tmux action');
        if (id === 'main') { mainAlive = false; terminalVisible = false; if (terminalChild) terminalChild.exitCode = 0; }
        else auxiliary.delete(id);
        return '';
      }
      if (command === 'tmux' && args.includes('new-session')) {
        const session = args[args.indexOf('-s') + 1];
        if (session === 'codex') { mainAlive = true; panePid++; paneCommand = 'bash'; mainName = ''; return ''; }
        const id = session.replace('codex-', ''); auxiliary.set(id, { pid: nextAuxPid++, name: '', visible: false }); return '';
      }
      if (command === 'tmux' && args.includes('set-option')) {
        if (args.includes('history-limit')) return '';
        const id = args[args.indexOf('-t') + 1].replace('codex-', '');
        if (id === 'codex') { mainName = args.at(-1); return ''; }
        auxiliary.get(id).name = args.at(-1); return '';
      }
      if (command === 'tmux' && args.includes('list-clients')) return [terminalVisible ? '10999\t/dev/pts/0\tcodex' : '', ...[...auxiliary].filter(([, item]) => item.visible).map(([id]) => `${11000 + Number(id.slice(-1))}\t/dev/pts/${id.slice(-1)}\tcodex-${id}`)].filter(Boolean).join('\n');
      if (command === 'tmux' && args.includes('list-panes')) {
        if (args.at(-1).includes('#{pane_id}')) return [mainAlive ? `codex\t%0\t${panePid}\t${paneCommand}\t0\t0\t${mainName}` : '', ...[...auxiliary].map(([id, terminal]) => `codex-${id}\t%${id.slice(-1)}\t${terminal.pid}\tbash\t0\t0\t${terminal.name}`)].filter(Boolean).join('\n');
        return args.at(-1) === '#{pane_pid}' ? [mainAlive ? panePid : '', ...[...auxiliary.values()].map(item => item.pid), keeper ? 4999 : ''].filter(Boolean).join('\n') : [mainAlive ? `codex:0.0\t${panePid}\t${paneCommand}\t/test-workspace` : '', ...[...auxiliary].map(([id, terminal]) => `codex-${id}:0.0\t${terminal.pid}\tbash\t/test-workspace`), keeper ? 'codex-host:0.0\t4999\tsleep\t/test-workspace' : ''].filter(Boolean).join('\n');
      }
      throw new Error('Unexpected mock desktop command');
    },
  });
  const manager = createManagerServer('agent_secret_for_test_123', { ...controls,
    async apply(body) { await applyHook?.(); return controls.apply(body); },
    save(body) { const result = controls.save(body); managementStats.saves++; return result; } }, { health: hostHealth });
  const managerSocket = join(directory, 'manager.sock');
  manager.listen(managerSocket); await once(manager, 'listening');
  const desktopActionsSocket = join(directory, 'actions.sock');
  const actions = mode === 'desktop' ? createDesktopActionServer('agent_secret_for_test_123', { perform() { throw Error('unexpected fixture desktop action'); } }) : null;
  if (actions) { actions.listen(desktopActionsSocket); await once(actions, 'listening'); }
  const config = {
    uiRoot, uiValidate: false, mode, nodeId, sharedEntry, gatewayNode, selfhostNode, entryBasePath, host: '127.0.0.1', port, origin: '', secureCookies: false, hosts: new Set(),
    forwardPorts, forwardDownloadDir, forwardPeerFactory, agentPort: upstream.address().port,
    dataDir: directory, username, password,
    agentSecret: 'agent_secret_for_test_123', vncSocket, agentUrl: upstreamUrl,
    tunnelDiagnosticsUrl: tunnelDiagnosticsUrl ?? `${upstreamUrl}/diag/tunnel`,
    serviceDiagnostics: serviceDiagnostics || (async () => ({ available: true, panel: { state: 'active', restarts: 0, limited: false }, manager: { state: 'active', restarts: 0, limited: false }, actions: { state: 'active', restarts: 0, limited: false }, terminal: { state: 'active', restarts: 0, limited: false }, files: { state: 'active', restarts: 0, limited: false } })),
    managerSocket, desktopActionsSocket,
    transferDir: '/test-workspace/transfer', sessionMs: sessionMs || 604800000,
    webrtc, webrtcAddress: '127.0.0.1', fastConnect, streamProtocol: seamless ? 1 : 0,
    webrtcIPv6, webrtcIPv6Address, webrtcStunUrl,
    terminalLaunch(target) {
      terminalConnections++;
      const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough(); terminalChildren.add(child);
      let ended = false, pending = '';
      child.kill = () => { if (ended) return; ended = true; terminalChildren.delete(child); child.stdin.destroy(); child.stdout.destroy(); queueMicrotask(() => child.emit('close', 0)); };
      const emit = value => { if (!ended) child.stdout.write(JSON.stringify(value) + '\n'); };
      child.stdin.on('data', bytes => {
        pending += bytes.toString(); let newline;
        while ((newline = pending.indexOf('\n')) >= 0) {
          const value = JSON.parse(pending.slice(0, newline)); pending = pending.slice(newline + 1);
          void (async () => {
            if (value.action === 'history') {
              terminalHistoryReads.push({ terminalId: target.terminalId, offset: value.offset }); if (terminalHistoryReads.length > 128) terminalHistoryReads.shift();
              await terminalHistoryHook?.(value.offset);
              const historyText = typeof terminalHistory === 'function' ? terminalHistory() : terminalHistory;
              const source = Buffer.from(value.styled ? historyText : historyText.replace(/\x1b\[[\d;:]*m/g, ''));
              const limit = value.limit ?? 65536;
              let bytes = source.subarray(-limit);
              if (value.styled && source.length > limit) { const boundary = bytes.indexOf(10); if (boundary >= 0 && boundary < bytes.length - 1) bytes = bytes.subarray(boundary + 1); }
              const data = bytes.subarray(value.offset, value.offset + 8192);
              emit({ type: 'history', id: value.id, offset: value.offset, next: value.offset + data.length, data: data.toString('base64'), done: value.offset + data.length === bytes.length,
                alternate: terminalHistoryAlternate, truncated: source.length > limit, styled: value.styled === true, ok: true }); return;
            }
            if (value.action === 'view') {
              terminalViews.push({ terminalId: target.terminalId, standby: value.standby }); if (terminalViews.length > 128) terminalViews.shift();
              await terminalViewHook?.(target.terminalId, value.standby);
              emit({ type: 'result', id: value.id, ok: true }); return;
            }
            if (value.action === 'resize') { terminalSizes.push({ terminalId: target.terminalId, cols: value.cols, rows: value.rows }); emit({ type: 'geometry', maxCols: value.viewport ? 500 : terminalGeometry.maxCols }); }
            else { const data = Buffer.from(value.data, 'base64'), text = data.toString(); terminalInputs.push({ terminalId: target.terminalId, text }); await terminalHook?.(text); for (let offset = 0; offset < data.length; offset += 8192) emit({ type: 'output', data: data.subarray(offset, offset + 8192).toString('base64') }); }
            emit({ type: 'result', id: value.id, ok: true });
          })();
        }
      });
      setTimeout(() => {
        const ready = () => {
          const codexRun = config.terminalCodexRuns ? config.terminalCodexRuns[target.terminalId] : config.terminalCodexRun;
          emit({ type: 'ready', widths: config.terminalWidths, columnAlignment: config.terminalColumnAlignment, codexRun });
          emit({ type: 'geometry', maxCols: terminalMaxCols });
          emit({ type: 'output', data: Buffer.from(`\x1b[?2004h模拟文字终端 ${target.terminalId}\r\n中文显示\r\n$ `).toString('base64') });
        };
        if (terminalReadyHook) void Promise.resolve().then(() => terminalReadyHook(target)).then(ready, () => child.kill()); else ready();
      }, 10);
      return child;
    },
  };
  const panel = await createPanel(config);
  panel.server.listen(port, '127.0.0.1'); await once(panel.server, 'listening');
  const bindingOrigin = `http://127.0.0.1:${panel.server.address().port}`;
  config.origin = publicOrigin || bindingOrigin;
  config.hosts.add(new URL(config.origin).host);
  const tunnelSocket = join(directory, 'tunnel.sock');
  if (gatewayNode) await panel.startTunnel(tunnelSocket);
  let cookie = '', csrf = '';
  const viewer = '11111111-1111-4111-8111-111111111111';
  function entryPath(path) {
    if (entryBasePath === '/') return path;
    return path.startsWith(entryBasePath) || path === entryBasePath.slice(0, -1) ? path : entryBasePath.slice(0, -1) + path;
  }
  async function rawRequest(path, { method = 'GET', body, headers = {}, raw } = {}) {
    return fetch(config.origin + path, {
      method, headers: { origin: config.origin, cookie, 'x-csrf-token': csrf, 'x-viewer-id': viewer, ...(nodeId ? { 'x-codex-node': nodeId } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual',
    });
  }
  async function request(path, options) { return rawRequest(entryPath(path), options); }
  async function login() {
    const response = await request('/api/login', { method: 'POST', body: { username, password } });
    cookie = response.headers.get('set-cookie').split(';')[0];
    const data = await response.json(); csrf = data.csrf;
    return { cookie, csrf };
  }
  async function claim(id = viewer) { return request('/api/desktop/claim', { method: 'POST', body: { viewer: id } }); }
  return {
    panel, config, directory, bindingOrigin, tunnelSocket, received, entryPath, rawRequest, inputCalls, clipboardReads, clipboardText, controls, files, viewer, request, login, claim, managementStats, terminalInputs, terminalSizes, terminalViews, terminalHistoryReads, terminalGeometry,
    get terminalConnections() { return terminalConnections; },
    get terminalChildren() { return [...terminalChildren]; },
    disconnectTerminals() { for (const child of [...terminalChildren]) child.kill(); },
    disconnectViewers() { for (const client of clients) client.destroy(); },
    pauseViewers() { viewersPaused = true; for (const client of clients) client.destroy(); },
    resumeViewers() { viewersPaused = false; for (const client of clients) client.destroy(); },
    get cookie() { return cookie; }, get csrf() { return csrf; },
    get vncConnections() { return vncConnections; },
    get vncFrames() { return vncFrames; }, get vncFullRequests() { return vncFullRequests; },
    async close({ preserve = false } = {}) {
      await panel.close();
      await new Promise(resolve => { manager.close(resolve); manager.closeAllConnections(); });
      if (actions) await new Promise(resolve => { actions.close(resolve); actions.closeAllConnections(); });
      for (const client of clients) client.destroy();
      await new Promise(resolve => vnc.close(resolve));
      await new Promise(resolve => { upstream.close(resolve); upstream.closeAllConnections(); });
      if (!preserve && !dataDir) await rm(directory, { recursive: true, force: true });
    },
  };
}
