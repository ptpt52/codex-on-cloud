import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { ARTIFACT_LIMITS, FORWARD_FILES, artifactDirectory, artifactRead } from '../native/forward-artifacts.mjs';

export const WINDOWS_ARCHES = Object.keys(FORWARD_FILES).filter(arch => arch.startsWith('windows-'));
const digest = /^[0-9a-f]{64}$/;
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function checkWindowsPE(bytes, arch, signed = false) {
  if (bytes.length < 64 || bytes.toString('ascii', 0, 2) !== 'MZ') throw Error('Windows 助手格式无效');
  const pe = bytes.readUInt32LE(60);
  if (pe < 64 || pe + 24 > bytes.length || bytes.readUInt32LE(pe) !== 0x4550 ||
      bytes.readUInt16LE(pe + 4) !== ({ 'windows-amd64': 0x8664, 'windows-arm64': 0xaa64 })[arch]) throw Error('Windows 助手 PE 架构校验失败');
  if (!signed) return;
  // PE32+ security directory uses file offsets. Windows verifies trust before
  // release; the independently pinned manifest authenticates those exact bytes here.
  const optional = pe + 24, required = 112 + 5 * 8;
  if (optional + required <= bytes.length && bytes.readUInt16LE(pe + 20) >= required &&
      bytes.readUInt16LE(optional) === 0x20b && bytes.readUInt32LE(optional + 108) >= 5) {
    const table = bytes.readUInt32LE(optional + 144), size = bytes.readUInt32LE(optional + 148);
    if (table >= optional + required && table % 8 === 0 && size >= 8 && table + size === bytes.length &&
        bytes.readUInt32LE(table) >= 8 && bytes.readUInt32LE(table) <= size &&
        bytes.readUInt16LE(table + 4) === 0x0200 && bytes.readUInt16LE(table + 6) === 2) return;
  }
  throw Error('Windows 助手缺少嵌入式 Authenticode 签名');
}

export async function readWindowsRelease(directory, revision, pin) {
  if (!digest.test(pin)) throw Error('FORWARD_WINDOWS_RELEASE 必须是发布流程给出的 64 位小写 SHA256');
  await artifactDirectory(directory);
  const bytes = await artifactRead(join(directory, 'windows-release.json'), ARTIFACT_LIMITS.manifest);
  if (sha256(bytes) !== pin) throw Error('Windows 签名发布清单 SHA256 不匹配');
  const manifest = JSON.parse(bytes);
  if (manifest?.version !== 1 || manifest.revision !== revision || !manifest.files ||
      Object.keys(manifest.files).length !== WINDOWS_ARCHES.length ||
      !WINDOWS_ARCHES.every(arch => typeof manifest.files[arch] === 'string' && digest.test(manifest.files[arch]))) {
    throw Error('Windows 签名清单的提交或平台不匹配');
  }
  return { bytes, files: manifest.files };
}
