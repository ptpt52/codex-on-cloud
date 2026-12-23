import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { lstatSync } from 'node:fs';

export function failoverBinary(root) {
  const file = join(root, 'data', 'host-tools', 'usr', 'bin', 'cloudflared-failover');
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info?.isFile() || info.uid !== process.getuid() || (info.mode & 0o022) || info.nlink !== 1 ||
      info.size > 100 * 1024 * 1024 || spawnSync(file, ['--version'], {
        encoding: 'utf8', timeout: 5000, maxBuffer: 4096, env: { PATH: '/usr/bin:/bin' },
      }).stdout?.trim() !== 'cloudflared version 2026.10.0 (built codex-cloud-unix-ws.1)') {
    throw Error('缺少匹配的容灾版 cloudflared，请先运行 npm run build:tunnel');
  }
  return file;
}

// /ready reports registered connections. A running process or an in-flight
// QUIC handshake alone does not mean that the edge can route traffic.
export async function tunnelReady(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/ready`, {
      redirect: 'error', signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) { await response.body?.cancel(); return false; }
    let size = 0;
    const parts = [];
    for await (const chunk of response.body) {
      if ((size += chunk.length) > 4096) return false;
      parts.push(chunk);
    }
    const { readyConnections } = JSON.parse(Buffer.concat(parts).toString());
    return Number.isSafeInteger(readyConnections) && readyConnections > 0 && readyConnections <= 64;
  } catch { return false; }
}

const outageMs = 30_000, stableMs = 120_000, intervalMs = 3000, retryMs = 10_000;

// One child per protocol. Keep QUIC reconnecting while HTTP/2 carries traffic.
// The parent survives early connector exits so they cannot reset the outage timer.
export function superviseTunnel({ launch, probe, now = () => performance.now(), log = console.log }) {
  const primary = { protocol: 'quic', retryAt: 0 };
  const backup = { protocol: 'http2', retryAt: 0 };
  let downSince = now(), upSince, lastSuccess, needBackup = false, timer, stopped = false;

  function disconnected() {
    downSince ??= now();
    upSince = lastSuccess = undefined;
  }

  function start(slot) {
    if (slot.child || now() < slot.retryAt) return;
    const child = launch(slot.protocol);
    slot.child = child;
    const exited = () => {
      if (slot.child !== child) return;
      clearTimeout(slot.killTimer);
      slot.child = null;
      slot.retryAt = slot.retiring ? 0 : now() + retryMs;
      slot.retiring = false;
      if (slot === primary) disconnected();
    };
    child.once('exit', exited);
    child.on('error', () => {
      log(`Tunnel ${slot.protocol} 子进程异常`);
      if (!child.pid) exited();
    });
  }

  function retire(slot) {
    const child = slot.child;
    if (!child || slot.retiring) return;
    slot.retiring = true;
    slot.killTimer = setTimeout(() => { if (slot.child === child) child.kill('SIGKILL'); }, stopped ? 10_000 : 35_000);
    child.kill('SIGTERM');
  }

  async function check() {
    const child = primary.child;
    const ready = child && await probe();
    if (stopped) return;
    const at = now();
    if (ready && primary.child === child) {
      downSince = undefined;
      // A suspended host must not turn one good sample into a stable interval.
      if (lastSuccess === undefined || at - lastSuccess > intervalMs * 2) upSince = at;
      lastSuccess = at;
      if (needBackup && at - upSince >= stableMs) {
        log('QUIC 已连续就绪 120 秒，停止 HTTP/2 接受新连接');
        needBackup = false;
        retire(backup);
      }
    } else {
      disconnected();
      if (!needBackup && at - downSince >= outageMs) {
        log('QUIC 连续 30 秒未就绪，启用 HTTP/2 并继续重连 QUIC');
        needBackup = true;
      }
    }
    start(primary);
    if (needBackup) start(backup);
    timer = setTimeout(check, intervalMs);
  }

  start(primary);
  timer = setTimeout(check, intervalMs);
  return () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    retire(primary);
    retire(backup);
  };
}
