import { vpnIP } from './rtc-address.js';
function endpoint(value) {
  if (!value) return null;
  const address = value?.address || value?.ip;
  return { address: typeof address === 'string' && address.length <= 253 && /^[a-zA-Z0-9:.%-]+$/.test(address) ? address : null,
    port: Number.isInteger(value.port) && value.port >= 1 && value.port <= 65535 ? value.port : null,
    type: ['host', 'srflx', 'prflx', 'relay'].includes(value.candidateType) ? value.candidateType : 'unknown' };
}
export function selectedRoute(stats) {
  const rows = [...stats.values()];
  const selected = rows.find(row => row.type === 'transport' && row.selectedCandidatePairId)?.selectedCandidatePairId;
  const pair = selected ? stats.get(selected) : rows.find(row => row.type === 'candidate-pair' && row.state === 'succeeded' && row.nominated);
  if (!pair || pair.state !== 'succeeded') return null;
  const local = stats.get(pair.localCandidateId), remote = stats.get(pair.remoteCandidateId);
  const from = endpoint(local), to = endpoint(remote);
  if (!from || !to) return null;
  const protocol = String(remote.protocol || local.protocol || '').toUpperCase();
  return { family: to.address?.includes(':') ? 'IPv6' : /^\d+\.\d+\.\d+\.\d+$/.test(to.address || '') ? 'IPv4' : 'unknown',
    protocol: ['UDP', 'TCP'].includes(protocol) ? protocol : 'unknown', local: from, remote: to,
    rttMs: Number.isFinite(pair.currentRoundTripTime) && pair.currentRoundTripTime >= 0 && pair.currentRoundTripTime <= 600 ? Math.round(pair.currentRoundTripTime * 1000) : null };
}

export function rtcRouteKind(route) {
  const types = [route?.local?.type, route?.remote?.type];
  if (types.includes('relay')) return 'relay';
  return types.every(type => ['host', 'srflx', 'prflx'].includes(type)) ? 'direct' : 'unknown';
}

export function rtcRouteLabel(route) {
  const kind = rtcRouteKind(route);
  if (kind !== 'direct') return { relay: 'WebRTC 加密中继（TURN）', unknown: 'WebRTC 加密通道（路径待确认）' }[kind];
  const label = rtcDirectLabel(rtcDirectKind(route));
  return `WebRTC 加密直连${label ? `（${label}）` : ''}`;
}

export function rtcDirectKind(route) {
  if (rtcRouteKind(route) !== 'direct') return 'unknown';
  const values = [route.local, route.remote];
  const family = route.family || (values.some(value => value.address?.includes(':')) ? 'IPv6' : values.some(value => /^\d+\.\d+\.\d+\.\d+$/.test(value.address || '')) ? 'IPv4' : 'unknown');
  if (values.some(value => vpnIP(value.address))) return 'vpn';
  if (family === 'IPv6') return 'ipv6';
  if (family !== 'IPv4') return 'unknown';
  const private4 = value => /^(?:10\.|127\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(value.address || '');
  if (values.every(private4)) return 'lan';
  if (values.some(value => ['srflx', 'prflx'].includes(value.type) && value.address && !private4(value))) return 'nat';
  return values.every(value => /^\d+\.\d+\.\d+\.\d+$/.test(value.address || '')) ? 'public-ipv4' : 'unknown';
}

export function rtcDirectLabel(kind) { return { vpn: 'VPN', lan: '局域网', ipv6: 'IPv6', nat: 'NAT 打洞', 'public-ipv4': '公网 IPv4' }[kind] || ''; }

const TRICKLE_CANDIDATES = 8, TRICKLE_UPDATES = 4;
const kindBudget = new Map([['host', 4], ['srflx', 2], ['relay', 2]]);
const candidateLines = sdp => sdp.split(/\r?\n/).filter(line => line.startsWith('a=candidate:'));
function trickleGroup(line) {
  const [, component, transport, , host, , typ, kind] = line.split(/ +/);
  if (line.length <= 514 && component === '1' && transport?.toLowerCase() === 'udp' && typ === 'typ' && kindBudget.has(kind)) {
    return kind + (host.includes(':') ? '6' : '4');
  }
}

// Take one of each address family and candidate kind before taking extras.
// Limit host addresses so later server-reflexive and relay candidates have room.
function trickleSelection(sdp, sent, limit, complete = false) {
  const groups = new Map();
  for (const line of new Set(candidateLines(sdp))) {
    if (sent.has(line)) continue;
    const group = trickleGroup(line);
    if (!group) continue;
    if (!groups.has(group)) groups.set(group, []);
    const rows = groups.get(group);
    if (rows.length < limit) rows.push(line);
  }
  const picked = [];
  const counts = new Map();
  for (const line of sent) {
    const group = trickleGroup(line);
    if (group) counts.set(group, (counts.get(group) || 0) + 1);
  }
  for (let round = 0; round < limit && picked.length < limit; round++) for (const [group, rows] of groups) {
    const line = rows[round];
    if (!line || picked.length >= limit) continue;
    const kind = group.slice(0, -1), other = kind + (group.endsWith('4') ? '6' : '4');
    const count = counts.get(group) || 0, otherCount = counts.get(other) || 0, maximum = kindBudget.get(kind);
    if (count + otherCount >= maximum || count === maximum - 1 && !otherCount && (!complete || groups.has(other))) continue;
    picked.push(line);
    counts.set(group, count + 1);
  }
  return picked;
}

export function trickleOfferSDP(sdp) {
  const first = new Set(trickleSelection(sdp, new Set(), 4));
  return sdp.split(/\r?\n/).filter(line => line !== 'a=end-of-candidates' &&
    (!line.startsWith('a=candidate:') || first.delete(line))).join('\r\n');
}

function nextCandidate(peer, signal) {
  return new Promise(resolve => {
    const events = ['icecandidate', 'icegatheringstatechange'];
    const changed = () => {
      for (const name of events) peer.removeEventListener(name, changed);
      signal.removeEventListener('abort', changed);
      resolve();
    };
    for (const name of events) peer.addEventListener(name, changed, { once: true });
    signal.addEventListener('abort', changed, { once: true });
    if (signal.aborted) changed();
  });
}

export async function waitForFirstCandidate(peer, signal) {
  const wait = AbortSignal.any([signal, AbortSignal.timeout(80)]);
  while (!wait.aborted && peer.iceGatheringState !== 'complete' &&
      !trickleSelection(peer.localDescription?.sdp || '', new Set(), 1).length) await nextCandidate(peer, wait);
}

export async function sendTrickleCandidates(peer, initialSDP, send, signal) {
  const sent = new Set(candidateLines(initialSDP));
  const gatherDeadline = AbortSignal.timeout(3000);
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
  const waitSignal = AbortSignal.any([requestSignal, gatherDeadline]);
  for (let updates = 0; updates < TRICKLE_UPDATES && !requestSignal.aborted;) {
    const complete = gatherDeadline.aborted || peer.iceGatheringState === 'complete';
    const candidates = trickleSelection(peer.localDescription?.sdp || '', sent, TRICKLE_CANDIDATES - sent.size, complete);
    const end = complete || candidates.length + sent.size >= TRICKLE_CANDIDATES;
    if (!end && (!candidates.length || updates === TRICKLE_UPDATES - 1)) {
      await nextCandidate(peer, waitSignal);
      continue;
    }
    for (const line of candidates) sent.add(line);
    updates++;
    if (!await send(candidates.map(line => line.slice(2)), end, requestSignal) || end) return;
  }
}

export function gatherCandidates(peer, signal) {
  if (signal.aborted) return Promise.reject(new Error('直连协商已取消'));
  if (peer.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve, reject) => {
    let finished = false, fastExpired = false;
    const urls = (peer.getConfiguration?.().iceServers || []).flatMap(server => Array.isArray(server.urls) ? server.urls : [server.urls]);
    const wantsRelay = urls.some(url => /^turns?:/.test(url));
    const wantsReflexive = urls.some(url => /^stun:/.test(url));
    const usable = () => {
      const sdp = peer.localDescription?.sdp || '';
      const types = wantsRelay ? 'relay' : wantsReflexive ? '(?:srflx|prflx|relay)' : '(?:host|srflx|prflx|relay)';
      return new RegExp('^a=candidate:.*\\styp ' + types + '(?:\\s|$)', 'm').test(sdp);
    };
    const finish = error => {
      if (finished) return;
      finished = true; clearTimeout(fastTimer); clearTimeout(maxTimer);
      peer.removeEventListener('icegatheringstatechange', changed);
      peer.removeEventListener('icecandidate', changed);
      signal.removeEventListener('abort', aborted);
      if (error) reject(error); else resolve();
    };
    const changed = () => { if (peer.iceGatheringState === 'complete' || fastExpired && usable()) finish(); };
    const aborted = () => finish(new Error('直连协商已取消'));
    // Keep completed/local-only gathering fast, but allow slow STUN/TURN a
    // bounded second chance before taking the snapshot used by non-trickle SDP.
    const fastTimer = setTimeout(() => { fastExpired = true; changed(); }, 1500);
    const maxTimer = setTimeout(() => finish(), 3000);
    peer.addEventListener('icegatheringstatechange', changed);
    peer.addEventListener('icecandidate', changed);
    signal.addEventListener('abort', aborted, { once: true });
    changed();
  });
}
