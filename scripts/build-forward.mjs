import { normalizeEntryBasePath } from '../panel/entry-path.mjs';
import { mkdir, rename, unlink, lstat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { root as projectRoot } from '../native/config.mjs';
import { parseEnv } from 'node:util';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readStateFile, writeStateFile } from './state-files.mjs';
import { acquireFileLock } from '../native/file-lock.mjs';
import { FORWARD_FILES, ARTIFACT_LIMITS, artifactRead, currentGeneration, prepareReleaseDirectory, removeRelease } from '../native/forward-artifacts.mjs';
import { compileForward, forwardBuildVersion } from './forward-binary.mjs';
import { checkWindowsPE, readWindowsRelease, sha256 } from './forward-windows-release.mjs';

export async function buildForward({ root = projectRoot, origin: explicit, signal } = {}, { run, publish = writeStateFile, beforeActivate } = {}) {
  const directory = join(root, 'data', 'forward-client');
  let persisted = {};
  try { persisted = parseEnv(await readStateFile(join(root, '.env'), 65536, true)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const origin = new URL(explicit || persisted.PUBLIC_ORIGIN || 'http://localhost:36080');
  const base = normalizeEntryBasePath(explicit ? origin.pathname : persisted.ENTRY_BASE_PATH);
  if (origin.username || origin.password || origin.search || origin.hash || !['http:', 'https:'].includes(origin.protocol) ||
    (origin.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))) throw new Error('构建地址必须是 HTTPS 根地址或节点路径；仅回环测试允许 HTTP');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory); if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid()) throw new Error('构建目录无效');
  const lease = await acquireFileLock(join(directory, '.build.lock'), { legacy: true, commands: true });
  const valid = () => { signal?.throwIfAborted(); lease.check(); };
  const cancel = () => { void lease.release(); };
  signal?.addEventListener('abort', cancel, { once: true });
  const execute = async (file, args, options) => { valid(); const result = await (run ? run(file, args, options) : lease.run(file, args, options)); valid(); return result; };
  const generation = randomBytes(16).toString('hex'), release = join(directory, 'releases', generation);
  const temporary = join(release, 'helper.tmp'), archive = join(release, 'package.tmp'), files = [];
  let created = false, published = false;
  try {
    const toolVersion = (await execute('go', ['version'], { env: { ...process.env, GOTOOLCHAIN: 'local' } })).stdout;
    if (!/^go version go1\.26\.4 /.test(toolVersion)) throw new Error('请先安装 Go 1.26.4；构建不会自动升级或下载工具链');
    const revision = (await execute('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim();
    const build = forwardBuildVersion(revision), server = origin.origin + (base === '/' ? '' : base);
    const windowsSource = persisted.FORWARD_WINDOWS_RELEASE;
    const pin = windowsSource === 'local' ? undefined : windowsSource;
    const inbox = join(directory, 'windows-signed');
    const signed = pin === undefined ? null : await readWindowsRelease(inbox, revision, pin);
    const previous = await prepareReleaseDirectory(directory);
    const previousPointer = previous ? (await artifactRead(join(directory, 'current.json'), ARTIFACT_LIMITS.pointer)).toString('utf8') : null;
    if (windowsSource === undefined && previous) {
      const manifest = JSON.parse(await artifactRead(join(directory, 'releases', previous, 'manifest.json'), ARTIFACT_LIMITS.manifest));
      if (manifest.windowsReleaseSHA256) throw Error('当前提供已签名的 Windows 助手，请配置对应发布的 FORWARD_WINDOWS_RELEASE');
    }
    await mkdir(release, { mode: 0o700 }); created = true;
    if (signed) await writeFile(join(release, 'windows-release.json'), signed.bytes, { flag: 'wx', mode: 0o600 });
    for (const [arch, name] of Object.entries(FORWARD_FILES)) {
      const platform = arch.split('-')[0];
      await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
      const imported = platform === 'windows' && signed !== null;
      if (!imported) await compileForward(execute, { source: join(root, 'client', 'forward'), arch, output: temporary, build, server });
      let artifact = temporary;
      let bytes = await artifactRead(imported ? join(inbox, name) : temporary, ARTIFACT_LIMITS.file);
      if (bytes.length < 64 || bytes.length > 32 * 1024 * 1024) throw new Error('助手产物无效或超过 32 MiB');
      if (platform === 'windows') {
        checkWindowsPE(bytes, arch, imported);
      } else if (platform === 'darwin') {
        await unlink(archive).catch(error => { if (error.code !== 'ENOENT') throw error; });
        await execute('python3', [join(root, 'scripts', 'forward_package.py'), arch, temporary, archive], { timeout: 30000, maxBuffer: 16384 });
        bytes = await artifactRead(archive, ARTIFACT_LIMITS.file); artifact = archive;
      } else throw new Error('不支持的助手平台');
      const hash = sha256(bytes);
      valid();
      if (imported) {
        if (hash !== signed.files[arch]) throw Error('Windows 助手与已验签发布的 SHA256 不匹配');
        await writeFile(join(release, name), bytes, { flag: 'wx', mode: 0o600 });
      } else await rename(artifact, join(release, name));
      files.push({ arch, name, size: bytes.length, sha256: hash, build });
    }
    await publish(join(release, 'manifest.json'), JSON.stringify({ version: 2, generation, server, windowsReleaseSHA256: pin, files }) + '\n', { valid, expected: null });
    // Keep the previous pointer and the build lock through the entry switch.
    // A failed switch takes the normal unpublished-generation cleanup path.
    if (beforeActivate) {
      valid();
      await beforeActivate();
      valid();
    }
    if (await currentGeneration(directory) !== previous) throw Error('助手发布入口已被其他操作修改，未覆盖');
    await publish(join(directory, 'current.json'), JSON.stringify({ version: 1, generation }) + '\n', { valid, expected: previousPointer });
    published = true;
    for (const file of files) console.log(file.name + ' · ' + file.size + ' bytes · SHA256 ' + file.sha256);
    return { generation, files };
  } finally {
    try {
      let owned = false; try { lease.check(); owned = true; } catch {}
      if (owned) { await unlink(temporary).catch(() => {}); await unlink(archive).catch(() => {}); }
      // A directory fsync may fail after the pointer's rename committed. Keep
      // the candidate unless it is confirmed absent from the publication.
      if (owned && created && !published) {
        let safe = false; try { safe = await currentGeneration(directory) !== generation; } catch {}
        if (safe) await removeRelease(directory, generation);
      }
    } finally { signal?.removeEventListener('abort', cancel); await lease.release(); }
  }
}
if (resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const controller = new AbortController(), cancel = () => controller.abort(Error('构建已取消，已发布的下载保留'));
  for (const name of ['SIGTERM', 'SIGINT']) process.on(name, cancel);
  try { await buildForward({ origin: process.argv[2], signal: controller.signal }); }
  catch (error) { console.error(controller.signal.aborted ? controller.signal.reason.message : error.message); process.exitCode = 1; }
  finally { for (const name of ['SIGTERM', 'SIGINT']) process.removeListener(name, cancel); }
}
