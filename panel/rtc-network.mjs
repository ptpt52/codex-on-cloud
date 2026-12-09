import net from 'node:net';
import { hintIP, hintedAddress } from './public/rtc-address.js';
import { networkInterfaces } from 'node:os';
import { openSync, readSync, closeSync } from 'node:fs';

const global = new net.BlockList();
global.addSubnet('2000::', 3, 'ipv6');
const special = new net.BlockList();
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) special.addSubnet(address, prefix, 'ipv6');
const canonical = address => new URL(`http://[${address}]/`).hostname.slice(1, -1);
const special4 = new net.BlockList();
for (const [address, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) special4.addSubnet(address, prefix);

export function globalIPv4(address) { return net.isIP(address) === 4 && !special4.check(address); }
// Shared carrier addresses are local bind fallbacks, never public peer targets.
const sharedIPv4 = address => net.isIP(address) === 4 && address.split('.')[0] === '100' && Number(address.split('.')[1]) >= 64 && Number(address.split('.')[1]) <= 127;

export function privateIPv4(address) {
  if (net.isIP(address) !== 4) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
export function globalIPv6(address) {
  return typeof address === 'string' && !address.includes('%') && net.isIP(address) === 6 && global.check(address, 'ipv6') && !special.check(address, 'ipv6');
}
export function peerAddress(address, ipv6, hints = []) { return privateIPv4(address) || globalIPv4(address) || (ipv6 && globalIPv6(address)) || hintedAddress(address, hints, ipv6); }
const usableIPv4 = row => !row.internal && !row.address.startsWith('127.') && (privateIPv4(row.address) || globalIPv4(row.address));

// Explicit servers only: an empty list must never enable the library's default.
export function rtcIceConfiguration(stun = '', servers = []) {
  const iceServers = [...servers, ...(stun ? [{ urls: stunURL(stun) }] : [])];
  return { iceServers, iceStunGatherTimeout: 1.5, stun: iceServers.some(server => (Array.isArray(server.urls) ? server.urls : [server.urls]).some(url => /^stun:/.test(url))) };
}

function defaultRoutes() {
  // Linux native deployment. Bound the read even if the routing table is large;
  // other platforms and unavailable procfs retain interface-order selection.
  let file;
  try {
    file = openSync('/proc/net/route', 'r');
    const bytes = Buffer.alloc(65536), count = readSync(file, bytes);
    return bytes.toString('utf8', 0, count).split('\n').slice(1, count === bytes.length ? -1 : undefined);
  } catch { return []; }
  finally { if (file !== undefined) closeSync(file); }
}

export function rtcInterfaces(read = networkInterfaces) {
  try { return read(); } catch { return undefined; }
}

export function rtcAddress(explicit, interfaces = rtcInterfaces() ?? {}, routes = defaultRoutes()) {
  const entries = Object.entries(interfaces), addresses = entries.flatMap(([, rows]) => rows.map(row => row.address));
  if (explicit) {
    if (!(privateIPv4(explicit) || globalIPv4(explicit) || sharedIPv4(explicit)) || !addresses.includes(explicit)) throw new Error('WEBRTC_LAN_ADDRESS 必须是本机已分配的私有、公网或运营商共享 IPv4 地址');
    return explicit;
  }
  const usable = rows => rows.find(usableIPv4)?.address;
  const defaults = routes.map(line => line.trim().split(/\s+/)).filter(row => row.length >= 8 && row[1] === '00000000' && row[7] === '00000000' &&
    /^[0-9a-f]+$/i.test(row[3]) && (parseInt(row[3], 16) & 1) && !(parseInt(row[3], 16) & 0x200) && /^\d+$/.test(row[6]));
  defaults.sort((a, b) => Number(a[6]) - Number(b[6]));
  for (const [name] of defaults) { const address = interfaces[name] && usable(interfaces[name]); if (address) return address; }
  return entries.map(([, rows]) => usable(rows)).find(Boolean) || entries.flatMap(([, rows]) => rows).find(row => !row.internal && sharedIPv4(row.address))?.address || '127.0.0.1';
}

export function rtcIPv6Address(explicit, ipv4, interfaces = rtcInterfaces() ?? {}) {
  const entries = Object.entries(interfaces);
  const preferred = entries.find(([, rows]) => rows.some(row => row.address === ipv4));
  const ordered = preferred ? [preferred, ...entries.filter(entry => entry !== preferred)] : entries;
  const addresses = ordered.flatMap(([, rows]) => rows.filter(row => !row.internal && globalIPv6(row.address)).map(row => canonical(row.address)));
  if (explicit) {
    if (!hintIP(explicit)?.includes(':') || !entries.some(([, rows]) => rows.some(row => row.address.includes(':') && canonical(row.address.split('%')[0]) === canonical(explicit)))) throw new Error('WEBRTC_IPV6_ADDRESS 必须是本机已分配的公网或 VPN IPv6 地址');
    return canonical(explicit);
  }
  return addresses[0];
}

function alternateIPv4(primary, offer, interfaces, routes) {
  const alternatives = Object.fromEntries(Object.entries(interfaces)
    .filter(([, rows]) => !rows.some(row => row.address === primary))
    .map(([name, rows]) => [name, rows.filter(usableIPv4)])
    .filter(([, rows]) => rows.length));
  if (!Object.keys(alternatives).length) return undefined;

  // Only the filtered ICE offer is used here. Matching an on-link subnet can
  // prefer a second LAN without a default route over an unrelated interface.
  const peers = (offer?.sdp || '').split(/\r?\n/).flatMap(line => {
    if (!line.startsWith('a=candidate:')) return [];
    const [, , , , host, , , kind] = line.split(/ +/);
    return kind === 'host' && net.isIPv4(host) ? [host] : [];
  });
  let matching, prefix = 0;
  for (const rows of Object.values(alternatives)) for (const { address, cidr } of rows) {
    const bits = Number(cidr?.split('/')[1]);
    if (!(bits > prefix && bits <= 32 && Number.isInteger(bits))) continue;
    const subnet = new net.BlockList();
    subnet.addSubnet(address, bits);
    if (peers.some(host => subnet.check(host))) { matching = address; prefix = bits; }
  }
  return matching || rtcAddress(undefined, alternatives, routes);
}

// Keep the primary default-route bind for discovery and add at most one
// second IPv4 host endpoint. Assigned hints and explicit binds pin the family.
export function rtcBindAddresses(config, hints = [], { offer, interfaces = rtcInterfaces() ?? {}, routes } = {}) {
  const requested = (Array.isArray(hints) ? hints : [hints]).slice(0, 4).map(hintIP).filter(Boolean);
  const local = new Set(Object.values(interfaces).flatMap(rows => rows.map(row => hintIP(row.address)).filter(Boolean)));
  const requestedIPv4 = requested.find(ip => !ip.includes(':') && local.has(ip));
  const auto = config.webrtcAddressAuto && !requestedIPv4;
  const interfaceRoutes = auto ? routes ?? defaultRoutes() : undefined;
  const address = requestedIPv4 || (auto ? rtcAddress(undefined, interfaces, interfaceRoutes) : config.webrtcAddress) || '127.0.0.1';
  const ipv6Address = config.webrtcIPv6 ? requested.find(ip => ip.includes(':') && local.has(ip)) ||
    (config.webrtcIPv6AddressAuto ? rtcIPv6Address(undefined, address, interfaces) : config.webrtcIPv6Address) : undefined;
  const alternateAddress = auto && alternateIPv4(address, offer, interfaces, interfaceRoutes);
  return { address, ipv6Address, ...(alternateAddress ? { alternateAddress } : {}) };
}

export function stunURL(value = 'stun:stun.cloudflare.com:3478') {
  if (value === '') return '';
  if (typeof value !== 'string' || value.length > 256) throw new Error('WEBRTC_STUN_URL 无效');
  const match = /^stun:(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?)(?::([0-9]{1,5}))?$/.exec(value);
  if (!match || Number(match[2] || 3478) < 1 || Number(match[2] || 3478) > 65535 || (match[1].startsWith('[') && net.isIP(match[1].slice(1, -1)) !== 6)) throw new Error('WEBRTC_STUN_URL 仅允许一个 UDP STUN 地址，不允许 TURN、凭据或查询参数');
  return value;
}

// Relay trust is issued by the configured center, never inferred from SDP.
export function relayPolicy(value) {
  if (value === undefined || value === null) return { addresses: [], minPort: 49160, maxPort: 49223 };
  if (!Array.isArray(value.addresses) || value.addresses.length > 4 || !value.addresses.every(host => net.isIP(host) === 4) || !Number.isInteger(value.minPort) || !Number.isInteger(value.maxPort) || value.minPort < 1024 || value.maxPort > 65535 || value.minPort > value.maxPort || value.maxPort - value.minPort >= 1024) throw Error('TURN 中继范围无效');
  return { addresses: [...new Set(value.addresses)], minPort: value.minPort, maxPort: value.maxPort };
}
export function relayAddress(host, port, policy) {
  return !!policy?.addresses?.includes(host) && Number.isInteger(Number(port)) && Number(port) >= policy.minPort && Number(port) <= policy.maxPort;
}

export const RTC_REMOTE_CANDIDATES = 8;
const RTC_INITIAL_TRICKLE_CANDIDATES = 4;

export function rtcCandidate(candidate, { ipv6 = false, relay, hints = [] } = {}) {
  if (!candidate.startsWith('candidate:')) return;
  const [, component, transport, , host, port, typ, kind] = candidate.slice(10).split(/ +/);
  const public6 = ipv6 && (globalIPv6(host) || hintedAddress(host, hints, true) && host.includes(':'));
  const mdns = /^[a-zA-Z0-9-]{1,63}\.local$/.test(host || '');
  if (component !== '1' || transport?.toLowerCase() !== 'udp' || !/^\d+$/.test(port) || Number(port) < 1024 || Number(port) > 65535 || typ !== 'typ' ||
      !(kind === 'host' && (peerAddress(host, ipv6, hints) || mdns || public6) ||
        kind === 'srflx' && (peerAddress(host, ipv6, hints) || public6) || kind === 'relay' && relayAddress(host, port, relay))) return;
  const group = kind === 'relay' ? 3 : public6 ? 2 : kind === 'srflx' ? 1 : 0;
  return { group, key: `${public6 ? canonical(host) : mdns ? host.toLowerCase() : host}:${Number(port)}:${kind}` };
}

// At most eight candidates, reserving room for both address families.
export function rtcOffer(body, policy = {}) {
  if (body.type !== 'offer' || typeof body.sdp !== 'string' || Buffer.byteLength(body.sdp) > 32768 || /\0/.test(body.sdp) ||
      body.trickle !== undefined && body.trickle !== true || body.answerTrickle !== undefined && body.answerTrickle !== true) throw new Error('连接协商内容无效');
  const trickle = body.trickle === true, limit = trickle ? RTC_INITIAL_TRICKLE_CANDIDATES : RTC_REMOTE_CANDIDATES;
  const lines = body.sdp.split(/\r?\n/);
  const media = lines.filter(line => line.startsWith('m='));
  if (media.length !== 1 || !/^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel$/.test(media[0]) ||
      !lines.some(line => /^a=fingerprint:sha-256 (?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2}$/.test(line))) throw new Error('仅支持加密桌面数据通道');
  const groups = [[], [], [], []], seen = new Set();
  for (const line of lines) {
    if (!line.startsWith('a=candidate:')) continue;
    const candidate = rtcCandidate(line.slice(2), policy);
    if (!candidate || groups[candidate.group].length >= limit || seen.has(candidate.key)) continue;
    seen.add(candidate.key); groups[candidate.group].push(line);
  }
  // Reserve discovery and relay slots even on hosts with many local interfaces.
  const selected = new Set();
  for (let round = 0; round < limit && selected.size < limit; round++) for (const group of groups) {
    if (selected.size < limit && group[round]) selected.add(group[round]);
  }
  const filtered = lines.filter(line => !line.startsWith('a=remote-candidates:') &&
    !(trickle && /^a=end-of-candidates(?::|$)/.test(line)) && (!line.startsWith('a=candidate:') || selected.delete(line)));
  if (!trickle && !filtered.includes('a=end-of-candidates')) filtered.push('a=end-of-candidates');
  return { type: 'offer', sdp: filtered.join('\r\n') };
}
