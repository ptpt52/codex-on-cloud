import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { rtcCandidate } from '../panel/rtc-network.mjs';
import { hintIP } from '../panel/public/rtc-address.js';
import { FLOW_LIMIT, FLOW_RESERVED, FLOW_SMALL_RECORD, FLOW_WAITERS, createFlowBudget } from '../panel/flow-budget.mjs';
import { encodeForwardMuxFrame } from '../panel/forward-mux.mjs';

const vectors = JSON.parse(await readFile(new URL('../client/forward/testdata/protocol-vectors.json', import.meta.url)));
test('the relay uses the shared binary mux header examples', () => {
  for (const { op, id, payload, wire } of vectors.mux) {
    assert.equal(encodeForwardMuxFrame(op, id, Buffer.from(payload)).toString('hex'), wire);
  }
});

test('browser hints and the relay use the shared candidate admission examples', () => {
  for (const { ip, hint, remote, explicit } of vectors.addresses) {
    assert.equal(!!hintIP(ip), hint, ip);
    const candidate = `candidate:1 1 udp 1 ${ip} 45000 typ host`;
    assert.equal(!!rtcCandidate(candidate, { ipv6: true }), remote, ip);
    assert.equal(!!rtcCandidate(candidate, { ipv6: true, hints: [ip] }), remote || !!explicit, ip);
  }
});

test('forwarding preserves the shared bulk and small-record budget', () => {
  assert.deepEqual({ limit: FLOW_LIMIT, reserve: FLOW_RESERVED, smallRecord: FLOW_SMALL_RECORD, waiters: FLOW_WAITERS }, vectors.flow);
  const budget = createFlowBudget();
  assert(budget.acquire('bulk', FLOW_LIMIT - FLOW_RESERVED));
  assert(!budget.acquire('bulk', FLOW_SMALL_RECORD + 1));
  for (let i = 0; i < FLOW_RESERVED / FLOW_SMALL_RECORD; i++) assert(budget.acquire('small', FLOW_SMALL_RECORD));
  assert(!budget.acquire('small', 1));
  budget.close();
});
