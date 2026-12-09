import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import compatibility from '../playwright.compat.config.mjs';
import { SELFHOST_VERSIONS } from '../selfhost/server-config.mjs';

export async function checkMaintenance(root) {
  const read = file => readFile(join(root, file), 'utf8');
  const check = async (file, expected) => {
    const source = await read(file);
    for (const value of expected) assert.ok(source.includes(value), `${file} 缺少固定版本或约定 ${value}`);
  };
  const go = (await read('client/forward/go.mod')).match(/^toolchain go([\d.]+)$/m)?.[1];
  const node = SELFHOST_VERSIONS.node;
  const workflow = await read('.github/workflows/check.yml');
  const wrangler = workflow.match(/\bwrangler@([\d.]+)\s*$/m)?.[1];
  assert.ok(go && wrangler, 'Go 或 Wrangler 的固定版本缺失');
  await check('.github/workflows/check.yml', [`GO_VERSION: '${go}'`, `NODE_VERSION: '${node}'`]);
  await check('.github/workflows/windows-helpers.yml', [`go-version: '${go}'`, `node-version: '${node}'`]);
  await check('scripts/selfhost-server.sh', [`NODE_VERSION=${node}\n`]);
  const goVersionCheck = `/^go version go${go.replaceAll('.', '\\.')} /`;
  for (const file of ['scripts/deploy.mjs', 'scripts/build-forward.mjs', '.github/scripts/build-windows-helpers.mjs']) {
    await check(file, [goVersionCheck]);
  }
  const manifest = JSON.parse(await read('package.json'));
  const lock = JSON.parse(await read('package-lock.json'));
  const novnc = manifest.devDependencies['@novnc/novnc'];
  assert.equal(lock.packages['node_modules/@novnc/novnc'].version, novnc, 'noVNC 固定版本与锁文件不一致');
  for (const lang of ['', '.en']) {
    await check(`docs/node-prerequisites${lang}.md`, [`nodejs.org/dist/v${node}/`, `go.dev/dl/go${go}.`]);
    await check(`docs/selfhost-server${lang}.md`, Object.values(SELFHOST_VERSIONS).map(version => '`' + version + '`'));
    for (const name of ['gateway', 'verification']) await check(`docs/${name}${lang}.md`, [`wrangler@${wrangler}`]);
  }
  await check('test/gateway-worker-native.mjs', [`version, '${wrangler}'`]);

  const browserSpecs = new Set(await readdir(join(root, 'test/browser')));
  assert.ok(Array.isArray(compatibility.testMatch) && compatibility.testMatch.length, '浏览器兼容清单为空');
  const selected = new Set();
  for (const file of compatibility.testMatch) {
    assert.ok(typeof file === 'string' && file.endsWith('.spec.mjs') && browserSpecs.has(file), `浏览器兼容清单中的文件不存在：${file}`);
    assert.ok(!selected.has(file), `浏览器兼容清单重复：${file}`);
    selected.add(file);
  }
}
