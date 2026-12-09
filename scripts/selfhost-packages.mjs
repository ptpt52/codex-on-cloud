import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { SELFHOST_VERSIONS } from '../selfhost/server-config.mjs';

const exec = promisify(execFile);
const versions = {
  caddy: SELFHOST_VERSIONS.caddy,
  certbot: SELFHOST_VERSIONS.certbot,
  coturn: SELFHOST_VERSIONS.coturn,
};

export async function selfhostPackages(names, policy = async name => (await exec('apt-cache', ['policy', name], {
  env: { ...process.env, LC_ALL: 'C' }, timeout: 15000, maxBuffer: 16384,
})).stdout) {
  return Promise.all(names.map(async name => {
    if (!Object.hasOwn(versions, name)) throw Error('未知的中心系统包');
    const candidate = /^\s*Candidate:\s*(\S+)/m.exec(await policy(name))?.[1];
    const pieces = /^(?:\d+:)?(\d+\.\d+\.\d+)(?:-[a-z0-9.+~]+)?$/.exec(candidate ?? '');
    if (pieces?.[1] !== versions[name]) throw Error(`APT 没有兼容的 ${name} ${versions[name]}，请检查 Ubuntu 软件源及候选版本`);
    // Use the exact revision selected by APT for this operation. The upstream
    // version stays fixed while Ubuntu can ship security revisions.
    return `${name}=${candidate}`;
  }));
}

if (resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  try { console.log((await selfhostPackages(process.argv.slice(2))).join('\n')); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
