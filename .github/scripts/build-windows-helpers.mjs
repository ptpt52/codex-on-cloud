import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { compileForward, FORWARD_VERSION, forwardBuildVersion } from '../../scripts/forward-binary.mjs';
import { FORWARD_FILES } from '../../native/forward-artifacts.mjs';
import { WINDOWS_ARCHES } from '../../scripts/forward-windows-release.mjs';

const run = promisify(execFile), root = fileURLToPath(new URL('../../', import.meta.url));
if (process.argv.length !== 3) throw Error('Usage: node .github/scripts/build-windows-helpers.mjs <new output directory>');
const output = resolve(process.argv[2]), env = { ...process.env, GOTOOLCHAIN: 'local' };
if (!/^go version go1\.26\.4 /.test((await run('go', ['version'], { env })).stdout)) throw Error('Go 1.26.4 required');
const revision = (await run('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim();
const build = forwardBuildVersion(revision);
const scratch = await mkdtemp(join(tmpdir(), 'forward-windows-'));
try {
  const source = join(scratch, 'source'), tar = join(scratch, 'source.tar');
  await mkdir(source);
  // Work only from the release commit, including when reproduced in a developer checkout.
  await run('git', ['archive', '--format=tar', '--output=' + tar, revision + ':client/forward'], { cwd: root });
  await run('tar', ['-xf', 'source.tar', '-C', 'source'], { cwd: scratch });
  const resource = {
    fixed: { file_version: FORWARD_VERSION + '.0', product_version: FORWARD_VERSION + '.0' },
    info: { '0409': {
      ProductName: 'Codex Cloud Forward', FileDescription: 'Codex Cloud TCP and serial forwarding helper',
      ProductVersion: build, FileVersion: build,
    } },
  };
  const input = join(scratch, 'version.json');
  await writeFile(input, JSON.stringify({ RT_VERSION: { '#1': { '0000': resource } } }));
  await run('go', ['run', 'github.com/tc-hib/go-winres@v0.3.3', 'make', '--in', input,
    '--arch', 'amd64,arm64', '--out', join(source, 'rsrc')], { cwd: scratch, env, timeout: 180000 });
  await mkdir(output);
  for (const arch of WINDOWS_ARCHES) {
    await compileForward(run, { source, arch, output: join(output, FORWARD_FILES[arch]), build });
  }
  console.log(build);
} finally { await rm(scratch, { recursive: true, force: true }); }
