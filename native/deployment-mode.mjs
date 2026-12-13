import { join } from 'node:path';

export function deploymentMode(value = 'desktop') {
  if (!['desktop', 'terminal'].includes(value)) throw Error('DEPLOY_MODE / --mode 必须为 desktop 或 terminal');
  return value;
}
export function modeServices(mode) {
  return mode === 'terminal' ? ['codex-cloud-terminal.service', 'codex-cloud-files.service', 'codex-cloud-manager.service', 'codex-cloud-panel.service']
    : ['codex-cloud-desktop.service', 'codex-cloud-actions.service', 'codex-cloud-files.service', 'codex-cloud-manager.service', 'codex-cloud-panel.service'];
}
function isolatedEnvironment(config, mode) {
  const env = { ...config.env, DEPLOY_MODE: mode, WORKSPACE_DIR: config.workspace, TRANSFER_DIR: config.transfer,
    TMUX_SOCKET: join(config.runtime, 'tmux.sock'), LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' };
  for (const key of ['DISPLAY', 'WAYLAND_DISPLAY', 'WAYLAND_SOCKET', 'XAUTHORITY', 'TMUX', 'TMUX_PANE', 'DBUS_SESSION_BUS_ADDRESS', 'SESSION_MANAGER', 'XDG_CURRENT_DESKTOP', 'XDG_SESSION_TYPE']) delete env[key];
  return env;
}
export function terminalEnvironment(config) {
  return isolatedEnvironment(config, 'terminal');
}
export function desktopEnvironment(config) {
  const directory = join(config.root, 'data', 'desktop');
  return { ...isolatedEnvironment(config, 'desktop'), DISPLAY: config.display, XAUTHORITY: join(config.runtime, 'Xauthority'),
    PATH: `${join(config.root, 'data', 'host-tools', 'usr', 'bin')}:${config.env.PATH}`,
    FONTCONFIG_FILE: join(directory, 'fonts.conf'), XDG_CONFIG_HOME: join(directory, 'config'),
    XDG_CACHE_HOME: join(directory, 'cache'), XDG_DATA_HOME: join(directory, 'share'),
    XDG_SESSION_TYPE: 'x11', XDG_CURRENT_DESKTOP: 'XFCE', GDK_BACKEND: 'x11', QT_QPA_PLATFORM: 'xcb' };
}
