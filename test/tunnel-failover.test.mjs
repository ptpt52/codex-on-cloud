import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cloudflareNode, settings, tunnelOptions } from '../native/config.mjs';
import { failoverBinary, superviseTunnel, tunnelReady } from '../native/tunnel-failover.mjs';

function harness(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const children = [], logs = [];
  let ready = false;
  const stop = superviseTunnel({
    launch(protocol) {
      const child = Object.assign(new EventEmitter(), {
        protocol, pid: children.length + 1, signals: [],
        kill(signal) { this.signals.push(signal); },
      });
      children.push(child);
      return child;
    },
    now: Date.now, log: message => logs.push(message), probe: () => ready,
  });
  t.after(stop);
  async function advance(seconds) {
    for (let i = 0; i < seconds; i += 3) {
      t.mock.timers.tick(3000);
      await Promise.resolve();
    }
  }
  return { stop, children, logs, advance, healthy(value) { ready = value; } };
}

test('a live but unregistered QUIC child gets one HTTP/2 peer after 30s, retained through flaps', async t => {
  const h = harness(t);
  await h.advance(27);
  assert.equal(h.children.length, 1);
  h.healthy(true); await h.advance(3);
  h.healthy(false); await h.advance(30);
  assert.equal(h.children.length, 1);
  await h.advance(3);
  assert.deepEqual(h.children.map(c => c.protocol), ['quic', 'http2']);
  const [quic, http] = h.children;
  h.healthy(true); await h.advance(120);
  assert.deepEqual(http.signals, []);
  h.healthy(false); await h.advance(6);
  h.healthy(true); await h.advance(120);
  assert.deepEqual(http.signals, []);
  await h.advance(3);
  assert.deepEqual(http.signals, ['SIGTERM']);
  assert.deepEqual(quic.signals, []);
  http.emit('exit', 0);
  h.healthy(false); await h.advance(33);
  assert.deepEqual(h.children.map(c => c.protocol), ['quic', 'http2', 'http2']);
  h.stop(); h.stop();
  assert.deepEqual(quic.signals, ['SIGTERM']);
  assert.deepEqual(h.children[2].signals, ['SIGTERM']);
  await h.advance(12);
  assert.deepEqual(h.children[2].signals, ['SIGTERM', 'SIGKILL']);
  assert.equal(h.children.length, 3);
});

test('early process exits preserve the outage clock, respect backoff and recover the backup', async t => {
  const h = harness(t);
  h.children[0].emit('exit', 1);
  await h.advance(9);
  assert.equal(h.children.length, 1);
  await h.advance(3); h.children[1].emit('exit', 1);
  await h.advance(12); h.children[2].emit('exit', 1);
  await h.advance(6);
  assert.equal(h.children[3].protocol, 'http2');
  h.children[3].emit('exit', 1);
  await h.advance(12);
  assert.deepEqual(h.children.slice(4).map(c => c.protocol), ['quic', 'http2']);
  assert.equal(h.logs.length, 1);
});

test('a late success from a dead child or a suspended monitor cannot retire the backup', async t => {
  const h = harness(t);
  await h.advance(30);
  const [quic, http] = h.children;
  h.healthy(true); await h.advance(120);
  t.mock.timers.tick(3000); quic.emit('exit', 1); await Promise.resolve();
  await h.advance(18);
  t.mock.timers.tick(180_000); await Promise.resolve();
  assert.deepEqual(http.signals, []);
  await h.advance(120);
  assert.deepEqual(http.signals, ['SIGTERM']);
});

test('stop during an in-flight check cancels all future starts', async t => {
  const h = harness(t);
  await h.advance(27);
  let release;
  h.healthy(new Promise(resolve => { release = resolve; }));
  t.mock.timers.tick(3000);
  h.stop(); h.children[0].emit('exit', 0);
  release(false); await Promise.resolve(); await h.advance(90);
  assert.equal(h.children.length, 1);
});

test('only bounded positive readiness responses count, without following redirects', async t => {
  let status = 200, body, unexpected = 0;
  const server = createServer((req, res) => {
    if (req.url !== '/ready') unexpected++;
    res.writeHead(status, { location: '/other' }); res.end(body);
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => server.close());
  for ([status, body] of [[200, '{}'], [200, '{"readyConnections":0}'], [503, '{"readyConnections":2}'],
    [200, ' '.repeat(4096) + '{"readyConnections":1}'], [200, 'invalid'], [302, '']]) {
    assert.equal(await tunnelReady(server.address().port), false);
  }
  status = 200; body = '{"readyConnections":2}';
  assert.equal(await tunnelReady(server.address().port), true);
  assert.equal(unexpected, 0);
});

test('default failover reserves a distinct loopback port and requires the separate connector', () => {
  const options = env => tunnelOptions(settings(env));
  assert.equal(options({}).protocol, 'failover');
  for (const protocol of ['auto', 'quic', 'http2']) assert.equal(options({ TUNNEL_PROTOCOL: protocol }).protocol, protocol);
  assert.equal(options({ TUNNEL_PROTOCOL: 'quic' }).backupPort, undefined);
  const env = { TUNNEL_PROTOCOL: 'failover' };
  assert.equal(options(env).backupPort, 36905);
  for (const port of ['36903', '36902', '36080', '65536', 'bad']) {
    assert.throws(() => options({ ...env, TUNNEL_FALLBACK_METRICS_PORT: port }), /Tunnel|METRICS/);
  }
  assert.throws(() => failoverBinary('/does/not/exist'), /build:tunnel/);
});

test('only a configured Cloudflare node enables the backup port by default', async t => {
  const root = await mkdtemp(join(tmpdir(), 'tunnel-default-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const env = { PUBLIC_ORIGIN: 'https://example.test' };
  assert.equal(cloudflareNode(env, root), false);
  await mkdir(join(root, 'secrets'));
  await writeFile(join(root, 'secrets/tunnel_token'), 'fixture');
  assert.equal(cloudflareNode(env, root), true);
  assert.equal(cloudflareNode({ ...env, SELFHOST_NODE_CONFIG_FILE: './selfhost' }, root), false);
  assert.equal(cloudflareNode({ PUBLIC_ORIGIN: 'http://localhost:36080' }, root), false);
});
