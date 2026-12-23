import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createTunnelDiagnostics } from '../panel/diagnostics.mjs';
import { fixture } from './fixture.mjs';

async function endpoint(t, handler) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return `http://127.0.0.1:${server.address().port}/diag/tunnel`;
}

test('diagnostics require login and expose only active connection counts', async t => {
  const app = await fixture(); t.after(() => app.close());
  assert.equal((await app.request('/api/diagnostics')).status, 401);
  assert.equal(app.received.filter(item => item.url === '/diag/tunnel').length, 0);
  assert.equal(app.received.filter(item => item.url === '/health').length, 0);
  await app.login();
  const response = await app.request('/api/diagnostics');
  assert.equal(response.status, 200);
  const { tunnel, files, services } = await response.json();
  assert.deepEqual(files, { ready: true }); assert.equal(services.files.state, 'active');
  assert.deepEqual({ ...tunnel, checkedAt: 0 }, { available: true, connections: 3, ipv4: 1, ipv6: 2, quic: 3, http2: 0, failover: false, checkedAt: 0 });
  assert.ok(tunnel.checkedAt > 0);
  const serialized = JSON.stringify(tunnel);
  assert.ok(!serialized.includes('private-') && !serialized.includes('2001:db8') && !serialized.includes('192.0.2'));
  const upstream = app.received.find(item => item.url === '/diag/tunnel');
  assert.equal(upstream.headers.cookie, undefined);
  assert.equal(upstream.headers.authorization, undefined);
});

test('file readiness refuses an oversized chunked helper record', async t => {
  const app = await fixture(); t.after(() => app.close()); await app.login();
  const url = await endpoint(t, (_req, res) => {
    res.write(' '.repeat(4096));
    res.end(JSON.stringify({ ready: true, uploadProtocol: 1, quotaProtocol: 1 }));
  });
  app.config.fileAgentUrl = new URL(url).origin;
  assert.deepEqual((await (await app.request('/api/diagnostics')).json()).files, { ready: false });
});

test('file readiness stays independent of unit availability and an active unit does not guarantee a working interface', async t => {
  const app = await fixture(); t.after(() => app.close());
  app.config.fileAgentUrl = 'http://127.0.0.1:1';
  await app.login();
  const { services, files } = await (await app.request('/api/diagnostics')).json();
  assert.equal(services.files.state, 'active'); assert.equal(services.manager.state, 'active');
  assert.deepEqual(files, { ready: false });
  assert.equal((await app.request('/healthz')).status, 200);
  const standalone = await fixture({ serviceDiagnostics: async () => ({ available: false }) }); t.after(() => standalone.close());
  await standalone.login();
  const value = await (await standalone.request('/api/diagnostics')).json();
  assert.deepEqual(value.services, { available: false }); assert.deepEqual(value.files, { ready: true });
});

test('a diagnostic reply cannot outlive the login that requested it', async t => {
  let release, started;
  const gate = new Promise(resolve => { release = resolve; }), called = new Promise(resolve => { started = resolve; });
  const app = await fixture({ serviceDiagnostics: async () => { started(); await gate; return { available: false }; } }); t.after(() => app.close());
  await app.login();
  const pending = app.request('/api/diagnostics'); await called;
  try { assert.equal((await app.request('/api/logout', { method: 'POST' })).status, 200); }
  finally { release(); }
  assert.equal((await pending).status, 401);
});

test('concurrent diagnostic reads share a bounded single request and cache', async t => {
  let calls = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  const url = await endpoint(t, async (_req, res) => {
    calls++; await gate;
    res.end(JSON.stringify({ connections: [] }));
  });
  const read = createTunnelDiagnostics(url);
  const pending = Array.from({ length: 12 }, () => read());
  release();
  const results = await Promise.all(pending);
  assert.equal(calls, 1);
  assert.deepEqual(results[0].connections, 0);
  assert.deepEqual(await read(), results[0]);
  assert.equal(calls, 1);
});

test('the native empty-connection response is reported as zero instead of unavailable', async t => {
  const url = await endpoint(t, (_req, res) => res.end(JSON.stringify({
    tunnelID: '00000000-0000-0000-0000-000000000001', connectorID: '00000000-0000-0000-0000-000000000002',
  })));
  const result = await createTunnelDiagnostics(url)();
  assert.deepEqual({ ...result, checkedAt: 0 }, { available: true, connections: 0, ipv4: 0, ipv6: 0, quic: 0, http2: 0, failover: false, checkedAt: 0 });
});

test('invalid and oversized diagnostic responses remain unknown instead of reporting disconnected', async t => {
  for (const body of ['not json', JSON.stringify({ connections: Array(65).fill({}) }), JSON.stringify({ connections: [{}] }), JSON.stringify({ connections: [{ isConnected: true, edgeAddress: 'invalid' }] }), 'x'.repeat(32 * 1024 + 1)]) {
    const url = await endpoint(t, (_req, res) => res.end(body));
    const result = await createTunnelDiagnostics(url)();
    assert.equal(result.available, false);
    assert.equal(result.connections, null);
    assert.equal(result.ipv6, null);
  }
});

test('diagnostics reject arbitrary endpoints and do not follow redirects', async t => {
  for (const url of ['https://127.0.0.1/diag/tunnel', 'http://example.com/diag/tunnel', 'http://127.0.0.1/config', 'http://user:password@127.0.0.1/diag/tunnel', 'http://127.0.0.1/diag/tunnel?url=http://example.com']) assert.throws(() => createTunnelDiagnostics(url));
  let calls = 0;
  const target = await endpoint(t, (_req, res) => { calls++; res.end('{}'); });
  const source = await endpoint(t, (_req, res) => { res.writeHead(302, { location: target }); res.end(); });
  assert.equal((await createTunnelDiagnostics(source)()).available, false);
  assert.equal(calls, 0);
});

test('slow or missing diagnostics do not block other panel requests', { timeout: 5000 }, async t => {
  const url = await endpoint(t, (_req, res) => { res.writeHead(200); res.write('{'); });
  const app = await fixture({ tunnelDiagnosticsUrl: url }); t.after(() => app.close());
  await app.login();
  const pending = app.request('/api/diagnostics');
  assert.equal((await app.request('/healthz')).status, 200);
  assert.equal((await (await pending).json()).tunnel.available, false);
  assert.equal((await createTunnelDiagnostics()()).available, false);
});

test('the pinned connector omits HTTP/2 zero values and inactive protocols are excluded', async t => {
  const url = await endpoint(t, (_, res) => res.end(JSON.stringify({
    tunnelID: '00000000-0000-0000-0000-000000000001', connectorID: '00000000-0000-0000-0000-000000000002',
    connections: [undefined, 0, 1, 'http2', 'quic', 'private-unknown'].map(protocol => ({
      protocol, isConnected: true, edgeAddress: '192.0.2.1',
    })).concat([{ isConnected: false, protocol: 1 }]),
  })));
  const value = await createTunnelDiagnostics(url)();
  assert.deepEqual({ ...value, checkedAt: 0 }, { available: true, connections: 6, ipv4: 6, ipv6: 0, quic: 2, http2: 3, failover: false, checkedAt: 0 });
  const legacy = await endpoint(t, (_, res) => res.end(JSON.stringify({ connections: [{ isConnected: true, edgeAddress: '192.0.2.1' }] })));
  assert.equal((await createTunnelDiagnostics(legacy)()).http2, 0);
});

test('failover counts only distinct connectors of the same tunnel, including when QUIC is down', async t => {
  const id = i => '00000000-0000-0000-0000-00000000000' + i;
  const data = (connector, protocol) => ({ tunnelID: id(1), connectorID: id(connector),
    connections: [{ protocol, isConnected: true, edgeAddress: protocol ? '2001:db8::2' : '192.0.2.1' }] });
  const primary = data(2, 1), secondary = data(3, 0);
  let offline = false;
  const a = await endpoint(t, (_, res) => { if (offline) res.statusCode = 503; res.end(JSON.stringify(primary)); });
  const b = await endpoint(t, (_, res) => res.end(JSON.stringify(secondary)));
  const read = () => createTunnelDiagnostics(a, Number(new URL(b).port))();
  assert.deepEqual({ ...await read(), checkedAt: 0 }, { available: true, connections: 2, ipv4: 1, ipv6: 1, quic: 1, http2: 1, failover: true, checkedAt: 0 });
  secondary.connectorID = id(2);
  assert.equal((await read()).connections, 1);
  secondary.connectorID = id(3); secondary.tunnelID = id(4);
  assert.equal((await read()).connections, 1);
  secondary.tunnelID = id(1); offline = true;
  assert.deepEqual({ ...await read(), checkedAt: 0 }, { available: true, connections: 1, ipv4: 1, ipv6: 0, quic: 0, http2: 1, failover: true, checkedAt: 0 });
  for (const port of [80, 65536, 1.2, '1234', 'bad']) assert.throws(() => createTunnelDiagnostics(a, port));
});
