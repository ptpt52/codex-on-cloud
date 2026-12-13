import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, writeFile, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { serverUpdate } from '../selfhost/server-update.mjs';
import { caddyAcmeBootstrap, caddyConfig } from '../selfhost/server-config.mjs';
import { selfhostPackages } from '../scripts/selfhost-packages.mjs';

async function setup(t) {
  const root = await mkdtemp('/tmp/codex-server-update-'); t.after(() => rm(root, { recursive: true, force: true }));
  const files = [join(root, 'Caddyfile'), join(root, 'new-unit')], directory = join(root, 'backup');
  await writeFile(files[0], 'old https configuration', { mode: 0o640 });
  await chmod(files[0], 0o640);
  const application = { current: join(root, 'app'), previous: join(root, 'app.previous'), failed: join(root, 'app.failed') };
  await mkdir(application.current); await writeFile(join(application.current, 'version'), 'old');
  const calls = [], run = async (_file, args) => { calls.push(args); return { ok: true, stdout: args[0] === 'is-active' ? 'active' : args[0] === 'is-enabled' ? 'enabled' : '' }; };
  return { directory, files, application, services: ['center', 'edge'], run, calls };
}

test('certificate bootstrap preserves HTTPS while adding or refreshing HTTP-01 routes', () => {
  for (const redirectHttp of [false, true]) {
    const previous = caddyConfig('desk.example.test', { redirectHttp });
    const next = caddyAcmeBootstrap('desk.example.test', '/new/webroot', previous);
    assert(next.includes('https://desk.example.test {')); assert(next.includes('tls /etc/codex-selfhost/tls/fullchain.pem'));
    assert(next.includes('root * /new/webroot')); assert.equal(next.match(/http:\/\/desk.example.test \{/g).length, 1);
    assert(!next.includes('auto_https off'));
  }
  assert(caddyAcmeBootstrap('desk.example.test', '/webroot').includes('auto_https off'));
});

test('failed updates restore configuration, file permissions, application and previous service state', async t => {
  const h = await setup(t), transaction = await serverUpdate(h);
  await transaction.applicationChanging(); await rename(h.application.current, h.application.previous);
  await mkdir(h.application.current); await writeFile(join(h.application.current, 'version'), 'new');
  await writeFile(h.files[0], 'HTTP bootstrap'); await writeFile(h.files[1], 'new unit');
  await transaction.rollback();
  assert.equal(await readFile(h.files[0], 'utf8'), 'old https configuration'); assert.equal((await stat(h.files[0])).mode & 0o777, 0o640);
  assert.equal(await readFile(join(h.application.current, 'version'), 'utf8'), 'old');
  await assert.rejects(stat(h.files[1]), { code: 'ENOENT' }); await assert.rejects(stat(h.directory), { code: 'ENOENT' });
  assert(h.calls.some(args => args.join(' ') === 'restart center edge'));
});

test('recovery restores files atomically when the backup and configuration occupy different mounts', async t => {
  const h = await setup(t);
  const base = await mkdtemp('/dev/shm/codex-center-update-').catch(() => null);
  if (!base) { t.skip('no writable temporary mount'); return; }
  t.after(() => rm(base, { recursive: true, force: true }));
  if ((await stat(base)).dev === (await stat(h.files[0])).dev) { t.skip('no independent temporary mount'); return; }
  const config = join(base, 'Caddyfile');
  const options = { ...h, files: [config] };
  await writeFile(config, 'old edge settings', { mode: 0o640 });
  await chmod(config, 0o640);
  await serverUpdate(options);
  await writeFile(config, 'replaced settings');
  await chmod(config, 0o600);
  await writeFile(config + '.codex-recover', 'interrupted earlier recovery', { mode: 0o600 });
  await (await serverUpdate({ ...options, recover: true })).rollback();
  assert.equal(await readFile(config, 'utf8'), 'old edge settings');
  assert.equal((await stat(config)).mode & 0o777, 0o640);
  await assert.rejects(stat(config + '.codex-recover'), { code: 'ENOENT' });
});

test('an incomplete restore retains private bounded backups and can be recovered without replaying installation', async t => {
  const h = await setup(t), transaction = await serverUpdate(h);
  await writeFile(h.files[0], 'broken');
  const original = h.run;
  // A second process sees the same journal; service-stop failure must preserve it.
  const failed = await serverUpdate({ ...h, recover: true, run: async (_file, args) => args[0] === 'stop' ? { ok: false } : { ok: true, stdout: 'active' } });
  await assert.rejects(failed.rollback(), /无法确认/);
  assert.equal((await stat(h.directory)).mode & 0o777, 0o700);
  await assert.rejects(serverUpdate(h), /未完成/);
  await (await serverUpdate({ ...h, recover: true, run: original })).rollback();
  assert.equal(await readFile(h.files[0], 'utf8'), 'old https configuration');
  void transaction;
});

test('successful updates discard their backup and leave the new configuration in place', async t => {
  const h = await setup(t), transaction = await serverUpdate(h);
  await writeFile(h.files[0], 'new https configuration'); await transaction.commit();
  assert.equal(await readFile(h.files[0], 'utf8'), 'new https configuration');
  await assert.rejects(stat(h.directory), { code: 'ENOENT' });
});

test('failed binary upgrades recover the previous executable and remain compatible with old journals', async t => {
  const h = await setup(t);
  const node = join(h.application.current, '..', 'node'), frps = join(h.application.current, '..', 'frps');
  const binaries = [node, frps], opts = { ...h, binaries };
  const old = Buffer.alloc(1024 * 1024 + 1, 13);
  await writeFile(node, old, { mode: 0o755 });
  await chmod(node, 0o755);
  await serverUpdate(opts);
  await writeFile(node, 'new runtime'); await writeFile(frps, 'new binary', { mode: 0o755 });
  await chmod(node, 0o600);
  await (await serverUpdate({ ...opts, recover: true })).rollback();
  assert.deepEqual(await readFile(node), old);
  assert.equal((await stat(node)).mode & 0o777, 0o755);
  await assert.rejects(stat(frps), { code: 'ENOENT' });
  await serverUpdate(h);
  await (await serverUpdate({ ...opts, recover: true })).rollback();
  assert.deepEqual(await readFile(node), old);
});

test('Ubuntu security revisions keep the installer on its pinned upstream versions', async () => {
  const ubuntu = { caddy: '2.6.2-6ubuntu0.24.04.19', certbot: '2.9.0-1ubuntu0.4', coturn: '4.6.1-1build4.2' };
  const policy = name => `  Installed: (none)\n  Candidate: ${ubuntu[name]}\n`;
  assert.deepEqual(await selfhostPackages(Object.keys(ubuntu), policy), Object.entries(ubuntu).map(([name, version]) => `${name}=${version}`));
  for (const candidate of ['(none)', '2.6.20-1', '2.7.0-1']) {
    await assert.rejects(selfhostPackages(['caddy'], () => '  Candidate: ' + candidate), /没有兼容/);
  }
});

test('recovery only cleans a committed journal and never rolls back an already validated update', async t => {
  const h = await setup(t); await serverUpdate(h);
  await writeFile(h.files[0], 'committed configuration');
  const manifest = join(h.directory, 'manifest.json'), state = JSON.parse(await readFile(manifest, 'utf8'));
  state.committed = true; await writeFile(manifest, JSON.stringify(state)); h.calls.length = 0;
  assert.deepEqual(await (await serverUpdate({ ...h, recover: true })).rollback(), { committed: true });
  assert.equal(await readFile(h.files[0], 'utf8'), 'committed configuration'); assert.deepEqual(h.calls, []);
});

test('oversized configuration is rejected before changing files or services', async t => {
  const h = await setup(t); await writeFile(h.files[0], Buffer.alloc(1024 * 1024 + 1));
  await assert.rejects(serverUpdate(h), /大小无效/);
  assert.equal((await stat(h.files[0])).size, 1024 * 1024 + 1); assert.deepEqual(h.calls, []);
  await assert.rejects(stat(h.directory), { code: 'ENOENT' });
});

for (const stage of ['prepared', 'current-moved', 'target-activated']) test(`application rollback recovers after interruption at ${stage} without replaying the switch`, async t => {
  const h = await setup(t);
  await mkdir(h.application.previous); await writeFile(join(h.application.previous, 'version'), 'previous');
  const transaction = await serverUpdate(h); await transaction.applicationRollingBack();
  if (stage !== 'prepared') await rename(h.application.current, h.application.failed);
  if (stage === 'target-activated') await rename(h.application.previous, h.application.current);
  await assert.rejects(serverUpdate(h), /未完成/);
  await (await serverUpdate({ ...h, recover: true })).rollback();
  assert.equal(await readFile(join(h.application.current, 'version'), 'utf8'), 'old');
  assert.equal(await readFile(join(h.application.previous, 'version'), 'utf8'), 'previous');
  await assert.rejects(stat(h.directory), { code: 'ENOENT' });
});

test('rollback recovery preserves an operator replacement and remains retryable after services cannot stop', async t => {
  const h = await setup(t); await mkdir(h.application.previous); await writeFile(join(h.application.previous, 'version'), 'previous');
  const transaction = await serverUpdate(h); await transaction.applicationRollingBack();
  await rename(h.application.current, h.application.failed); await rename(h.application.previous, h.application.current);
  const failed = await serverUpdate({ ...h, recover: true, run: async () => ({ ok: false, stdout: 'active' }) });
  await assert.rejects(failed.rollback(), /无法确认/); await stat(h.directory);
  const parked = h.application.current + '.operator'; await rename(h.application.current, parked); await mkdir(h.application.current);
  await assert.rejects((await serverUpdate({ ...h, recover: true })).rollback(), /目录已变化/);
  await rm(h.application.current, { recursive: true }); await rename(parked, h.application.current);
  await (await serverUpdate({ ...h, recover: true })).rollback();
  assert.equal(await readFile(join(h.application.current, 'version'), 'utf8'), 'old');
});

test('committed application rollback keeps the selected previous version on recovery', async t => {
  const h = await setup(t); await mkdir(h.application.previous); await writeFile(join(h.application.previous, 'version'), 'previous');
  const transaction = await serverUpdate(h); await transaction.applicationRollingBack();
  await rename(h.application.current, h.application.failed); await rename(h.application.previous, h.application.current);
  await transaction.commit();
  assert.equal(await readFile(join(h.application.current, 'version'), 'utf8'), 'previous');
  assert.equal(await readFile(join(h.application.failed, 'version'), 'utf8'), 'old');
  await assert.rejects(stat(h.directory), { code: 'ENOENT' });
});

for (const scoped of [false, true]) test(`${scoped ? 'scoped' : 'legacy'} application rollback preserves renewed certificates and never stops edge or TURN services during recovery`, async t => {
  const h = await setup(t); await mkdir(h.application.previous); await writeFile(join(h.application.previous, 'version'), 'previous');
  const options = { ...h, services: ['center', 'frps', 'edge', 'turn'], applicationServices: ['center', 'frps'] };
  const transaction = await serverUpdate({ ...options, applicationOnly: scoped }); await transaction.applicationRollingBack();
  await rename(h.application.current, h.application.failed); await rename(h.application.previous, h.application.current);
  await writeFile(h.files[0], 'renewed certificate configuration', { mode: 0o640 });
  const manifest = JSON.parse(await readFile(join(h.directory, 'manifest.json'), 'utf8'));
  if (scoped) { assert.equal(manifest.applicationOnly, true); assert.deepEqual(manifest.files, []); assert.deepEqual(manifest.services.map(value => value.name), ['center', 'frps']); }
  h.calls.length = 0;
  // A fresh recover command must infer the restricted scope from the journal.
  await (await serverUpdate({ ...options, recover: true })).rollback();
  assert.equal(await readFile(h.files[0], 'utf8'), 'renewed certificate configuration');
  assert.equal(await readFile(join(h.application.current, 'version'), 'utf8'), 'old');
  assert(h.calls.some(args => args.join(' ') === 'restart center frps'));
  assert(h.calls.every(args => !args.includes('edge') && !args.includes('turn')));
});
