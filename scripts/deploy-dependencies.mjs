import { cp, lstat, mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

const paths = root => {
  const stage = join(root, '.node-modules-update');
  return { stage, live: join(root, 'node_modules'), previous: join(stage, 'previous'), next: join(stage, 'node_modules') };
};

async function isDirectory(path) {
  const info = await lstat(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (info && (!info.isDirectory() || info.uid !== process.getuid())) throw Error('依赖更新目录类型或属主无效');
  return !!info;
}

// Both renames run under the deployment lease. A process killed between
// them leaves the original tree in the fixed backup slot.
export async function recoverDependencyUpdate(root) {
  const { stage, live, previous } = paths(root);
  if (!await isDirectory(stage)) return;
  if (await isDirectory(previous) && !await isDirectory(live)) await rename(previous, live);
  await rm(stage, { force: true, recursive: true });
}

export async function updateDependencies(root, install, verify) {
  const { stage, live, previous, next } = paths(root);
  const hadDependencies = await isDirectory(live);
  await mkdir(stage, { mode: 0o700 });
  try {
    for (const name of ['package.json', 'package-lock.json']) await cp(join(root, name), join(stage, name), { errorOnExist: true, force: false });
    await install(stage);
    if (!await isDirectory(next)) throw Error('锁定依赖未在暂存目录中完整安装');
    if (hadDependencies) await rename(live, previous);
    await rename(next, live);
    // Resolve imports at the actual service path. Move a failed candidate back
    // into staging so recovery restores the previous tree before returning.
    try { await verify(); }
    catch (error) { await rename(live, next); throw error; }
  } finally { await recoverDependencyUpdate(root); }
}
