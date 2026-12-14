import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HISTORY_BYTES, LEGACY_HISTORY_BYTES, HISTORY_CHUNK } from './public/terminal-history-limits.js';
import { terminalPaste } from './public/terminal-input.js';
import { validTerminalWidths } from './public/terminal-unicode.js';

export { terminalPaste };
const helper = fileURLToPath(new URL('../desktop/web-terminal.py', import.meta.url));
const widthCache = new Map(); // At most eight node tables, each below 16 KiB.
const validCodexRun = value => value === null || (typeof value === 'string' && /^[1-9]\d{0,9}:[1-9]\d{0,19}$/.test(value));
const validPaneWheel = value => value === undefined || typeof value === 'boolean';
export const TERMINAL_KEYS = Object.freeze({ Enter: '\r', Tab: '\t', Escape: '\x1b', Backspace: '\x7f', Delete: '\x1b[3~',
  ArrowUp: '\x1b[A', ArrowDown: '\x1b[B', ArrowLeft: '\x1b[D', ArrowRight: '\x1b[C', Home: '\x1b[H', End: '\x1b[F',
  PageUp: '\x1b[5~', PageDown: '\x1b[6~', 'Shift+Tab': '\x1b[Z', 'Ctrl+ArrowLeft': '\x1b[1;5D', 'Ctrl+ArrowRight': '\x1b[1;5C',
  'Shift+ArrowLeft': '\x1b[1;2D', 'Shift+ArrowRight': '\x1b[1;2C',
  'Alt+Backspace': '\x1b\x7f', 'Alt+D': '\x1bd', 'Alt+B': '\x1bb', 'Alt+F': '\x1bf', 'Escape Escape': '\x1b\x1b',
  ...Object.fromEntries('ACDEGJKLORUVWYZ'.split('').map(key => [`Ctrl+${key}`, String.fromCharCode(key.charCodeAt(0) - 64)])),
});
export function attachTerminal(ws, { socketPath, terminalId, terminalToken, env, valid, verify, readClipboard, launch, onReady = () => {} }) {
  const child = launch ? launch() : spawn('python3', [helper, socketPath, terminalId, terminalToken, '--geometry', '--output-flow', '--foreground'], { env: { ...(env || process.env), CODEX_TERMINAL_WIDTHS: widthCache.get(socketPath) || '' }, stdio: ['pipe', 'pipe', 'ignore'] });
  let ended = false, ready = false, pending = '', outstanding = 0, sequence = 0, lastClientId = 0, busy = false;
  const requests = new Map(); // At most 64 streamed records / 64 KiB in the helper.
  let rawWindow = Date.now(), rawBytes = 0;
  let lastHealthNonce = 0, healthWindow = Date.now(), healthCount = 0;
  let historyBusy = false, historyAt = 0;
  let codexRun, paneWheel, foregroundEnabled = false;
  let geometryEnabled = false, geometryMaxCols;
  let outputFlow = false;
  let pressureTimer, escapeTimer, partialControlId;
  const close = (reason = 'protocol') => {
    if (ended) return;
    ended = true; clearTimeout(startTimer); clearTimeout(pressureTimer); clearTimeout(escapeTimer); clearInterval(heartbeat); clearInterval(guard);
    child.stdin.destroy(); child.stdout.destroy(); child.kill('SIGTERM');
    const killTimer = setTimeout(() => child.kill('SIGKILL'), 1500).unref(); child.once('close', () => clearTimeout(killTimer));
    requests.clear(); ws.terminate(typeof reason === 'string' ? reason : 'protocol');
  };
  const send = value => { if (ended || !valid() || ws.readyState !== 1 || ws.bufferedAmount > 256 * 1024) return close(); ws.send(JSON.stringify(value)); };
  const startTimer = setTimeout(() => close('helper-timeout'), 4500).unref();
  let alive = true;
  ws.on('pong', () => { alive = true; });
  const heartbeat = ws.ping ? setInterval(() => { if (!alive || !valid()) return close(); alive = false; ws.ping(); }, 15000).unref() : undefined;
  let checking = false;
  const guard = setInterval(() => {
    if (checking || ended) return;
    checking = true;
    void verify().then(ok => { if (!ok) close('target-exited'); }, () => close('helper-failed')).finally(() => { checking = false; });
  }, 3000).unref();
  function command(action, value, clientId, history = false) {
    if (ended || !ready || !valid() || sequence >= 2147483647 || requests.size >= 64 || child.stdin.writableLength > 64 * 1024) throw new Error('terminal unavailable');
    const id = ++sequence;
    requests.set(id, history ? { history: clientId, offset: value.offset, limit: value.limit, styled: value.styled } : clientId || 0);
    child.stdin.write(JSON.stringify({ id, action, ...value }) + '\n');
  }
  child.stdout.on('data', bytes => {
    if (ended) return;
    pending += bytes.toString('utf8');
    if (pending.length > 128 * 1024) return close();
    let newline;
    while ((newline = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, newline); pending = pending.slice(newline + 1);
      if (line.length > 24 * 1024) return close();
      let value;
      try { value = JSON.parse(line); } catch { return close(); }
      if (!value || typeof value !== 'object' || Array.isArray(value)) return close();
      if (!valid()) return close();
      if (value.type === 'ready' && !ready) {
        const columnAlignment = value.columnAlignment === undefined ? 1 : value.columnAlignment;
        if (![1, 2].includes(columnAlignment)) return close();
        if (value.outputWindow !== undefined && value.outputWindow !== 64 * 1024) return close();
        outputFlow = value.outputWindow === 64 * 1024;
        if (value.widths !== undefined) {
          if (!validTerminalWidths(value.widths) || JSON.stringify(value.widths).length > 16384) return close();
          if (widthCache.size >= 8) widthCache.delete(widthCache.keys().next().value);
          widthCache.set(socketPath, JSON.stringify(value.widths));
        }
        if ((value.codexRun !== undefined && !validCodexRun(value.codexRun)) || !validPaneWheel(value.paneWheel)) return close();
        codexRun = value.codexRun; paneWheel = value.paneWheel;
        ready = true; clearTimeout(startTimer); onReady(); send({ type: 'ready', historyStyles: true, columnAlignment, codexRun, paneWheel, ...(value.widths ? { widths: value.widths } : {}) });
      }
      else if (value.type === 'foreground' && ready && codexRun !== undefined && validCodexRun(value.codexRun) && validPaneWheel(value.paneWheel)) {
        codexRun = value.codexRun; paneWheel = value.paneWheel;
        if (foregroundEnabled) send({ type: 'foreground', codexRun, paneWheel });
      }
      else if (value.type === 'geometry' && ready && Number.isInteger(value.maxCols) && value.maxCols >= 2 && value.maxCols <= 500) {
        geometryMaxCols = value.maxCols;
        if (geometryEnabled) send({ type: 'geometry', maxCols: geometryMaxCols });
      }
      else if (value.type === 'output' && typeof value.data === 'string' && value.data.length <= 11000) {
        const size = Buffer.from(value.data, 'base64').length; outstanding += size;
        if (outstanding > (outputFlow ? 64 : 192) * 1024) return close();
        send({ type: 'output', data: value.data });
        if (outstanding >= 64 * 1024) {
          // New helpers pause PTY reads at their credit limit. Keep reading
          // this pipe so control results and geometry cannot queue behind data.
          if (!outputFlow) child.stdout.pause();
          pressureTimer ||= setTimeout(close, 10000).unref();
        }
      } else if (value.type === 'history' && requests.get(value.id)?.history) {
        const request = requests.get(value.id), id = request.history; requests.delete(value.id); historyBusy = false;
        if (value.ok !== true) { send({ type: 'history', id, ok: false }); continue; }
        if (typeof value.data !== 'string' || value.data.length > 11000 || value.offset !== request.offset || !Number.isSafeInteger(value.next) || value.next < value.offset || value.next > request.limit || value.next - value.offset > HISTORY_CHUNK || Buffer.from(value.data, 'base64').length !== value.next - value.offset || typeof value.done !== 'boolean' || (!value.done && (value.next - value.offset !== HISTORY_CHUNK || value.next === request.limit)) || typeof value.alternate !== 'boolean' || typeof value.truncated !== 'boolean') return close();
        if ((value.styled === true) !== request.styled || (value.styled !== undefined && typeof value.styled !== 'boolean')) return close();
        if (value.joined !== undefined && (value.joined !== true || !Number.isInteger(value.cols) || value.cols < 2 || value.cols > 4096)) return close();
        send({ ...value, id, styled: request.styled });
      } else if (value.type === 'result' && requests.has(value.id)) {
        const clientId = requests.get(value.id); requests.delete(value.id);
        if (typeof clientId !== 'number') return close();
        if (clientId) {
          // A rejection of the second Escape says nothing about the first
          // write. Never report the whole operation as unsent in that case.
          const ok = value.ok === true;
          const rejected = value.outcome === 'rejected' && clientId !== partialControlId;
          busy = false; partialControlId = undefined;
          send({ type: 'result', id: clientId, ok, outcome: ok ? 'success' : rejected ? 'rejected' : 'unknown' });
        }
        if (value.ok !== true) return close();
      } else return close();
    }
  });
  ws.on('message', (bytes, binary) => {
    if (ended) return;
    if (binary || bytes.length > 256 * 1024 || !valid()) return close();
    let value;
    try { value = JSON.parse(bytes.toString('utf8')); } catch { return close(); }
    if (value?.type === 'health') {
      if (!ready || bytes.length > 96 || Object.keys(value).length !== 2 || !Number.isSafeInteger(value.nonce) || value.nonce <= lastHealthNonce || value.nonce > 2147483647) return close();
      if (Date.now() - healthWindow >= 1000) { healthWindow = Date.now(); healthCount = 0; }
      if (++healthCount > 8) return close();
      lastHealthNonce = value.nonce;
      send({ type: 'health', nonce: value.nonce }); return;
    }
    if (value?.type === 'ack') {
      if (!Number.isSafeInteger(value.bytes) || value.bytes <= 0 || value.bytes > outstanding) return close();
      outstanding -= value.bytes;
      if (outputFlow) {
        if (child.stdin.writableLength > 64 * 1024) return close();
        child.stdin.write(JSON.stringify({ action: 'output-ack', bytes: value.bytes }) + '\n');
      }
      if (outputFlow || outstanding < 16 * 1024) { clearTimeout(pressureTimer); pressureTimer = null; if (!outputFlow) child.stdout.resume(); }
      return;
    }
    if (!ready || !Number.isSafeInteger(value?.id) || value.id <= lastClientId || value.id > 2147483647) return close();
    lastClientId = value.id;
    try {
      if (value.type === 'history') {
        const fields = Object.keys(value);
        const limit = value.limit === undefined ? LEGACY_HISTORY_BYTES : value.limit;
        if (bytes.length > 128 || fields.some(key => !['type', 'id', 'offset', 'styled', 'limit'].includes(key)) || ![LEGACY_HISTORY_BYTES, HISTORY_BYTES].includes(limit) || (value.styled !== undefined && value.styled !== true) || !Number.isSafeInteger(value.offset) || value.offset < 0 || value.offset > limit || value.offset % HISTORY_CHUNK !== 0) return close();
        if (historyBusy || (value.offset === 0 && Date.now() - historyAt < 1000)) { send({ type: 'history', id: value.id, ok: false }); return; }
        if (value.offset === 0) historyAt = Date.now();
        historyBusy = true; command('history', { offset: value.offset, limit, styled: value.styled === true }, value.id, true); return;
      }
      if (value.type === 'view') {
        if (bytes.length > 96 || Object.keys(value).some(key => !['type', 'id', 'standby'].includes(key)) || typeof value.standby !== 'boolean') return close();
        command('view', { standby: value.standby }); return;
      }
      if (value.type === 'resize') {
        if (!Number.isInteger(value.cols) || !Number.isInteger(value.rows) || value.cols < 2 || value.cols > 500 || value.rows < 1 || value.rows > 200 || (value.geometry !== undefined && value.geometry !== true) || (value.viewport !== undefined && typeof value.viewport !== 'boolean')) return close();
        // Existing pages never receive an unsolicited record they cannot parse.
        if (value.geometry === true && !geometryEnabled) {
          geometryEnabled = true;
          if (geometryMaxCols !== undefined) send({ type: 'geometry', maxCols: geometryMaxCols });
        }
        if (value.foreground === true && !foregroundEnabled && codexRun !== undefined) {
          foregroundEnabled = true;
          send({ type: 'foreground', codexRun, paneWheel });
        }
        command('resize', { cols: value.cols, rows: value.rows, viewport: value.viewport === true }); return;
      }
      if (value.type === 'input') {
        if (typeof value.data !== 'string' || !value.data || Buffer.byteLength(value.data) > 8192) return close();
        if (Date.now() - rawWindow >= 1000) { rawWindow = Date.now(); rawBytes = 0; }
        rawBytes += Buffer.byteLength(value.data); if (rawBytes > 64 * 1024) return close();
        command('input', { data: Buffer.from(value.data).toString('base64') }); return;
      }
      if (value.type !== 'control' || busy) return close();
      busy = true;
      void (async () => {
        let text;
        try {
          if (value.action === 'paste') text = terminalPaste(value.text, value.bracketed === true);
          else if (value.action === 'key' && value.key === 'Ctrl+Shift+V') text = terminalPaste(await readClipboard(), value.bracketed === true);
          else if (value.action === 'key' && Object.hasOwn(TERMINAL_KEYS, value.key)) text = TERMINAL_KEYS[value.key];
          else throw new Error('该按键在网页终端中不可用');
          if (!valid()) return close();
          if (value.action === 'key' && value.key === 'Escape Escape') {
            command('input', { data: Buffer.from('\x1b').toString('base64') });
            partialControlId = value.id;
            escapeTimer = setTimeout(() => { try { command('input', { data: Buffer.from('\x1b').toString('base64') }, value.id); } catch { close(); } }, 80);
            return;
          }
          command('input', { data: Buffer.from(text).toString('base64') }, value.id);
        } catch (error) { busy = false; send({ type: 'result', id: value.id, ok: false, outcome: 'rejected', message: error.message }); }
      })();
    } catch { close(); }
  });
  for (const stream of [child, child.stdin, child.stdout]) stream.on('error', () => close('helper-failed'));
  child.once('close', () => { if (!ended) void verify().then(ok => close(ok ? 'helper-failed' : 'target-exited'), () => close('helper-failed')); });
  ws.once('close', close); ws.once('error', close);
  return { close, get idle() { return !ended && ready && !busy && requests.size === 0; } };
}
