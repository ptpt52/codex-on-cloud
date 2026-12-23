import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, lstat, link, unlink, open } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { root, maintenanceSettings, tunnelOptions } from '../native/config.mjs';
import { failoverBinary } from '../native/tunnel-failover.mjs';
import { acquireFileLock } from '../native/file-lock.mjs';

const version = '2026.10.0';
const assets = {
  x64: ['amd64', 'd33ff2d14475178d2012c2c56beba87389ac5ded27649519f198a7d3134a99db'],
  arm64: ['arm64', 'e6422b9d4f72d3194bc5a38676f13667c06666523217b842a877d72a80b5ac08'],
};
const maximum = 100 * 1024 * 1024;
async function boundedInfo(path) {
  const info = await lstat(path).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
  if (info && (!info.isFile() || info.uid !== process.getuid() || info.size > maximum)) throw Error('cloudflared 文件不是当前用户的有界普通文件');
  return info;
}

export async function installCloudflared({ directory, request = fetch } = {}) {
  if (process.platform !== 'linux' || !Object.hasOwn(assets, process.arch)) throw Error('只支持 Linux x86_64 / ARM64');
  if (process.getuid() === 0) throw Error('请用普通用户运行，不需要 sudo');
  const [arch, digest] = assets[process.arch], destination = join(directory, 'cloudflared'), temporary = destination + '.installing';
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const directoryInfo = await lstat(directory);
  if (!directoryInfo.isDirectory() || directoryInfo.uid !== process.getuid()) throw Error('cloudflared 安装目录无效');
  // One fixed staging file and lease. An interrupted installer leaves at most
  // one bounded file, and a subsequent installer can safely reclaim it.
  const lease = await acquireFileLock(destination + '.lock', { legacy: true });
  try {
    const staged = await boundedInfo(temporary), existing = await boundedInfo(destination);
    if (staged) {
      const published = staged.nlink === 2 && existing?.dev === staged.dev && existing.ino === staged.ino;
      if (staged.nlink !== 1 && !published) throw Error('cloudflared 临时文件链接无效');
      await unlink(temporary);
    }
    if (existing) {
      const file = await open(destination, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const info = await file.stat();
        if (!info.isFile() || info.uid !== process.getuid() || info.size > maximum || info.nlink !== 1 || !(info.mode & 0o100)) throw Error('已安装的 cloudflared 类型、大小或权限无效');
        const hash = createHash('sha256'), bytes = Buffer.alloc(65536);
        let offset = 0;
        while (offset < info.size) {
          const { bytesRead } = await file.read(bytes, 0, Math.min(bytes.length, info.size - offset), offset);
          if (!bytesRead) break;
          hash.update(bytes.subarray(0, bytesRead)); offset += bytesRead;
        }
        if (offset !== info.size || (await file.stat()).size !== info.size || hash.digest('hex') !== digest) throw Error('已安装的 cloudflared 与固定版本不符，未覆盖');
      } finally { await file.close(); }
      return false;
    }
    const response = await request(`https://github.com/cloudflare/cloudflared/releases/download/${version}/cloudflared-linux-${arch}`, { signal: AbortSignal.timeout(300_000) });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw Error(`下载失败：HTTP ${response.status}`);
    }
    const hash = createHash('sha256'); let size = 0;
    const verify = new Transform({ transform(chunk, _encoding, callback) {
      size += chunk.length;
      if (size > maximum) return callback(Error('安装包超过 100 MiB'));
      hash.update(chunk); callback(null, chunk);
    } });
    const file = await open(temporary, 'wx', 0o700);
    try {
      await file.chmod(0o700);
      await pipeline(response.body, verify, file.createWriteStream());
      if (hash.digest('hex') !== digest) throw Error('cloudflared SHA-256 校验失败');
      const result = spawnSync(temporary, ['--version'], { stdio: 'inherit', timeout: 15000 });
      if (result.status !== 0) throw Error('cloudflared 无法在本机运行');
      lease.check();
      await link(temporary, destination);
      return true;
    } finally { await file.close().finally(() => unlink(temporary)); }
  } finally { await lease.release(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = join(root, 'data', 'host-tools', 'usr', 'bin');
  if (tunnelOptions(maintenanceSettings()).protocol === 'failover') {
    if (!await boundedInfo(join(directory, 'cloudflared-failover'))) {
      console.log('首次准备 Cloudflare 自动容灾，构建固定版本 2026.10.0，使用 Go 1.26.8。');
      const build = spawnSync('bash', [join(root, 'scripts', 'build-tunnel.sh')], { cwd: root, stdio: 'inherit', timeout: 900000 });
      if (build.status !== 0) throw Error('容灾版构建失败。请检查网络及本机构建工具后重试 npm run build:tunnel');
    }
    failoverBinary(root);
    console.log('容灾版 cloudflared 已就绪。');
  } else {
    const installed = await installCloudflared({ directory });
    console.log(installed ? '已安装到项目私有目录。Tunnel 尚未启动。' : `cloudflared ${version} 已安装并通过校验。`);
  }
}
