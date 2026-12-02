import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { sendTrickleCandidates, trickleOfferSDP } from '../panel/public/rtc-stats.js';

const candidate = (id, host, kind = 'host', transport = 'udp') => `a=candidate:${id} 1 ${transport} 2122260223 ${host} 41000 typ ${kind}`;
const first = candidate(1, '192.168.1.2');
const ipv6 = candidate(5, '2408::2');
const discovery = candidate(6, '198.51.100.1', 'srflx');
const relay = candidate(7, '198.51.100.2', 'relay');
const toSDP = (...lines) => ['v=0', ...lines, ''].join('\r\n');

class GatheringPeer extends EventTarget {
  iceGatheringState = 'gathering';
  localDescription = { sdp: toSDP(first) };
  add(line) {
    this.localDescription.sdp += line + '\r\n';
    this.dispatchEvent(new Event('icecandidate'));
  }
  finish() {
    this.iceGatheringState = 'complete';
    this.dispatchEvent(new Event('icegatheringstatechange'));
  }
}

test('the initial snapshot reserves discovery and both address families without signaling end early', () => {
  const sdp = trickleOfferSDP(toSDP(first, candidate(2, '192.168.2.2'), candidate(3, '192.168.3.2'),
    ipv6, discovery, relay, first, candidate(8, '192.168.1.2', 'host', 'tcp'), 'a=end-of-candidates'));
  assert.deepEqual(sdp.split('\r\n'), ['v=0', first, ipv6, discovery, relay, '']);
});

test('late candidates are delivered once, in serial batches, with the fourth request reserved for end', async () => {
  const peer = new GatheringPeer(), calls = [];
  const sending = sendTrickleCandidates(peer, peer.localDescription.sdp, async (lines, end) => { calls.push({ lines, end }); return true; }, new AbortController().signal);
  const host = candidate(2, 'device.local');
  for (const line of [host, ipv6, discovery]) {
    peer.add(line);
    await new Promise(resolve => setImmediate(resolve));
  }
  peer.add(discovery);
  peer.add(relay);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 3);
  peer.finish();
  await sending;
  assert.deepEqual(calls, [host, ipv6, discovery, relay].map((line, index) => ({ lines: [line.slice(2)], end: index === 3 })));
  assert.equal(getEventListeners(peer, 'icecandidate').length, 0);
  assert.equal(getEventListeners(peer, 'icegatheringstatechange').length, 0);
});

test('candidate batches reserve normal discovery slots and stop if the peer closes or the server rejects an update', async () => {
  const peer = new GatheringPeer(), controller = new AbortController(), calls = [];
  const sending = sendTrickleCandidates(peer, peer.localDescription.sdp, async lines => { calls.push(lines); return false; }, controller.signal);
  for (let n = 2; n <= 10; n++) peer.add(candidate(n, `172.16.2.${n}`));
  peer.add(discovery);
  peer.add(relay);
  peer.finish();
  await sending;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].filter(line => / typ host$/.test(line)).length, 3);
  assert.ok(calls[0].includes(discovery.slice(2)) && calls[0].includes(relay.slice(2)));
  const wait = sendTrickleCandidates(new GatheringPeer(), toSDP(first), () => assert.fail('aborted peer sent an update'), controller.signal);
  controller.abort();
  await wait;
});

test('early IPv4 host candidates leave room for a late IPv6 host and vice versa', async () => {
  for (const [early, late] of [['10.1.2.', ipv6], ['2408::', first]]) {
    const peer = new GatheringPeer();
    const hosts = Array.from({ length: 6 }, (_, index) => candidate(10 + index, early + (index + 1)));
    peer.localDescription.sdp = toSDP(...hosts);
    const sdp = trickleOfferSDP(peer.localDescription.sdp), sent = [];
    assert.equal(sdp.match(/^a=candidate:/gm)?.length, 3);
    const sending = sendTrickleCandidates(peer, sdp, async lines => { sent.push(...lines); return true; }, new AbortController().signal);
    peer.add(late);
    peer.finish();
    await sending;
    assert.deepEqual(sent, [late.slice(2)]);
  }
});

test('early IPv4 reflexive and TURN candidates cannot consume the late IPv6 budget', async () => {
  const peer = new GatheringPeer(), calls = [];
  peer.localDescription.sdp = toSDP(...['host', 'srflx', 'relay'].flatMap((kind, group) =>
    Array.from({ length: 6 }, (_, index) => candidate(group * 10 + index, `192.168.${group + 1}.${index + 1}`, kind))));
  const initial = trickleOfferSDP(peer.localDescription.sdp);
  const sending = sendTrickleCandidates(peer, initial, async (lines, end) => { calls.push({ lines, end }); return true; }, new AbortController().signal);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].end, false);
  peer.add(ipv6);
  peer.finish();
  await sending;
  assert.ok(calls.at(-1).end && calls.at(-1).lines.includes(ipv6.slice(2)));
  assert.equal(initial.match(/^a=candidate:/gm).length + calls.flatMap(call => call.lines).length, 8);
});
