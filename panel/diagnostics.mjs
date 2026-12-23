import { isIP } from 'node:net';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

async function readConnector(endpoint) {
  if (!endpoint) return null;
  try {
    const response = await fetch(endpoint, { redirect: 'error', signal: AbortSignal.timeout(1500) });
    if (!response.ok) { await response.body?.cancel(); return null; }
    const chunks = []; let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 32 * 1024) return null;
      chunks.push(chunk);
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const native = uuid.test(data?.tunnelID) && uuid.test(data?.connectorID);
    // cloudflared omits the empty connection list and zero-valued HTTP2 enum.
    const list = data?.connections ?? (native ? [] : null);
    if (!Array.isArray(list) || list.length > 64) return null;
    const counts = { connections: 0, ipv4: 0, ipv6: 0, quic: 0, http2: 0 };
    for (const item of list) {
      if (typeof item?.isConnected !== 'boolean') return null;
      if (!item.isConnected) continue;
      const family = typeof item.edgeAddress === 'string' ? isIP(item.edgeAddress) : 0;
      if (!family) return null;
      counts.connections++;
      if (family === 4) counts.ipv4++;
      else counts.ipv6++;
      if (item.protocol === 1 || item.protocol === 'quic') counts.quic++;
      else if (item.protocol === 0 || item.protocol === 'http2' || (native && item.protocol === undefined)) counts.http2++;
    }
    return { counts, native, tunnel: data.tunnelID, connector: data.connectorID };
  } catch { return null; }
}

// Read at most two fixed loopback endpoints, sharing one bounded in-flight snapshot.
export function createTunnelDiagnostics(endpoint, backupPort) {
  if (endpoint) {
    const url = new URL(endpoint);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password || url.pathname !== '/diag/tunnel' || url.search || url.hash) throw new Error('Tunnel 诊断只能读取固定的回环接口');
  }
  const failover = backupPort !== undefined;
  if (failover && (!Number.isInteger(backupPort) || backupPort < 1024 || backupPort > 65535)) throw Error('Tunnel 备用诊断端口无效');
  const backup = failover ? `http://127.0.0.1:${backupPort}/diag/tunnel` : null;
  async function snapshot() {
    const [first, second] = await Promise.all([readConnector(endpoint), readConnector(backup)]);
    const checkedAt = Date.now();
    // An unrelated or duplicate listener must not inflate the active connection count.
    const matches = second?.native && (!first || first.native && first.tunnel === second.tunnel && first.connector !== second.connector);
    const counts = first?.counts || (matches && second.counts);
    if (!counts) return { available: false, connections: null, ipv4: null, ipv6: null, failover, checkedAt };
    if (first && matches) for (const key of Object.keys(counts)) counts[key] += second.counts[key];
    return { available: true, ...counts, failover, checkedAt };
  }
  let cache;
  return async function readTunnel() {
    if (cache && Date.now() - cache.at < 3000) return cache.promise;
    cache = { at: Date.now(), promise: snapshot() };
    return cache.promise;
  };
}
