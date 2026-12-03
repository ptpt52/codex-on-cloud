import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import dgram from 'node:dgram';
import { setTimeout as delay } from 'node:timers/promises';
import { isStunMessage, RTCPeerConnection } from 'werift';
import { rtcOffer } from '../panel/rtc-network.mjs';
import { createRTCAnswerTrickle, createRTCTrickle, rtcTrickleRequest } from '../panel/rtc-trickle.mjs';
import { fixture } from './fixture.mjs';

const candidate = (host, port = 47000, extra = '') => `candidate:k1 1 udp 123 ${host} ${port} typ host${extra}`;
const offer = sdp => ({ type: 'offer', sdp });
const noCandidates = sdp => sdp.split(/\r?\n/).filter(line => !line.startsWith('a=candidate:')).join('\r\n');
const empty = { end: true, candidates: [] };
const post = (app, path, body, headers) => app.request(path, { method: 'POST', body, headers });

test('a managed TURN allocation can finish after the short STUN window and still appear in the first answer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const done = Promise.withResolvers();
  const relay = 'candidate:r 1 udp 123 127.0.0.1 49160 typ relay';
  let notify, applied = false;
  const transport = { gatheringState: 'gathering', getLocalCandidates: () => [{ candidate: relay }],
    onIceCandidate: { subscribe(callback) { notify = callback; return { unSubscribe() {} }; } } };
  const peer = { iceTransports: [transport], gatherCandidates: () => done.promise, createAnswer() {},
    setLocalDescription() { applied = true; }, localDescription: { type: 'answer', sdp: 'a=' + relay } };
  const window = createRTCAnswerTrickle({ peer, authorized: () => true, waitForRelay: true });
  t.after(() => window.close());
  const pending = window.answer();
  notify({ type: 'host' });
  t.mock.timers.tick(6500); await new Promise(resolve => setImmediate(resolve));
  assert.equal(applied, false);
  notify({ type: 'relay' });
  assert.match((await pending).sdp, / typ relay/);
  done.resolve();
  assert.deepEqual(await window.read(), { candidates: [], end: true });
});

test('answer retries replay a bounded snapshot and keep address hints within the initial generation budget', async t => {
  const done = Promise.withResolvers(), first = candidate('10.0.0.1');
  let locals = [candidate('10.0.0.2', 47001), first];
  const transport = { gatheringState: 'gathering', getLocalCandidates: () => locals.map(candidate => ({ candidate })),
    onIceCandidate: { subscribe(callback) { queueMicrotask(callback); return { unSubscribe() {} }; } } };
  const peer = { iceTransports: [transport], gatherCandidates: () => done.promise, createAnswer() {}, setLocalDescription() {},
    localDescription: { type: 'answer', sdp: 'a=' + first } };
  const window = createRTCAnswerTrickle({ peer, authorized: () => true, hints: ['10.0.1.1', '10.0.1.2', '10.0.1.3', '10.0.1.4'] });
  t.after(() => window.close());
  assert.equal((await window.answer()).answerPending, true);
  const original = window.read(), retry = window.read();
  done.resolve();
  const batch = await original;
  assert.deepEqual(batch, { candidates: [locals[0]], end: true });
  locals = [candidate('10.0.0.3')];
  assert.deepEqual(await retry, batch);
  assert.equal(await window.read(), false);
});

test('only the authenticated viewer can read late node candidates while its peer is live', async t => {
  const stun = dgram.createSocket('udp4');
  stun.bind(0, '127.0.0.1'); await once(stun, 'listening'); t.after(() => stun.close());
  const app = await fixture({ webrtc: true, webrtcStunUrl: 'stun:127.0.0.1:' + stun.address().port });
  t.after(() => app.close());
  await app.login(); await app.claim();
  const { peer } = createPeer(t, false);
  await peer.setLocalDescription(await peer.createOffer());
  const reply = await post(app, '/api/desktop/rtc', { ...offer(peer.localDescription.sdp), answerTrickle: true });
  assert.equal(reply.status, 200);
  const answer = await reply.json(), read = { id: answer.trickleId, read: true }, path = '/api/desktop/rtc/candidates';
  assert.equal(answer.answerPending, true);
  assert.doesNotMatch(answer.sdp, /^a=end-of-candidates/m);
  assert.equal((await post(app, path, read, { 'x-csrf-token': 'other' })).status, 403);
  assert.equal((await post(app, '/api/service/rtc/candidates', read)).status, 409);
  const pending = post(app, path, read);
  const duplicate = post(app, path, read);
  // A proxy can retain the first request while its retry is already in flight.
  // Only two may wait and revocation must release both.
  const third = post(app, path, read);
  assert.equal((await Promise.race([pending, duplicate, third])).status, 409);
  await app.claim('22222222-2222-4222-8222-222222222222');
  for (const response of await Promise.all([pending, duplicate, third])) assert.equal(response.status, 409);
});

function createPeer(t, service) {
  const peer = new RTCPeerConnection({ iceServers: [], iceUseIpv4: true, iceUseIpv6: false, iceUseTcp: false,
    iceInterfaceAddresses: { udp4: '127.0.0.1' } });
  t.after(() => peer.close());
  const channel = peer.createDataChannel(service ? 'codex-service' : 'codex-control', { ordered: true, protocol: service ? 'service-v1' : 'codex-control-v1' });
  for (const transport of peer.iceTransports) transport.connection.stunServer = undefined;
  return { peer, channel };
}

test('the live service starts ICE from a late candidate before the client has the answer', { timeout: 10000 }, async t => {
  const app = await fixture({ webrtc: true, entryBasePath: '/node/test-node/' });
  t.after(() => app.close());
  await app.login(); // Service signaling still works without a desktop claim.
  assert.equal((await (await app.request('/api/me')).json()).rtcTrickle, 1);
  const { peer, channel } = createPeer(t, true);
  await peer.setLocalDescription(await peer.createOffer());
  const sdp = peer.localDescription.sdp;
  const late = sdp.match(/^a=(candidate:[^\r\n]+)/m)?.[1];
  assert.ok(late);
  const result = await post(app, '/api/service/rtc', { ...offer(noCandidates(sdp)), trickle: true });
  assert.equal(result.status, 200);
  const answer = await result.json(), path = '/api/service/rtc/candidates';
  assert.match(answer.trickleId, /^[a-f0-9]{32}$/);
  const body = { id: answer.trickleId, candidates: [candidate('unanswered-name.local'), late], end: true };
  assert.equal((await post(app, path, body, { origin: 'https://untrusted.example' })).status, 403);
  assert.equal((await post(app, path, body, { 'x-csrf-token': 'invalid' })).status, 403);
  assert.equal((await post(app, path, body, { 'x-viewer-id': '2'.repeat(32) })).status, 409);
  assert.equal((await post(app, path, { ...body, candidates: [late + '\r\na=setup:active'] })).status, 400);
  assert.equal((await post(app, path, { ...body, candidates: [late + '\n'] })).status, 400);

  // With no remote SDP at the test client, this datagram can only be an
  // outgoing ICE check from the server after the late candidate was applied.
  const socket = peer.iceTransports[0].connection.protocols[0].transport.socket;
  const packet = once(socket, 'message', { signal: AbortSignal.timeout(3000) });
  assert.deepEqual(await (await post(app, path, body)).json(), { ok: true });
  assert.ok(isStunMessage((await packet)[0]));
  assert.equal((await post(app, path, body)).status, 409);
  const opened = channel.stateChange.watch(state => state === 'open', 5000);
  await peer.setRemoteDescription(answer);
  await opened;
  assert.equal(app.vncConnections, 0);
  assert.deepEqual(app.inputCalls, []);
});

test('a candidate-free offer can learn an authenticated peer-reflexive endpoint after signaling end', { timeout: 10000 }, async t => {
  const app = await fixture({ webrtc: true });
  t.after(() => app.close());
  await app.login();
  const { peer, channel } = createPeer(t, true);
  await peer.setLocalDescription(await peer.createOffer());
  const result = await post(app, '/api/service/rtc', { ...offer(noCandidates(peer.localDescription.sdp)), trickle: true });
  assert.equal(result.status, 200);
  const answer = await result.json();
  assert.equal((await post(app, '/api/service/rtc/candidates', { id: answer.trickleId, ...empty })).status, 200);
  await delay(300);
  const opened = channel.stateChange.watch(state => state === 'open', 5000);
  await peer.setRemoteDescription(answer);
  await opened;
  assert.deepEqual(app.inputCalls, []);
});

test('desktop trickle candidates expire with the owner and never attach to another endpoint', async t => {
  const app = await fixture({ webrtc: true });
  t.after(() => app.close());
  assert.equal((await post(app, '/api/desktop/rtc/candidates', { id: 'a'.repeat(32), ...empty })).status, 401);
  await app.login(); await app.claim();
  const { peer } = createPeer(t, false);
  await peer.setLocalDescription(await peer.createOffer());
  const sdp = noCandidates(peer.localDescription.sdp);
  const first = await post(app, '/api/desktop/rtc', { ...offer(sdp), trickle: true });
  assert.equal(first.status, 200);
  const id = (await first.json()).trickleId;
  assert.equal((await post(app, '/api/terminal/rtc/candidates', { id, ...empty })).status, 409);
  assert.equal((await post(app, '/api/service/rtc/candidates', { id, ...empty })).status, 409);
  await app.claim('22222222-2222-4222-8222-222222222222');
  await app.claim();
  assert.equal((await post(app, '/api/desktop/rtc/candidates', { id, ...empty })).status, 409);
  const legacy = await post(app, '/api/desktop/rtc', offer(peer.localDescription.sdp));
  assert.equal(legacy.status, 200);
  assert.equal((await legacy.json()).trickleId, undefined);
});

test('terminal signaling accepts a late candidate only for its live terminal peer', { timeout: 10000 }, async t => {
  const app = await fixture({ mode: 'terminal', webrtc: true });
  t.after(() => app.close());
  await app.login(); await app.claim();
  const { peer, channel } = createPeer(t, false);
  peer.createDataChannel('codex-terminal', { ordered: true, protocol: 'terminal-v1' });
  await peer.setLocalDescription(await peer.createOffer());
  const sdp = peer.localDescription.sdp;
  const main = (await app.controls.listTerminals()).terminals[0];
  const reply = await post(app, '/api/terminal/rtc', { ...offer(noCandidates(sdp)), trickle: true, terminalId: main.id, terminalToken: main.token });
  assert.equal(reply.status, 200);
  const answer = await reply.json();
  const body = { id: answer.trickleId, candidates: [sdp.match(/^a=(candidate:[^\r\n]+)/m)[1]], end: true };
  assert.equal((await post(app, '/api/service/rtc/candidates', body)).status, 409);
  assert.equal((await post(app, '/api/terminal/rtc/candidates', body)).status, 200);
  const opened = channel.stateChange.watch(state => state === 'open', 5000);
  await peer.setRemoteDescription(answer);
  await opened;
  assert.equal(app.terminalConnections, 0); // Only signaling and ICE were exercised.
  assert.deepEqual(app.inputCalls, []);
});

test('initial SDP keeps a bounded reservation for later candidates and legacy SDP completes normally', () => {
  const sdp = ['m=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'a=fingerprint:sha-256 ' + Array(32).fill('AB').join(':'),
    ...Array.from({ length: 12 }, (_, i) => 'a=' + candidate(`127.0.0.${i + 1}`)),
    'a=end-of-candidates:', 'a=end-of-candidates'].join('\r\n');
  const first = rtcOffer({ ...offer(sdp), trickle: true }).sdp;
  assert.equal(first.match(/^a=candidate:/gm).length, 4);
  assert.doesNotMatch(first, /^a=end-of-candidates/m);
  const legacy = rtcOffer(offer(sdp)).sdp;
  assert.equal(legacy.match(/^a=candidate:/gm).length, 8);
  assert.match(legacy, /^a=end-of-candidates$/m);
  assert.throws(() => rtcOffer({ ...offer(sdp), trickle: false }), /无效/);
});

test('trickle bounds candidates and batches, keeps host hints scoped, and briefly waits for authenticated checks', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const additions = [], connection = { remoteUsername: 'active' };
  const peer = { iceTransports: [{ connection }], async addIceCandidate(value) { additions.push(value); } };
  const initial = { sdp: 'a=' + candidate('127.0.0.1') };
  const window = createRTCTrickle({ peer, authorized: () => true, offer: initial, hintedOffer: initial, policy: { hints: ['10.0.0.17'] } });
  t.after(() => window.close());
  const add = (candidates, end = false) => window.accept(rtcTrickleRequest({ id: window.id, candidates, end }));
  assert.equal(await add([candidate('127.0.0.1'), candidate('127.0.0.1', 47001, ' ufrag old'), candidate('100.64.0.1'),
    candidate('fe80::1'), candidate('8.8.8.8', 53), candidate('10.0.0.18')]), true);
  assert.equal(additions.length, 2);
  assert.match(additions[0].candidate, /10\.0\.0\.18 47000/);
  assert.match(additions[1].candidate, /10\.0\.0\.17 47000/);
  assert.ok(additions.every(item => item.sdpMLineIndex === 0 && item.usernameFragment === 'active'));
  assert.equal(await add(Array.from({ length: 8 }, (_, i) => candidate('127.0.0.2', 47001 + i))), true);
  assert.equal(additions.filter(item => !item.candidate.startsWith('candidate:hint')).length, 7);
  assert.equal(additions.filter(item => item.candidate.startsWith('candidate:hint')).length, 4);
  assert.equal(await add([candidate('127.0.0.3')]), true);
  assert.equal(await add([candidate('127.0.0.4')]), true);
  assert.equal(await add([], true), false);
  t.mock.timers.tick(1499); assert.equal(additions.at(-1).candidate.startsWith('candidate:'), true);
  t.mock.timers.tick(1); assert.equal(additions.at(-1).candidate, '');
});

test('the trickle reservation expires even without a final POST and cancellation prevents late delivery', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const additions = [];
  const peer = { iceTransports: [{ connection: { remoteUsername: 'active' } }], async addIceCandidate(value) { additions.push(value); } };
  const options = { peer, authorized: () => true, offer: { sdp: '' }, hintedOffer: { sdp: '' }, policy: {} };
  const expired = createRTCTrickle(options), destroyed = createRTCTrickle(options);
  destroyed.close();
  t.mock.timers.tick(8000);
  assert.equal(additions.length, 1);
  assert.equal(additions[0].candidate, '');
  assert.equal(await expired.accept({ ...empty, id: expired.id }), false);
  assert.equal(await destroyed.accept({ ...empty, id: destroyed.id }), false);
});
