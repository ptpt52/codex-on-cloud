import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { rtcCandidate, RTC_REMOTE_CANDIDATES } from './rtc-network.mjs';
import { withHintCandidates } from './rtc-hints.mjs';

export const RTC_TRICKLE_BODY_LIMIT = 8192;
const CANDIDATE_LENGTH_LIMIT = 512, UPDATE_LIMIT = 4, WINDOW_MS = 8000, INCOMING_CHECK_GRACE_MS = 1500;

export function rtcTrickleRequest(body) {
  const validId = typeof body.id === 'string' && body.id.length === 32 && /^[a-f0-9]{32}$/.test(body.id);
  if (validId && Object.keys(body).length === 2 && body.read === true) return body;
  if (Object.keys(body).length !== 3 || !validId ||
      typeof body.end !== 'boolean' || !Array.isArray(body.candidates) || body.candidates.length > RTC_REMOTE_CANDIDATES ||
      !body.end && !body.candidates.length || body.candidates.some(value => typeof value !== 'string' ||
        value.length > CANDIDATE_LENGTH_LIMIT || value.length <= 10 || !value.startsWith('candidate:') || /[^ -~]/.test(value))) {
    throw Object.assign(new Error('增量连接候选参数无效'), { status: 400, outcome: 'rejected' });
  }
  return body;
}

const candidateLines = sdp => sdp.split(/\r?\n/).filter(line => line.startsWith('a=candidate:'));

// The authenticated browser can read a final snapshot independently of its
// upload batches. A lost response may still be pending at the proxy when
// its single retry arrives. Both reads share the same deadline and snapshot.
export function createRTCAnswerTrickle({ peer, id = randomBytes(16).toString('hex'), hints, ipv6, waitForRelay = false, authorized }) {
  const transport = peer.iceTransports[0];
  const done = Promise.withResolvers();
  const expanded = sdp => candidateLines(withHintCandidates({ sdp }, hints, { ipv6 }).sdp);
  let initial, remaining, snapshot, deadline, timer, reads = 0, closed = false;
  return {
    id,
    async answer() {
      // In the pinned werift the public gatherer starts synchronously. Applying
      // the answer while it is gathering starts ICE/DTLS on the first pair.
      const first = Promise.withResolvers();
      const listener = transport.onIceCandidate.subscribe(candidate => {
        if (!waitForRelay || candidate?.type === 'relay') first.resolve();
      });
      // A TCP/TLS TURN allocation can outlive the late-candidate read. Keep
      // the relay in the initial answer when this node supplies TURN.
      const headStart = waitForRelay ? undefined : setTimeout(first.resolve, 80).unref();
      try {
        const gathering = peer.gatherCandidates();
        void gathering.then(done.resolve, done.resolve);
        await Promise.race([first.promise, done.promise]);
      } finally { clearTimeout(headStart); listener.unSubscribe(); }
      if (closed || !authorized()) throw Error('连接已关闭');
      await peer.setLocalDescription(await peer.createAnswer());
      const description = peer.localDescription;
      if (closed || !authorized()) throw Error('连接已关闭');
      if (transport.gatheringState === 'complete') return description;
      initial = new Set(expanded(description.sdp));
      remaining = Math.max(0, RTC_REMOTE_CANDIDATES - candidateLines(description.sdp).length);
      deadline = performance.now() + WINDOW_MS;
      timer = setTimeout(done.resolve, 5500).unref();
      return { ...description, answerPending: true };
    },
    async read() {
      if (!initial || closed || !authorized() || reads >= 2 || performance.now() >= deadline) return false;
      reads++;
      await done.promise;
      if (closed || !authorized() || performance.now() >= deadline) return false;
      if (!snapshot) {
        const late = transport.getLocalCandidates().slice(0, RTC_REMOTE_CANDIDATES).map(({ candidate }) =>
          'a=candidate:' + candidate.replace(/^candidate:/, '')).filter(line => !initial.has(line) && line.length <= CANDIDATE_LENGTH_LIMIT + 2);
        // Carry already advertised hints into expansion so both descriptions
        // share one budget even when the second interface gathered later.
        const all = [...initial, ...Array.from(new Set(late)).slice(0, remaining)];
        const candidates = expanded(all.join('\r\n')).filter(line => !initial.has(line));
        snapshot = { candidates: candidates.map(line => line.slice(2)), end: true };
      }
      return snapshot;
    },
    close() { closed = true; clearTimeout(timer); done.resolve(); },
  };
}

function checkedCandidate(value, policy, ufrag) {
  const fields = value.slice(10).trim().split(/ +/);
  const [foundation, , , priority] = fields;
  if (!/^[a-zA-Z0-9+/]{1,32}$/.test(foundation) || !/^\d+$/.test(priority) ||
      Number(priority) < 1 || Number(priority) > 0x7fffffff || fields.length % 2) return;
  const candidate = 'candidate:' + fields.slice(0, 8).join(' ');
  const parsed = rtcCandidate(candidate, policy);
  if (!parsed) return;
  const extensions = [];
  for (let index = 8; index < fields.length; index += 2) {
    const name = fields[index], data = fields[index + 1];
    if (name === 'ufrag' && data !== ufrag) return;
    if (name === 'raddr' && net.isIP(data) || name === 'rport' && /^\d+$/.test(data) && Number(data) <= 65535) extensions.push(name, data);
  }
  return { key: parsed.key, line: 'a=' + [candidate, ...extensions].join(' ') };
}

// The offer and its authenticated peer own this window. Each candidate is
// attached to the already applied m-line and ufrag of this negotiation.
export function createRTCTrickle({ peer, offer, hintedOffer, policy, authorized, id = randomBytes(16).toString('hex') }) {
  const ice = peer.iceTransports[0].connection, ufrag = ice.remoteUsername;
  const lines = new Set(candidateLines(hintedOffer.sdp));
  const seen = new Set([...lines].map(line => rtcCandidate(line.slice(2), policy)?.key).filter(Boolean));
  const deadline = performance.now() + WINDOW_MS;
  let remaining = RTC_REMOTE_CANDIDATES - candidateLines(offer.sdp).length;
  let updates = 0, open = true;
  const current = () => authorized() && ice.remoteUsername === ufrag;
  const deliver = candidate => peer.addIceCandidate({ candidate, sdpMLineIndex: 0, usernameFragment: ufrag });
  const endICE = () => { if (current()) void deliver('').catch(() => {}); };
  let timer = setTimeout(() => { open = false; endICE(); }, WINDOW_MS).unref();

  return {
    id,
    async accept(body) {
      if (!open || body.id !== id || !current() || performance.now() >= deadline) return false;
      const pending = [];
      for (const value of body.candidates) {
        if (!remaining) break;
        const candidate = checkedCandidate(value, policy, ufrag);
        if (!candidate || seen.has(candidate.key)) continue;
        seen.add(candidate.key);
        lines.add(candidate.line);
        remaining--;
        pending.push(deliver(candidate.line.slice(2)));
      }
      if (pending.length) {
        const expanded = withHintCandidates({ sdp: [...lines].join('\r\n') }, policy.hints, policy);
        for (const line of candidateLines(expanded.sdp)) {
          if (lines.has(line)) continue;
          lines.add(line);
          const candidate = rtcCandidate(line.slice(2), policy);
          if (candidate) seen.add(candidate.key);
          pending.push(deliver(line.slice(2)));
        }
      }
      if (++updates >= UPDATE_LIMIT || body.end) {
        // Stop POST admission immediately. A short bounded grace still allows
        // authenticated incoming checks to teach a peer-reflexive candidate.
        open = false;
        clearTimeout(timer);
        timer = setTimeout(endICE, Math.max(0, Math.min(INCOMING_CHECK_GRACE_MS, deadline - performance.now()))).unref();
      }
      // werift queues addIceCandidate in order and dispatches mDNS resolution
      // asynchronously, so HTTP signaling never waits for name resolution.
      const applied = await Promise.allSettled(pending);
      return current() && applied.every(result => result.status === 'fulfilled');
    },
    close() { open = false; clearTimeout(timer); },
  };
}
