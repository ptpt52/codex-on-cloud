import http from 'node:http';
import https from 'node:https';
import { constants, closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { isLoopbackHostname } from '../selfhost/client-address.mjs';

export const CA_LIMIT = 256 * 1024;
const CENTER_RESPONSE_LIMIT = 16 * 1024;
export function readCenterCA(file, { privateFile = false } = {}) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > CA_LIMIT || stat.mode & (privateFile ? 0o077 : 0o022)) throw Error('CA 文件权限或大小无效');
    const bytes = Buffer.alloc(CA_LIMIT + 1), count = readSync(fd, bytes, 0, bytes.length, 0);
    if (count !== stat.size || count > CA_LIMIT) throw Error('CA 文件超过限制或正在修改');
    const text = bytes.subarray(0, count).toString('utf8');
    const certificates = text.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
    if (!certificates?.length) throw Error('CA 文件必须是 PEM 证书');
    for (const certificate of certificates) new X509Certificate(certificate);
    return text;
  } finally { closeSync(fd); }
}

// A per-center request, with normal chain, expiry and URL hostname verification.
// Never installs a global agent or trusts redirects with node credentials.
export function centerRequest(target, { ca, timeout = 10000, ...options } = {}) {
  const url = new URL(target);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || (url.protocol === 'http:' && !isLoopbackHostname(url.hostname))) throw Error('中心地址必须使用 HTTPS');
  if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 300000) throw Error('中心请求期限无效');
  return new Promise((resolve, reject) => {
    let connected = false, timer;
    const finish = (error, value) => { clearTimeout(timer); error ? reject(error) : resolve(value); };
    const request = (url.protocol === 'https:' ? https : http).request(url, { agent: false, ...options, ca, rejectUnauthorized: true, timeout, signal: options.signal }, response => {
      const noBody = options.method === 'HEAD' || [204, 205, 304].includes(response.statusCode);
      const oversize = () => response.destroy(Error('中心响应超过 16 KiB'));
      response.on('error', error => finish(error));
      if (!noBody && Number(response.headers['content-length']) > CENTER_RESPONSE_LIMIT) { oversize(); return; }
      const bytes = Buffer.allocUnsafe(CENTER_RESPONSE_LIMIT); let size = 0;
      response.on('data', chunk => {
        if (chunk.length > bytes.length - size) { oversize(); return; }
        chunk.copy(bytes, size); size += chunk.length;
      });
      response.on('end', () => {
        try { finish(null, new Response(noBody ? null : bytes.subarray(0, size), { status: response.statusCode, headers: response.headers })); }
        catch (error) { finish(error); }
      });
    });
    // Socket inactivity alone lets a slow drip extend a control operation
    // indefinitely. One absolute budget includes DNS, TLS, headers and body.
    const expire = () => request.destroy(Object.assign(Error('中心请求超时'), { code: 'ETIMEDOUT' }));
    timer = setTimeout(expire, timeout);
    request.on('timeout', expire);
    // agent:false always creates a new socket. Before TCP/TLS establishment no
    // HTTP request can have reached the center; later errors remain unknown.
    request.on('socket', socket => socket.once(url.protocol === 'https:' ? 'secureConnect' : 'connect', () => { connected = true; }));
    request.on('error', error => { if (!connected) error.outcome = 'rejected'; finish(error); }); request.end(options.body);
  });
}

export function centerClient(center, ca, request = centerRequest) {
  const expected = new URL(center).origin;
  return (target, options = {}) => {
    if (new URL(target).origin !== expected) throw Error('CA 信任与中心地址不匹配');
    return request(target, { ...options, ca });
  };
}
