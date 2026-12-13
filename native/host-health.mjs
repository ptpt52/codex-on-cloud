import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { desktopEnvironment, terminalEnvironment } from './deployment-mode.mjs';

// Readiness belongs to the task host, independently of the file service.
export function hostHealth(config) {
  const env = config.mode === 'terminal' ? terminalEnvironment(config) : desktopEnvironment(config);
  const exec = promisify(execFile);
  let version;
  return async () => {
    version ??= exec('codex', ['--version'], { env, timeout: 1000, maxBuffer: 2048 }).then(value => value.stdout.trim(), () => '');
    const options = { env, timeout: 1000, maxBuffer: 2048 };
    const tmux = args => exec('tmux', ['-S', env.TMUX_SOCKET, ...args], options);
    if (config.mode === 'terminal') {
      const ready = await tmux(['has-session', '-t', '=codex-host']).then(() => true, () => false);
      return { ready, version: await version };
    }
    // Older desktops may still have user shells without a dedicated keeper.
    const [display, terminal] = await Promise.all([
      exec('xdotool', ['getdisplaygeometry'], options).then(() => true, () => false),
      tmux(['list-sessions', '-F', '#{session_name}']).then(({ stdout }) => /^codex(?:-host|-aux[1-7])?$/m.test(stdout), () => false),
    ]);
    return { ready: display && terminal, display, terminal, version: await version };
  };
}
