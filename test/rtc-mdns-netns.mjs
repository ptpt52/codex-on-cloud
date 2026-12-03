import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import multicastDNS from 'multicast-dns';
import { createMDNSLookup } from '../panel/rtc-mdns.mjs';

// The Linux NAT harness gives the node two disjoint Ethernet segments.
// The synthetic browser and its .local record exist only on the second LAN.
const primary = '10.77.0.2', secondary = '10.0.2.2', browser = '10.0.2.1';
const name = 'secondary-browser.local';
if (process.argv[2] === 'respond') {
  const responder = multicastDNS({ interface: browser, bind: '0.0.0.0' });
  await once(responder, 'ready');
  responder.on('query', (packet, from) => {
    if (!packet.questions.some(question => question.name === name)) return;
    assert.equal(from.address, secondary);
    responder.respond([{ name, type: 'A', ttl: 60, data: browser }]);
  });
  console.log('ready');
} else {
  const single = createMDNSLookup({ address: primary });
  try {
    assert.equal(await Promise.race([single.lookup(name), delay(1200, 'no answer')]), 'no answer');
  } finally { single.close(); }
  const dual = createMDNSLookup({ address: primary, alternateAddress: secondary });
  try {
    assert.equal(await dual.lookup(name), browser);
    console.log('✓ actual isolated dual LAN: only the secondary interface resolves the masked browser address');
  } finally { dual.close(); }
}
