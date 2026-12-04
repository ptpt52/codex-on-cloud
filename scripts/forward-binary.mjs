export const FORWARD_VERSION = '0.9.0';

export function forwardBuildVersion(revision) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision)) throw Error('构建版本身份无效');
  return FORWARD_VERSION + '+' + revision.slice(0, 12);
}

export function compileForward(run, { source, arch, output, build, server }) {
  const [platform, cpu] = arch.split('-');
  const flags = ['-s', '-w', '-X', 'main.version=' + build];
  if (platform === 'darwin') flags.push('-X', 'main.defaultServer=' + server);
  return run('go', ['build', '-p', '2', '-mod=readonly', '-buildvcs=false', '-trimpath', '-ldflags', flags.join(' '), '-o', output, '.'], {
    cwd: source, timeout: 180000, maxBuffer: 16384,
    env: { ...process.env, GOTOOLCHAIN: 'local', GOMAXPROCS: '2', CGO_ENABLED: '0', GOOS: platform, GOARCH: cpu },
  });
}
