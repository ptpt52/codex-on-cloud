import { lstatSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { readPreferences } from './preferences.mjs';
import { deploymentMode } from './deployment-mode.mjs';
import { terminalLimit } from '../panel/public/terminal-slots.js';

export const root = fileURLToPath(new URL('../', import.meta.url));
const maintenanceKeys = [
  'DEPLOY_MODE', 'WORKSPACE_DIR', 'RUNTIME_DIR', 'DESKTOP_SIZE', 'DISPLAY_NUMBER',
  'PANEL_PORT', 'PORT', 'AGENT_PORT', 'FILE_AGENT_PORT', 'TUNNEL_METRICS_PORT', 'MAX_TERMINALS',
  'PUBLIC_ORIGIN', 'ALLOWED_HOSTS', 'ADMIN_USER', 'ADMIN_PASSWORD_FILE', 'AGENT_SECRET_FILE',
  'NODE_ID', 'SHARED_ENTRY', 'ENTRY_BASE_PATH', 'SELFHOST_NODE_CONFIG_FILE', 'SELFHOST_CA_FILE',
  'WEBRTC_ENABLED', 'WEBRTC_LAN_ADDRESS', 'WEBRTC_IPV6', 'WEBRTC_IPV6_ADDRESS', 'WEBRTC_STUN_URL',
  'TCP_FORWARD_PORTS', 'TUNNEL_DNS_SERVERS', 'TUNNEL_EDGE_IP_VERSION', 'TUNNEL_PROTOCOL', 'TUNNEL_FALLBACK_METRICS_PORT',
];
export function environment(overrides = process.env) {
  let file = {};
  try { file = parseEnv(readFileSync(join(root, '.env'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return { ...file, ...overrides };
}
// Long-lived services use their captured environment. Interactive maintenance
// must instead read the persisted deployment, even when launched from an older
// Codex terminal whose deployment variables have since changed.
export function maintenanceEnvironment(overrides = process.env, rootDirectory = root) {
  let persisted;
  try { persisted = parseEnv(readFileSync(join(rootDirectory, '.env'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return { ...overrides }; throw error; }
  const inherited = { ...overrides };
  for (const key of maintenanceKeys) delete inherited[key];
  return { ...inherited, ...persisted };
}
export function maintenanceSettings(overrides = process.env, rootDirectory = root) {
  return settings(maintenanceEnvironment(overrides, rootDirectory));
}
export function settings(env = environment()) {
  const number = (key, fallback, min, max) => {
    const value = Number(env[key] || fallback);
    if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${key} 无效`);
    return value;
  };
  const workspace = resolve(root, env.WORKSPACE_DIR || './workspaces');
  const runtime = resolve(env.RUNTIME_DIR || join(env.XDG_RUNTIME_DIR || join(root, 'data', 'runtime'), 'codex-on-cloud'));
  const socket = join(runtime, 'vnc.sock');
  const uiReloadSocket = join(runtime, 'ui-reload.sock');
  if ([socket, uiReloadSocket, ...['manager.sock', 'actions.sock', 'tunnel.sock', 'tmux.sock'].map(name => join(runtime, name))]
    .some(path => Buffer.byteLength(path) > 100)) throw new Error('RUNTIME_DIR 太长，请使用较短的绝对路径');
  const defaultSize = env.DESKTOP_SIZE || '1600x3200';
  if (!/^\d{3,4}x\d{3,4}$/.test(defaultSize) || defaultSize.split('x').some(value => Number(value) < 320 || Number(value) > 4096)) throw new Error('DESKTOP_SIZE 必须在 320x320 到 4096x4096 之间');
  const [width, height] = defaultSize.split('x').map(Number);
  const preferencesFile = join(root, 'data', 'desktop-settings.json');
  const defaultPreferences = { width, height, fontSize: 15 };
  const preferences = readPreferences(preferencesFile, defaultPreferences);
  const size = `${preferences.width}x${preferences.height}`;
  return {
    mode: deploymentMode(env.DEPLOY_MODE),
    maxTerminals: terminalLimit(env.MAX_TERMINALS),
    root, runtime, socket, tunnelSocket: join(runtime, 'tunnel.sock'), uiReloadSocket, workspace, transfer: join(workspace, 'transfer'),
    display: `:${number('DISPLAY_NUMBER', 93, 10, 199)}`,
    panelPort: number('PANEL_PORT', 36080, 1024, 65535),
    agentPort: number('AGENT_PORT', 36902, 1024, 65535),
    fileAgentPort: number('FILE_AGENT_PORT', env.AGENT_PORT || 36902, 1024, 65535),
    tunnelMetricsPort: number('TUNNEL_METRICS_PORT', 36903, 1024, 65535),
    managerSocket: join(runtime, 'manager.sock'), desktopActionsSocket: join(runtime, 'actions.sock'), preferencesFile, preferences, defaultPreferences,
    size, env,
  };
}

// A retained Cloudflare token alone must never activate a self-hosted or local node.
export function cloudflareNode(env, directory = root) {
  if (env.SELFHOST_NODE_CONFIG_FILE || !env.PUBLIC_ORIGIN?.startsWith('https://')) return false;
  const info = lstatSync(join(directory, 'secrets', 'tunnel_token'), { throwIfNoEntry: false });
  return Boolean(info?.isFile() && info.size > 0);
}

// Tunnel-specific validation must not stop an independent desktop host.
export function tunnelOptions({ env, panelPort, agentPort, fileAgentPort, tunnelMetricsPort }) {
  const protocol = env.TUNNEL_PROTOCOL || 'failover';
  const ipVersion = env.TUNNEL_EDGE_IP_VERSION || 'auto';
  if (!['auto', '4', '6'].includes(ipVersion)) throw Error('TUNNEL_EDGE_IP_VERSION 必须是 auto / 4 / 6');
  if (!['auto', 'quic', 'http2', 'failover'].includes(protocol)) throw Error('TUNNEL_PROTOCOL 必须是 auto / quic / http2 / failover');
  if (protocol !== 'failover') return { protocol, ipVersion };
  const backupPort = Number(env.TUNNEL_FALLBACK_METRICS_PORT || 36905);
  if (!Number.isInteger(backupPort) || backupPort < 1024 || backupPort > 65535) throw Error('TUNNEL_FALLBACK_METRICS_PORT 无效');
  const reserved = [panelPort, Number(env.PORT), agentPort, fileAgentPort];
  if (tunnelMetricsPort === backupPort || reserved.includes(tunnelMetricsPort) || reserved.includes(backupPort)) {
    throw Error('两个 Tunnel 诊断端口必须互不相同，且不能与面板或 helper 共用');
  }
  return { protocol, ipVersion, backupPort };
}
