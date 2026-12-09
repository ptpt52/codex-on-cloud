import { guardIceAgent } from './rtc-guard.mjs';
import { guardSCTP } from './rtc-sctp.mjs';

// werift's receive hooks are private. If the pinned implementation changes,
// stop negotiating the direct path before any of those hooks can be bypassed.
export function attachWeriftGuards(peer, { valid, allowed, stun, alternateAddress, failed }) {
  const sctp = peer.sctpTransport?.sctp, transports = peer.iceTransports;
  if (!sctp?.inboundStreams || !Array.isArray(sctp.sackDuplicates) || !(sctp.sackMisOrdered instanceof Set) ||
      !Number.isFinite(sctp.advertisedRwnd) || !Array.isArray(transports) || !transports.length) throw Error('Unsupported werift transport');
  for (const { connection } of transports) {
    if (!Array.isArray(connection?.protocols) || !Array.isArray(connection.earlyChecks) || !Array.isArray(connection.checkList) ||
        typeof connection.onIceCandidate?.subscribe !== 'function' ||
        alternateAddress && ['getCandidatePromises', 'isGathering', 'ensureProtocol', 'pairLocalProtocol', 'appendLocalCandidate'].some(name => typeof connection[name] !== 'function')) {
      throw Error('Unsupported werift ICE agent');
    }
  }
  guardSCTP(sctp, valid, failed);
  for (const { connection } of transports) guardIceAgent(connection, { valid, allowed, stun, alternateAddress });
}
