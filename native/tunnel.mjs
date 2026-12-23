import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isIP } from 'node:net';
import { failoverBinary, superviseTunnel, tunnelReady } from './tunnel-failover.mjs';
import { settings, tunnelOptions } from './config.mjs';

const config = settings();
// A previously enabled Cloudflare unit may still start after a node changes
// entry type. Leave it inactive without triggering Restart=on-failure.
if (config.env.SELFHOST_NODE_CONFIG_FILE) process.exit(0);
if (!config.env.PUBLIC_ORIGIN?.startsWith('https://')) throw new Error('Tunnel 需要配置实际的 HTTPS PUBLIC_ORIGIN');
const tokenFile = join(config.root, 'secrets', 'tunnel_token');
if (!(await readFile(tokenFile, 'utf8')).trim()) throw new Error('Tunnel token 未配置');
// Credentials stay in a private file, never in process arguments or unit files.
const env = { ...config.env };
delete env.TUNNEL_TOKEN;
delete env.TUNNEL_TOKEN_FILE;
const { protocol, ipVersion, backupPort } = tunnelOptions(config);
const managed = protocol === 'failover';
const binary = managed ? failoverBinary(config.root) : 'cloudflared';
let command = binary, prefix = [];
const servers = (config.env.TUNNEL_DNS_SERVERS || '').split(',').map(value => value.trim()).filter(Boolean);
if (servers.length) {
  if (servers.length > 3 || servers.some(server => !isIP(server))) throw new Error('TUNNEL_DNS_SERVERS 最多接受 3 个 DNS 服务器 IP，以逗号分隔');
  const directory = join(config.root, 'data', 'tunnel');
  const resolver = join(directory, 'resolv.conf');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(resolver, servers.map(server => `nameserver ${server}\n`).join('') + 'options timeout:2 attempts:2\n', { mode: 0o600 });
  // A private mount namespace changes resolv.conf only for this process tree.
  // --dns-resolver-addrs configures WARP/private-network DNS, not edge discovery.
  command = 'unshare';
  prefix = ['--user', '--map-root-user', '--mount', '--propagation', 'private', '--',
    'bash', join(config.root, 'native', 'with-resolver.sh'), resolver, binary];
  console.log(`Tunnel 使用独立 DNS：${servers.join(', ')}；系统 DNS 保持原配置。`);
}
function launch(protocol) {
  const port = managed && protocol === 'http2' ? backupPort : config.tunnelMetricsPort;
  const args = [...prefix, 'tunnel', '--no-autoupdate', '--loglevel', 'info', '--metrics', `127.0.0.1:${port}`,
    '--edge-ip-version', ipVersion, '--protocol', protocol, 'run', '--token-file', tokenFile];
  return spawn(command, args, { stdio: 'inherit', env: { ...env, TUNNEL_PROTOCOL: protocol } });
}

if (managed) {
  const stop = superviseTunnel({ launch, probe: () => tunnelReady(config.tunnelMetricsPort) });
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, stop);
} else {
  let stopping = false;
  const child = launch(protocol);
  child.once('error', error => { console.error(`cloudflared 启动失败：${error.message}`); process.exitCode = 1; });
  child.once('exit', code => { process.exitCode = code ?? (stopping ? 0 : 1); });
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { stopping = true; child.kill(signal); });
}
