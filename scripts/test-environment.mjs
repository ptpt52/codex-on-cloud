// Local diagnostics only. No package installs, outbound STUN or host changes.
import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { delimiter, join } from 'node:path';
import { once } from 'node:events';
import { SELFHOST_VERSIONS } from '../selfhost/server-config.mjs';

const go = (await readFile(new URL('../client/forward/go.mod', import.meta.url), 'utf8')).match(/^toolchain go([\d.]+)$/m)[1];
const report = (label, ok) => console.log(`${ok ? '✓' : '⚠'} ${label}`);
report(`Node.js ${process.versions.node}（CI ${SELFHOST_VERSIONS.node}）`, process.versions.node === SELFHOST_VERSIONS.node);
let version;
try {
  version = execFileSync('go', ['version'], { env: { ...process.env, GOTOOLCHAIN: 'local' }, encoding: 'utf8', timeout: 3000, maxBuffer: 1024, stdio: ['ignore', 'pipe', 'ignore'] }).match(/^go version go([\d.]+) /)?.[1];
} catch {}
report(`Go ${version || '不可用'}（CI ${go}）`, version === go);
for (const command of ['tmux', 'script', 'Xvfb', 'x11vnc']) {
  let available = false;
  for (const dir of (process.env.PATH || '').split(delimiter)) {
    if (!dir) continue;
    try { await access(join(dir, command), constants.X_OK); available = true; break; } catch {}
  }
  report(command + ' 可执行文件', available);
}
let interfaces = false;
try { interfaces = Object.keys(networkInterfaces()).length > 0; } catch {}
report('Node.js 网卡枚举', interfaces);
for (const host of ['127.0.0.1', '::1']) {
  const server = createServer(socket => socket.destroy());
  try {
    server.listen(0, host);
    await once(server, 'listening');
    report(host + ' TCP 回环监听', true);
  } catch { report(host + ' TCP 回环监听', false); }
  finally { server.close(); }
}
let browser;
try {
  const { chromium } = await import('@playwright/test');
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, timeout: 10000 });
  const page = await browser.newPage();
  const found = await page.evaluate(async () => {
    const peer = new globalThis.RTCPeerConnection({ iceServers: [] });
    try {
      const result = new Promise(resolve => {
        peer.onicecandidate = event => resolve(!!event.candidate);
        setTimeout(() => resolve(false), 4000);
      });
      peer.createDataChannel('test');
      await peer.setLocalDescription(await peer.createOffer());
      return await result;
    } finally { peer.close(); }
  });
  report('Chromium 在 4 秒内收集到本地 WebRTC 候选地址', found);
} catch { report('Playwright Chromium 和 WebRTC 探测可用', false); }
finally { await browser?.close(); }
