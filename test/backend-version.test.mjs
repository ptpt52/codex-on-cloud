import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readBackendRevisions, BACKEND_VERSION_LIMITS } from '../native/backend-version.mjs';
import { fixture } from './fixture.mjs';

async function sourceTree(t) {
  const root = await mkdtemp(join(tmpdir(), 'codex-backend-version-')); t.after(() => rm(root, { recursive: true, force: true }));
  for (const path of ['panel/public', 'native', 'selfhost', 'gateway', 'desktop', 'scripts']) await mkdir(join(root, path), { recursive: true });
  await writeFile(join(root, 'package.json'), '{}');
  await writeFile(join(root, 'package-lock.json'), '{"lockfileVersion":3,"packages":{"":{}}}');
  for (const path of ['panel/main.mjs', 'native/manager.mjs', 'native/desktop-worker.mjs', 'selfhost/main.mjs', 'desktop/agent.py', 'desktop/web-terminal.py', 'desktop/terminal_history.py', 'desktop/terminal_widths.py', 'panel/public/file-upload.js']) await writeFile(join(root, path), 'initial');
  await writeFile(join(root, 'panel/main.mjs'), "import './public/file-upload.js';");
  return root;
}
test('backend revisions track backend/shared sources separately from UI, state and Python helper', async t => {
  const root = await sourceTree(t), initial = await readBackendRevisions(root);
  await writeFile(join(root, 'panel/public/app.js'), 'new UI'); await mkdir(join(root, 'secrets')); await writeFile(join(root, 'secrets/password'), 'private');
  assert.deepEqual(await readBackendRevisions(root), initial);
  await writeFile(join(root, 'desktop/agent.py'), 'new helper'); const helper = await readBackendRevisions(root);
  assert.equal(helper.panel, initial.panel); assert.notEqual(helper.files, initial.files);
  await writeFile(join(root, 'panel/public/file-upload.js'), 'newSharedProtocol');
  assert.notEqual((await readBackendRevisions(root)).panel, initial.panel);
  await writeFile(join(root, 'native/new-backend.mjs'), 'newModule');
  await writeFile(join(root, 'native/manager.mjs'), "import './new-backend.mjs';");
  const changed = await readBackendRevisions(root);
  assert.notEqual(changed.manager, helper.manager); assert.equal(changed.actions, helper.actions);
});
test('backend digests ignore dev-only tools but track runtime pins, shared packages and integrity', async t => {
  const root = await sourceTree(t);
  const manifest = { dependencies: { runtime: '1.0.0' }, devDependencies: { lint: '1.0.0' } };
  const packages = {
    '': manifest,
    'node_modules/runtime': { version: '1.0.0', dependencies: { shared: '1.0.0' } },
    'node_modules/shared': { version: '1.0.0', integrity: 'before' },
    'node_modules/lint': { version: '1.0.0', dev: true, dependencies: { shared: '1.0.0' } },
    'node_modules/optional': { version: '1.0.0', devOptional: true },
  };
  const writeLock = () => writeFile(join(root, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages }));
  const writeManifest = () => writeFile(join(root, 'package.json'), JSON.stringify(manifest));
  await writeManifest(); await writeLock();
  const initial = await readBackendRevisions(root);
  manifest.devDependencies.lint = '2.0.0';
  packages['node_modules/lint'].version = '2.0.0';
  packages['node_modules/new-tool'] = { dev: true, version: '1.0.0' };
  await writeManifest(); await writeLock();
  assert.deepEqual(await readBackendRevisions(root), initial);
  manifest.dependencies.runtime = '2.0.0';
  await writeManifest();
  const pinned = await readBackendRevisions(root);
  for (const component of ['panel', 'manager', 'actions', 'center']) assert.notEqual(pinned[component], initial[component]);
  assert.equal(pinned.files, initial.files);
  manifest.dependencies.runtime = '1.0.0'; await writeManifest();
  packages['node_modules/shared'].integrity = 'after'; await writeLock();
  assert.notEqual((await readBackendRevisions(root)).panel, initial.panel);
  packages['node_modules/shared'].integrity = 'before';
  packages['node_modules/optional'].version = '2.0.0'; await writeLock();
  assert.notEqual((await readBackendRevisions(root)).panel, initial.panel);
});

test('editing the spawned terminal helper changes the panel deployment revision', async t => {
  const root = await sourceTree(t), before = await readBackendRevisions(root);
  await writeFile(join(root, 'desktop/terminal_widths.py'), 'updated terminal width helper');
  const after = await readBackendRevisions(root);
  assert.notEqual(after.panel, before.panel);
  assert.deepEqual({ ...after, panel: before.panel }, before);
});
test('backend source reads reject links and oversize files', async t => {
  const root = await sourceTree(t);
  await symlink('../package.json', join(root, 'native/linked.mjs')); await assert.rejects(readBackendRevisions(root));
  await rm(join(root, 'native/linked.mjs')); await writeFile(join(root, 'native/large.mjs'), 'x'.repeat(BACKEND_VERSION_LIMITS.file + 1)); await assert.rejects(readBackendRevisions(root));
});
for (const mode of ['terminal', 'desktop']) test(`authenticated ${mode} version diagnostics preserve tasks and match every required process`, async t => {
  const app = await fixture({ mode }); t.after(() => app.close());
  assert.equal((await app.request('/api/backend-version')).status, 401); await app.login();
  const before = app.managementStats.restarts, expected = await readBackendRevisions();
  const first = await (await app.request('/api/backend-version')).json();
  for (const component of ['panel', 'manager', 'files', ...(mode === 'desktop' ? ['actions'] : [])]) assert.equal(first.components[component].revision, expected[component]);
  await app.panel.reloadUI(); const next = await (await app.request('/api/backend-version')).json();
  assert.deepEqual(next, first); assert.equal(app.managementStats.restarts, before); assert.equal(app.terminalConnections, 0); assert.deepEqual(app.inputCalls, []);
});
