import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { desktopEnvironment, terminalEnvironment } from './deployment-mode.mjs';

// Readiness belongs to the task host, independently of the file service.
export function hostHealth(config) {
  const env = config.mode === 'terminal' ? terminalEnvironment(config) : desktopEnvironment(config);
  const exec = promisify(execFile);
  const options = { env, timeout: 1000, maxBuffer: 2048 };
  const tmux = args => exec('tmux', ['-S', env.TMUX_SOCKET, ...args], options);
  let versionProbe, retryAt = Infinity;
  return async () => {
    // Share in-flight and successful probes. A transient startup failure
    // can recover on a later health read without spawning a polling loop.
    if (!versionProbe || Date.now() >= retryAt) {
      retryAt = Infinity;
      versionProbe = exec('codex', ['--version'], options).then(value => value.stdout.trim(), () => '').then(value => {
        if (!value) retryAt = Date.now() + 60_000;
        return value;
      });
    }
    const version = versionProbe;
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
