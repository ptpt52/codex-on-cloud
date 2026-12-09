import { constants } from 'node:fs';
import { chmod, chown, lstat, mkdir, open, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';

// One private backup: 8 MiB of configuration, up to three 256 MiB binaries,
// and a 32 KiB manifest.
// Backups survive failed restoration; recovery never runs commands from disk.
const MAX_FILE = 1024 * 1024, MAX_TOTAL = 8 * MAX_FILE, MAX_BINARY = 256 * MAX_FILE, MAX_MANIFEST = 32768;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const identity = stat => ({ dev: stat.dev, ino: stat.ino });
const sameDirectory = (stat, expected) => !!expected && stat?.isDirectory() && !stat.isSymbolicLink() && stat.dev === expected.dev && stat.ino === expected.ino;
const validIdentity = value => value && Number.isSafeInteger(value.dev) && Number.isSafeInteger(value.ino);
async function syncDirectory(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try { await file.sync(); } finally { await file.close(); }
}
async function info(path) { try { return await lstat(path); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } }
async function bounded(path, limit) {
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try { const stat = await fd.stat(); if (!stat.isFile() || stat.size > limit) throw Error('更新备份文件类型或大小无效');
    const bytes = Buffer.alloc(stat.size + 1); let count = 0;
    while (count < bytes.length) { const { bytesRead } = await fd.read(bytes, count, bytes.length - count, count); if (!bytesRead) break; count += bytesRead; }
    const after = await fd.stat();
    if (count !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) throw Error('更新备份文件正在修改');
    return bytes.subarray(0, count);
  } finally { await fd.close(); }
}

async function restoreAcrossFilesystems(path, bytes, entry) {
  const next = path + '.codex-recover';
  const stale = await info(next);
  if (stale) {
    if (!stale.isFile() || stale.uid !== process.getuid() || stale.nlink !== 1) throw Error('恢复暂存路径被占用：' + next);
    await unlink(next);
  }
  const file = await open(next, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    try {
      await file.writeFile(bytes);
      await file.chown(entry.uid, entry.gid);
      await file.chmod(entry.mode);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(next, path);
  } finally {
    await unlink(next).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

export async function serverUpdate({ directory, files, binaries = [], application, services, applicationServices = services, applicationOnly = false, run, recover = false }) {
  if (files.length > 32 || binaries.length > 3 || new Set([...files, ...binaries]).size !== files.length + binaries.length) throw Error('更新备份路径无效');
  const limit = path => binaries.includes(path) ? MAX_BINARY : MAX_FILE;
  if (!Array.isArray(applicationServices) || new Set(applicationServices).size !== applicationServices.length || applicationServices.some(name => !services.includes(name))) throw Error('应用恢复服务范围无效');
  const applicationScope = () => { files = []; services = applicationServices; };
  const manifestFile = join(directory, 'manifest.json'); let state;
  const save = async (published = () => {}) => {
    const bytes = JSON.stringify(state); if (Buffer.byteLength(bytes) > MAX_MANIFEST) throw Error('更新恢复记录过大');
    const next = manifestFile + '.next', file = await open(next, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600);
    try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
    await rename(next, manifestFile); published(); await syncDirectory(directory);
  };
  if (recover) {
    const stat = await info(directory);
    if (!stat?.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || stat.mode & 0o077) throw Error('更新备份目录无效');
    state = JSON.parse(await bounded(manifestFile, MAX_MANIFEST));
    if (state.applicationOnly !== undefined && typeof state.applicationOnly !== 'boolean') throw Error('更新恢复范围无效');
    if (state.applicationOnly) applicationScope();
    else if (state.version === 2) files = [...files, ...binaries];
    if (typeof state.committed !== 'boolean') throw Error('更新提交状态无效');
    if (state.rollbackTarget !== undefined && (!validIdentity(state.rollbackTarget) || !validIdentity(state.applicationBefore))) throw Error('应用回滚恢复记录无效');
    const validFile = (entry, index) => entry?.path === files[index] && typeof entry.exists === 'boolean' && (!entry.exists ||
      /^[a-f0-9]{64}$/.test(entry.hash) && Number.isInteger(entry.size) && entry.size >= 0 && entry.size <= limit(entry.path) &&
      Number.isInteger(entry.mode) && entry.mode >= 0 && entry.mode <= 0o777 && Number.isInteger(entry.uid) && entry.uid >= 0 && Number.isInteger(entry.gid) && entry.gid >= 0);
    if (![1, 2].includes(state.version) || !Array.isArray(state.files) || state.files.length !== files.length || !state.files.every(validFile) ||
        state.files.reduce((sum, entry) => sum + (entry.exists && !binaries.includes(entry.path) ? entry.size : 0), 0) > MAX_TOTAL ||
        typeof state.applicationChanged !== 'boolean' || state.applicationBefore !== null && !validIdentity(state.applicationBefore) ||
        !Array.isArray(state.services) || state.services.length !== services.length || state.services.some((entry, index) => entry.name !== services[index] || typeof entry.active !== 'boolean' || typeof entry.enabled !== 'boolean')) throw Error('更新恢复记录无效');
    if (state.rollbackTarget && !state.applicationOnly && !state.committed) {
      // Earlier application-rollback journals captured all config/services.
      // Validate the old record first, then durably narrow its recovery scope.
      state.files = []; state.services = applicationServices.map(name => state.services.find(entry => entry.name === name));
      state.applicationOnly = true; applicationScope(); await save();
    }
  } else {
    if (applicationOnly) applicationScope();
    else files = [...files, ...binaries];
    if (await info(directory)) throw Error('存在未完成的服务器更新，请先运行 selfhost-server.sh recover');
    await mkdir(directory, { mode: 0o700 });
    try {
      const app = await info(application.current);
      if (app && (!app.isDirectory() || app.isSymbolicLink())) throw Error('应用目录无效');
      state = { version: !applicationOnly && binaries.length ? 2 : 1, files: [], services: [], committed: false, applicationChanged: false, applicationBefore: app ? { dev: app.dev, ino: app.ino } : null };
      if (applicationOnly) state.applicationOnly = true;
      let total = 0;
      for (const [index, path] of files.entries()) {
        const stat = await info(path);
        if (!stat) { state.files.push({ path, exists: false }); continue; }
        if (!stat.isFile() || stat.isSymbolicLink()) throw Error('拒绝备份非普通配置文件：' + path);
        const bytes = await bounded(path, limit(path));
        if (!binaries.includes(path)) total += bytes.length;
        if (total > MAX_TOTAL) throw Error('更新配置备份超过 8 MiB');
        const backup = await open(join(directory, String(index)), 'wx', 0o600);
        try { await backup.writeFile(bytes); await backup.sync(); } finally { await backup.close(); }
        state.files.push({ path, exists: true, hash: hash(bytes), size: bytes.length, mode: stat.mode & 0o777, uid: stat.uid, gid: stat.gid });
      }
      for (const name of services) {
        const active = await run('systemctl', ['is-active', name]), enabled = await run('systemctl', ['is-enabled', name]);
        state.services.push({ name, active: active.ok && active.stdout === 'active', enabled: enabled.ok && ['enabled', 'enabled-runtime'].includes(enabled.stdout) });
      }
      await save(); await syncDirectory(dirname(directory));
    } catch (error) { await rm(directory, { recursive: true, force: true }); throw error; }
  }
  const required = async args => { const value = await run('systemctl', args); if (!value.ok) throw Error('恢复服务失败：systemctl ' + args.join(' ')); };
  return {
    get committed() { return state.committed === true; },
    async applicationChanging() { state.applicationChanged = true; await save(); },
    async applicationRollingBack() {
      const current = await info(application.current), previous = await info(application.previous);
      if (!sameDirectory(current, state.applicationBefore) || !previous?.isDirectory() || previous.isSymbolicLink() || sameDirectory(previous, state.applicationBefore)) throw Error('应用目录已变化或没有可回滚的上一版，未切换');
      state.rollbackTarget = identity(previous); state.applicationChanged = true; await save();
    },
    async commit() {
      if (state.applicationChanged) await syncDirectory(dirname(application.current));
      if (state.version === 2) for (const path of new Set(binaries.map(path => dirname(path)))) await syncDirectory(path);
      let published = false;
      state.committed = true;
      try { await save(() => { published = true; }); } catch (error) { if (!published) state.committed = false; throw error; }
      await rm(directory, { recursive: true, force: true });
    },
    async rollback() {
      if (state.committed) { await rm(directory, { recursive: true, force: true }); return { committed: true }; }
      const stopped = await run('systemctl', ['stop', ...services]);
      if (!stopped.ok) for (const name of services) {
        const active = await run('systemctl', ['is-active', name]);
        if (!['inactive', 'failed', 'unknown'].includes(active.stdout)) throw Error('无法确认服务已停止：' + name);
      }
      for (const service of state.services) if (!service.enabled) {
        const disabled = await run('systemctl', ['disable', service.name]);
        if (!disabled.ok) { const loaded = await run('systemctl', ['show', service.name, '--property=LoadState', '--value']); if (!loaded.ok || loaded.stdout !== 'not-found') throw Error('无法恢复服务自启动状态：' + service.name); }
      }
      for (const [index, entry] of state.files.entries()) {
        const path = entry.path, current = await info(path);
        if (current && (!current.isFile() || current.isSymbolicLink())) throw Error('恢复目标不是普通文件：' + path);
        if (!entry.exists) { if (current) await unlink(path); continue; }
        const backup = join(directory, String(index));
        if (await info(backup)) {
          const bytes = await bounded(backup, limit(path));
          if (bytes.length !== entry.size || hash(bytes) !== entry.hash) throw Error('备份校验失败');
          try { await rename(backup, path); }
          catch (error) {
            if (error.code !== 'EXDEV') throw error;
            await restoreAcrossFilesystems(path, bytes, entry);
          }
        } else if (!current || hash(await bounded(path, limit(path))) !== entry.hash) throw Error('备份缺失，保留现场：' + path);
        await chmod(path, entry.mode); await chown(path, entry.uid, entry.gid);
      }
      if (state.applicationChanged) {
        const current = await info(application.current), previous = await info(application.previous), before = state.applicationBefore;
        const original = stat => sameDirectory(stat, before);
        if (state.rollbackTarget) {
          const failed = await info(application.failed);
          if (!original(current)) {
            if (!original(failed)) throw Error('回滚前的应用目录已变化，保留恢复记录');
            if (current) {
              if (!sameDirectory(current, state.rollbackTarget) || previous) throw Error('回滚目标目录已变化，保留恢复记录');
              await rename(application.current, application.previous);
            } else if (!sameDirectory(previous, state.rollbackTarget)) throw Error('上一版应用目录已变化，保留恢复记录');
            await rename(application.failed, application.current);
          } else if (!sameDirectory(previous, state.rollbackTarget)) throw Error('上一版应用目录已变化，保留恢复记录');
        } else if (before && !original(current)) {
          if (!original(previous)) throw Error('原应用目录已变化，保留更新备份');
          if (current) { await rm(application.failed, { recursive: true, force: true }); await rename(application.current, application.failed); }
          await rename(application.previous, application.current);
        } else if (!before && current) await rm(application.current, { recursive: true, force: true });
        await syncDirectory(dirname(application.current));
      }
      await required(['daemon-reload']);
      for (const service of state.services) if (service.enabled) await required(['enable', service.name]);
      const active = state.services.filter(service => service.active).map(service => service.name);
      if (active.length) await required(['restart', ...active]);
      await rm(directory, { recursive: true, force: true });
    },
  };
}
