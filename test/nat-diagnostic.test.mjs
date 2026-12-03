import { test } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { once } from 'node:events';
import { Message, classes, methods, parseMessage } from 'werift';
import { diagnoseNAT } from '../scripts/diagnose-nat.mjs';

async function server(t, address, onRequest) {
  const socket = dgram.createSocket('udp4');
  socket.bind(0, address); await once(socket, 'listening');
  t.after(() => socket.close());
  socket.on('message', (bytes, from) => {
    const request = parseMessage(bytes);
    assert.equal(request.messageClass, classes.REQUEST);
    onRequest(socket, request, from);
  });
  return 'stun:' + address + ':' + socket.address().port;
}
function reply(socket, request, from, address, port, transaction = request.transactionId) {
  const answer = new Message(methods.BINDING, classes.RESPONSE, transaction)
    .setAttribute('XOR-MAPPED-ADDRESS', [address, port]).addFingerprint();
  socket.send(answer.bytes, from.port, from.address);
}

test('two destinations observe one source socket and the result contains no mapped endpoints', async t => {
  const sources = new Set();
  let alternate = false;
  const a = await server(t, '127.0.0.1', (socket, request, from) => {
    sources.add(from.address + ':' + from.port);
    reply(socket, request, from, '12.0.0.2', 45000);
  });
  const b = await server(t, '127.0.0.2', (socket, request, from) => {
    sources.add(from.address + ':' + from.port);
    reply(socket, request, from, alternate ? '12.0.0.3' : '12.0.0.2', 45000);
  });
  assert.deepEqual(await diagnoseNAT([a, b]), { mapping: 'stable', replies: 2 });
  assert.equal(sources.size, 1);
  alternate = true; sources.clear();
  assert.deepEqual(await diagnoseNAT([a, b], { bind: '127.0.0.3' }), { mapping: 'destination-dependent', replies: 2 });
  assert.equal(sources.size, 1);
  assert.match([...sources][0], /^127\.0\.0\.3:/);
});

test('same destination, missing replies, and unrelated packets cannot classify a NAT', async t => {
  const spoof = dgram.createSocket('udp4');
  spoof.bind(0, '127.0.0.2'); await once(spoof, 'listening');
  t.after(() => spoof.close());
  const a = await server(t, '127.0.0.1', (socket, request, from) => reply(socket, request, from, '12.0.0.2', 45000));
  const b = await server(t, '127.0.0.2', (socket, request, from) => {
    reply(spoof, request, from, '12.0.0.2', 45000);
    reply(socket, request, from, '12.0.0.2', 45000, Buffer.alloc(12));
  });
  assert.deepEqual(await diagnoseNAT([a, b], { timeoutMs: 180 }), { mapping: 'unknown', replies: 1, reason: 'missing-reply' });
  assert.deepEqual(await diagnoseNAT([a, 'stun:127.0.0.1:8080']), { mapping: 'unknown', replies: 0, reason: 'same-destination' });
  await assert.rejects(diagnoseNAT([a, 'turn:127.0.0.1:8080']), /STUN/);
  await assert.rejects(diagnoseNAT([a, b], { bind: '0.0.0.0' }), /bind/);
});
