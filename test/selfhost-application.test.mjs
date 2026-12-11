import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { copyApplicationFiles } from '../scripts/selfhost-server.mjs';
import { createSelfhostCenter } from '../selfhost/center.mjs';
import { setCenterAssetModes } from './selfhost-fixture.mjs';
import { readBackendRevisions } from '../native/backend-version.mjs';

test('installed center boots with its packaged dependencies outside the repository', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'codex-selfhost-application-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await copyApplicationFiles(directory);
  await setCenterAssetModes(join(directory, 'selfhost/public'));
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
    import http from 'node:http';
    import { createSelfhostCenter } from './selfhost/center.mjs';
    import { listenCenter } from './selfhost/listeners.mjs';
    import { loadedBackendVersion } from './native/backend-version.mjs';
    const center = await createSelfhostCenter({
      origin: 'https://desk.example.test', dataDir: './state', port: 0, internalPort: 0,
      password: 'packaged_center_test_password', frpToken: 'packaged_frp_test_token_long',
      turnSecret: 'packaged_turn_test_secret_'.repeat(3),
    });
    try {
      await listenCenter(center, { port: 0, internalPort: 0 });
      const ready = await new Promise((resolve, reject) => {
        const request = http.get({ hostname: '127.0.0.1', port: center.server.address().port,
          path: '/healthz', headers: { host: 'desk.example.test' } }, response => {
          let body = '';
          response.on('data', chunk => { body += chunk; });
          response.once('error', reject);
          response.once('end', () => resolve(response.statusCode === 200 && JSON.parse(body).ok));
        });
        request.once('error', reject);
      });
      if (!ready) throw Error('Packaged center is not ready');
      const internal = await new Promise((resolve, reject) => {
        const request = http.get({ host: '127.0.0.1', port: center.internalServer.address().port,
          path: '/internal/healthz', headers: { host: 'desk.example.test' } }, response => {
          let body = ''; response.on('data', chunk => { body += chunk; }); response.once('error', reject);
          response.once('end', () => resolve(response.statusCode === 200 && JSON.parse(body).isolated));
        });
        request.once('error', reject);
      });
      if (!internal) throw Error('Packaged internal listener is not ready');
      console.log('packaged center ready');
      console.log('backend ' + (await loadedBackendVersion('center')).revision);
    } finally { await center.close(); }
  `], { cwd: directory, timeout: 15000, maxBuffer: 8192 });
  assert.match(stdout, /packaged center ready/);
  assert(stdout.includes('backend ' + (await readBackendRevisions(undefined, ['center'])).center));
});

test('the center rejects group-writable assets even when their contents are valid', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'codex-center-unsafe-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await copyApplicationFiles(directory);
  const publicDirectory = join(directory, 'selfhost/public');
  await setCenterAssetModes(publicDirectory);
  await chmod(join(publicDirectory, 'app.js'), 0o664);
  await assert.rejects(createSelfhostCenter({
    origin: 'https://desk.example.test', dataDir: join(directory, 'state'), publicDirectory,
    password: 'packaged_center_test_password', frpToken: 'packaged_frp_test_token_long',
  }), /中心前端资源权限或大小无效/);
});
