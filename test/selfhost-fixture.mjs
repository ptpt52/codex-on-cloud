import { chmod, cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSelfhostCenter as createCenter } from '../selfhost/center.mjs';

// Match the installer's read-only group/other permissions regardless of the
// checkout's umask. Only touch private fixture copies, never the source tree.
export async function setCenterAssetModes(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isFile()) throw Error('Expected a regular center asset');
    await chmod(join(directory, entry.name), 0o644);
  }
}

export async function createSelfhostCenter(options) {
  const directory = await mkdtemp(join(tmpdir(), 'codex-center-assets-'));
  try {
    await cp(new URL('../selfhost/public/', import.meta.url), directory, { recursive: true });
    await setCenterAssetModes(directory);
    // The center reads all asset bytes once during construction.
    return await createCenter({ ...options, publicDirectory: directory });
  } finally { await rm(directory, { recursive: true, force: true }); }
}
