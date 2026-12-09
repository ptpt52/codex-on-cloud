import { spawn, spawnSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import { mkdir, chmod, lstat, readFile, writeFile, unlink, open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import net from 'node:net';
import { settings } from './config.mjs';
import { createViewportResizer } from './viewport.mjs';
import { createFixedSizeStore } from './fixed-size.mjs';
import { vncArguments } from './vnc.mjs';
import { acquireHostLease } from './terminal-lease.mjs';

const config = settings();
const children = new Set();
const lock = join(config.runtime, 'desktop.pid');
let stopping = false, starting = true, stopRequested = false, ownsLock = false, lease, vncServer, viewerProcess;
let logWindow = Date.now(), logBytes = 0;
function output(bytes) {
  if (Date.now() - logWindow > 30_000) { logWindow = Date.now(); logBytes = 0; }
  const remaining = 32 * 1024 - logBytes;
  if (remaining <= 0) return;
  const chunk = bytes.subarray(0, remaining);
  logBytes += chunk.length;
  process.stderr.write(chunk);
}
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  vncServer?.close();
  for (const child of children) { try { process.kill(-child.pid, 'SIGTERM'); } catch {} }
  await new Promise(resolve => setTimeout(resolve, 700));
  for (const child of children) { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }
  if (ownsLock) {
    await unlink(config.socket).catch(() => {});
    await unlink(lock).catch(() => {});
  }
  await lease?.release();
  process.exit(code);
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { if (starting) stopRequested = true; else void stop(); });
function start(command, args, env, critical = true, socket) {
  const child = spawn(command, args, { env, stdio: socket ? [socket, socket, 'pipe'] : ['ignore', 'pipe', 'pipe'], detached: true });
  if (child.stdout) child.stdout.on('data', output);
  child.stderr.on('data', output);
  children.add(child);
  child.once('error', error => {
    console.error(`无法启动 ${command}: ${error.message}`);
    if (critical) void stop(1);
    else children.delete(child);
  });
  child.once('exit', (code, signal) => {
    // Closed viewers and replaced terminal windows must not leave old PIDs in
    // the supervisor's child set; a later stop must never signal a reused PID.
    if (!critical) children.delete(child);
    if (!stopping && critical) { console.error(`${command} 已退出 (${code ?? signal})，停止本次桌面。`); void stop(1); }
  });
  return child;
}
async function waitFor(probe, description) {
  for (let attempt = 0; attempt < 100 && !stopping && !stopRequested; attempt++) {
    if (await probe()) return;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error(`${description} 启动超时`);
}
async function retireLegacyLock() {
  try {
    const file = await open(lock, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let info, value;
    try {
      info = await file.stat({ bigint: true });
      if (!info.isFile() || info.uid !== BigInt(process.getuid()) || info.nlink !== 1n || info.size > 32n) throw Error('旧桌面锁无效');
      const bytes = Buffer.alloc(33), { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
      if (BigInt(bytesRead) !== info.size) throw Error('旧桌面锁正在修改');
      value = bytes.toString('utf8', 0, bytesRead);
      if (value && (!/^[1-9]\d{0,9}\n?$/.test(value) || Number(value) <= 1)) throw Error('旧桌面锁无效');
    } finally { await file.close(); }
    if (value) {
      const command = await open('/proc/' + Number(value) + '/cmdline', constants.O_RDONLY | constants.O_NONBLOCK)
        .catch(error => { if (error.code !== 'ENOENT') throw error; });
      if (command) {
        try {
          const bytes = Buffer.alloc(8192), { bytesRead } = await command.read(bytes, 0, bytes.length, 0);
          const args = bytes.toString('utf8', 0, bytesRead).split('\0');
          if (bytesRead === bytes.length || args.some(arg => /(?:^|\/)native\/desktop\.mjs$/.test(arg))) throw Error('已有桌面进程，不会接管');
        } finally { await command.close(); }
      }
    }
    lease.check();
    const current = await lstat(lock, { bigint: true });
    if (!['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].every(key => current[key] === info[key])) throw Error('旧桌面锁已变化，不会接管');
    await unlink(lock);
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
}
try {
  if (process.getuid() === 0) throw new Error('请以普通用户运行桌面，不要使用 sudo');
  await mkdir(config.runtime, { recursive: true, mode: 0o700 });
  const info = await lstat(config.runtime);
  if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid()) throw new Error('运行目录必须是当前用户拥有的真实目录');
  await chmod(config.runtime, 0o700);
  lease = await acquireHostLease(join(config.runtime, 'desktop.lock'), '桌面宿主');
  const displayNumber = config.display.slice(1);
  for (const file of [`/tmp/.X${displayNumber}-lock`, `/tmp/.X11-unix/X${displayNumber}`]) {
    try { await lstat(file); throw new Error(`显示 ${config.display} 已被占用，请修改 DISPLAY_NUMBER；不会接管或删除已有会话`); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  await retireLegacyLock();
  lease.check();
  await writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  ownsLock = true;
  await unlink(config.socket).catch(error => { if (error.code !== 'ENOENT') throw error; });
  await mkdir(config.transfer, { recursive: true });
  const desktopData = join(config.root, 'data', 'desktop');
  for (const folder of ['config', 'cache', 'share']) await mkdir(join(desktopData, folder), { recursive: true, mode: 0o700 });
  const channelDir = join(desktopData, 'config', 'xfce4', 'xfconf', 'xfce-perchannel-xml');
  await mkdir(channelDir, { recursive: true, mode: 0o700 });
  try { await writeFile(join(channelDir, 'xfce4-panel.xml'), await readFile(join(config.root, 'native', 'panel.xml')), { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const escapeXml = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  const fontConfig = join(desktopData, 'fonts.conf');
  await writeFile(fontConfig, `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd"><fontconfig><include>/etc/fonts/fonts.conf</include><dir>${escapeXml(join(config.root, 'data', 'host-tools', 'usr', 'share', 'fonts'))}</dir><cachedir>${escapeXml(join(desktopData, 'cache', 'fontconfig'))}</cachedir></fontconfig>`, { mode: 0o600 });
  const xauthority = join(config.runtime, 'Xauthority');
  if (stopRequested) await stop();
  await writeFile(xauthority, '', { mode: 0o600 });
  await chmod(xauthority, 0o600);
  const env = {
    ...config.env, DISPLAY: config.display, XAUTHORITY: xauthority,
    LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', FONTCONFIG_FILE: fontConfig,
    PATH: `${join(config.root, 'data', 'host-tools', 'usr', 'bin')}:${config.env.PATH}`,
    WORKSPACE_DIR: config.workspace, TRANSFER_DIR: config.transfer,
    TMUX_SOCKET: join(config.runtime, 'tmux.sock'),
    AGENT_PORT: String(config.agentPort), AGENT_SECRET_FILE: join(config.root, 'secrets', 'agent_secret'),
    XDG_CONFIG_HOME: join(desktopData, 'config'), XDG_CACHE_HOME: join(desktopData, 'cache'), XDG_DATA_HOME: join(desktopData, 'share'),
    XDG_SESSION_TYPE: 'x11', XDG_CURRENT_DESKTOP: 'XFCE',
  };
  delete env.DBUS_SESSION_BUS_ADDRESS;
  delete env.SESSION_MANAGER;
  const auth = spawnSync('xauth', ['-f', xauthority, 'add', config.display, '.', randomBytes(16).toString('hex')], { env, stdio: 'inherit' });
  if (auth.status !== 0) throw new Error('无法生成独立 Xauthority');
  // Reserve a bounded tall framebuffer once; window changes never restart X.
  const capacity = `${Math.max(1600, config.preferences.width)}x${Math.max(3200, config.preferences.height)}`;
  start('Xvfb', [config.display, '-screen', '0', `${capacity}x24`, '-nolisten', 'tcp', '-auth', xauthority, '-noreset'], env);
  await waitFor(() => spawnSync('xdpyinfo', [], { env, stdio: 'ignore', timeout: 1000 }).status === 0, '独立显示');
  const exec = promisify(execFile);
  const run = async (command, args, options) => (await exec(command, args, { env, timeout: 1000, maxBuffer: 16384, ...options })).stdout.trim();
  const viewport = createViewportResizer(run);
  await viewport.resize({ width: config.preferences.width, height: config.preferences.height }, { exact: true });
  await createFixedSizeStore(run).write(config.preferences);
  if (stopRequested) await stop();
  start('dbus-run-session', ['--', 'bash', join(config.root, 'native', 'xfce-session.sh')], env);
  // Node owns the private Unix listener. x11vnc's inetd mode receives an already
  // accepted socket and opens no TCP listener, including on old Ubuntu builds
  // whose help advertises -unixsockonly without implementing it.
  vncServer = net.createServer(socket => {
    if (viewerProcess && viewerProcess.exitCode === null && viewerProcess.signalCode === null) { try { process.kill(-viewerProcess.pid, 'SIGTERM'); } catch {} }
    socket.pause();
    viewerProcess = start('x11vnc', vncArguments(config.display, xauthority), env, false, socket);
    socket.on('error', () => {});
    socket.destroy(); // Child holds its own references to the accepted descriptor.
  });
  vncServer.on('error', error => { console.error(`VNC socket: ${error.message}`); void stop(1); });
  await new Promise((resolve, reject) => { vncServer.once('error', reject); vncServer.listen(config.socket, resolve); });
  await chmod(config.socket, 0o600);
  // This opens a shell attached to a private tmux server. It never starts or replays a Codex task.
  start(join(config.root, 'desktop', 'open-codex-terminal'), [], env, false);
  starting = false;
  if (stopRequested) await stop();
  console.log(`独立桌面已启动：${config.display}；工作目录：${config.workspace}`);
  // Child process handles keep the supervisor alive until explicit stop or a component failure.
} catch (error) {
  console.error(`桌面启动失败：${error.message}`);
  await stop(1);
}
