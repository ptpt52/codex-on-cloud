import multicastDNS from 'multicast-dns';
import { privateIPv4, globalIPv6 } from './rtc-network.mjs';

// Retain the ICE agent's original lookup window: on routed LANs mDNS may be
// unavailable while authenticated browser-initiated checks can still succeed.
export const MDNS_TIMEOUT = 10000;

// werift 0.26 only inspects answers[0] and leaves lookups pending after close.
// A multicast sender has one outbound interface. Keep one lazy socket per
// selected IPv4 interface and share the eight-name budget across both.
export function createMDNSLookup({ address, alternateAddress, ipv6 = false, create = multicastDNS }) {
  const names = new Map();
  const sockets = new Set();
  let ended = false;
  const normalize = name => typeof name === 'string' ? name.toLowerCase().replace(/\.$/, '') : '';
  function finish(entry, error, value) {
    if (!entry.pending) return;
    entry.pending = false; clearTimeout(entry.timer); clearTimeout(entry.retry);
    if (error) entry.reject(error); else entry.resolve(value);
  }
  function response(packet) {
    if (ended) return;
    const records = [...(packet.answers || []).slice(0, 64), ...(packet.additionals || []).slice(0, 64)].slice(0, 64);
    for (const [name, entry] of names) {
      if (!entry.pending) continue;
      const matching = records.filter(record => normalize(record.name) === name && record.ttl > 0);
      const answer = matching.find(record => record.type === 'A' && privateIPv4(record.data)) ||
        (ipv6 && matching.find(record => record.type === 'AAAA' && globalIPv6(record.data)));
      if (answer) finish(entry, null, answer.data);
    }
  }
  function release(socket) {
    socket.removeListener('response', response);
    try { socket.destroy(); } catch { /* Binding may already have failed. */ }
  }
  function openSockets() {
    for (const iface of new Set([address, alternateAddress].filter(Boolean))) {
      try {
        const socket = create({ interface: iface, bind: '0.0.0.0' });
        sockets.add(socket);
        socket.on('response', response);
        socket.on('error', () => {
          if (!sockets.delete(socket)) return;
          release(socket);
          if (!sockets.size) handle.close();
        });
      } catch { /* The other selected interface can still resolve the name. */ }
    }
  }
  const handle = {
    lookup(host) {
      const name = normalize(host);
      if (ended || !/^[a-z0-9-]{1,63}\.local$/.test(name)) return Promise.reject(new Error('Invalid mDNS lookup'));
      if (names.has(name)) return names.get(name).promise;
      if (names.size >= 8) return Promise.reject(new Error('Too many mDNS names'));
      const entry = { pending: true };
      entry.promise = new Promise((resolve, reject) => { entry.resolve = resolve; entry.reject = reject; });
      names.set(name, entry);
      if (!sockets.size) openSockets();
      if (!sockets.size) finish(entry, new Error('mDNS unavailable'));
      else {
        const query = () => {
          if (ended || !entry.pending) return;
          const questions = [{ name, type: 'A' }, ...(ipv6 ? [{ name, type: 'AAAA' }] : [])];
          let remaining = sockets.size;
          const sent = error => { if (error && --remaining === 0) finish(entry, new Error('mDNS query failed')); };
          for (const socket of sockets) {
            try { socket.query(questions, sent); } catch (error) { sent(error); }
          }
        };
        entry.timer = setTimeout(() => finish(entry, new Error('No mDNS response')), MDNS_TIMEOUT).unref();
        entry.retry = setTimeout(query, 1000).unref();
        query();
      }
      return entry.promise;
    },
    close() {
      if (ended) return;
      ended = true;
      for (const entry of names.values()) finish(entry, new Error('mDNS closed'));
      names.clear();
      for (const socket of sockets) release(socket);
      sockets.clear();
    },
  };
  return handle;
}
