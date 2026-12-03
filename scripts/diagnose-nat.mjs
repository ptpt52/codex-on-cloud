import dgram from 'node:dgram';
import { Resolver } from 'node:dns/promises';
import { once } from 'node:events';
import { isIPv4 } from 'node:net';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Message, classes, methods, parseMessage } from 'werift';
import { stunURL } from '../panel/rtc-network.mjs';

function destination(value) {
  if (!value || !stunURL(value) || value.includes('[')) throw Error('请分别指定两个 IPv4 UDP STUN 目的地址');
  const [host, port = '3478'] = value.slice(5).split(':');
  return { host, port: Number(port) };
}

// Use the same local IP as well as the same source port on a multihomed host.
// UDP connect selects the local route without sending an application datagram.
async function sourceAddress(address, port) {
  const route = dgram.createSocket('udp4');
  try {
    const connected = once(route, 'connect');
    route.connect(port, address);
    await connected;
    return route.address().address;
  } finally { route.close(); }
}

function observe(socket, address, port, timeoutMs) {
  const request = new Message(methods.BINDING, classes.REQUEST).addFingerprint();
  return new Promise(resolve => {
    const send = () => socket.send(request.bytes, port, address, error => { if (error) finish(); });
    function message(bytes, from) {
      if (from.address !== address || from.port !== port || bytes.length < 20 || bytes.length > 2048 ||
          !bytes.subarray(8, 20).equals(request.transactionId)) return;
      const response = parseMessage(bytes);
      if (response?.messageClass !== classes.RESPONSE || response.messageMethod !== methods.BINDING) return;
      const mapped = response.getAttributeValue('XOR-MAPPED-ADDRESS');
      if (mapped && isIPv4(mapped[0]) && Number.isInteger(mapped[1]) && mapped[1] > 0 && mapped[1] <= 65535) finish(mapped);
    }
    const failed = () => finish();
    function finish(mapped) {
      clearTimeout(retry); clearTimeout(deadline);
      socket.off('message', message); socket.off('error', failed);
      resolve(mapped);
    }
    const retry = setTimeout(send, Math.min(500, timeoutMs / 2));
    const deadline = setTimeout(failed, timeoutMs);
    socket.on('message', message); socket.on('error', failed);
    send();
  });
}

export async function diagnoseNAT(urls, { bind, timeoutMs = 3000 } = {}) {
  if (urls?.length !== 2 || (bind !== undefined && (!isIPv4(bind) || bind === '0.0.0.0'))) {
    throw Error('需要两个 --stun 地址。可选的 --bind 必须是本机指定网卡的 IPv4 地址');
  }
  const targets = urls.map(destination);
  const dns = new Resolver({ timeout: 800, tries: 1 });
  const cancel = setTimeout(() => dns.cancel(), 2000);
  let hosts;
  try {
    hosts = await Promise.all(targets.map(async ({ host }) => isIPv4(host) ? [host] : (await dns.resolve4(host)).slice(0, 8)));
  } catch {
    return { mapping: 'unknown', replies: 0, reason: 'dns' };
  } finally { clearTimeout(cancel); dns.cancel(); }
  const first = hosts[0].find(ip => hosts[1].some(other => other !== ip));
  if (!first) return { mapping: 'unknown', replies: 0, reason: 'same-destination' };
  const second = hosts[1].find(ip => ip !== first);
  const local = bind ?? await sourceAddress(first, targets[0].port);
  const socket = dgram.createSocket('udp4');
  try {
    const listening = once(socket, 'listening');
    socket.bind(0, local);
    await listening;
    const [a, b] = await Promise.all([observe(socket, first, targets[0].port, timeoutMs), observe(socket, second, targets[1].port, timeoutMs)]);
    if (!a || !b) return { mapping: 'unknown', replies: Number(!!a) + Number(!!b), reason: 'missing-reply' };
    return { mapping: a[0] === b[0] && a[1] === b[1] ? 'stable' : 'destination-dependent', replies: 2 };
  } finally { socket.close(); }
}

const usage = 'npm run diagnose:nat -- --stun stun:HOST_A:3478 --stun stun:HOST_B:3478 [--bind LOCAL_IPV4] [--json]';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: { stun: { type: 'string', multiple: true }, bind: { type: 'string' },
      json: { type: 'boolean' }, help: { type: 'boolean' } } });
    if (values.help) console.log(usage);
    else {
      const result = await diagnoseNAT(values.stun, { bind: values.bind });
      const labels = { stable: '两个目的地址观察到相同的映射', 'destination-dependent': '映射随目的地址变化',
        dns: '目的地址解析失败', 'same-destination': '需要两个解析到不同 IPv4 的目的地址', 'missing-reply': '有效的 STUN 回复不足' };
      console.log(values.json ? JSON.stringify(result) : labels[result.reason || result.mapping] + '（有效回复 ' + result.replies + '/2）');
      if (result.mapping === 'unknown') process.exitCode = 2;
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
