import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readConfig } from '../panel/config.mjs';
import { settings } from '../native/config.mjs';

test('real panel configuration exposes each private runtime endpoint without requiring deployment credentials', async t => {
  const root = await mkdtemp(join(tmpdir(), 'coc-panel-config-')); t.after(() => rm(root, { recursive: true, force: true }));
  for (const mode of ['desktop', 'terminal']) {
    const config = readConfig({ DEPLOY_MODE: mode, RUNTIME_DIR: root, PUBLIC_ORIGIN: 'https://desk.example.test', WEBRTC_ENABLED: '0', WEBRTC_IPV6: '0' },
      { readSecret: () => 'isolated_config_test_secret', nativeSettings: env => ({ ...settings(env), root }) });
    assert.equal(config.host, '127.0.0.1');
    assert.equal(config.managerSocket, root + '/manager.sock');
    assert.equal(config.desktopActionsSocket, root + '/actions.sock');
    assert.equal(config.vncSocket, root + '/vnc.sock');
    assert.equal(config.tunnelSocket, root + '/tunnel.sock');
    assert.equal(config.uiReloadSocket, root + '/ui-reload.sock');
  }
});

test('interface enumeration failure preserves relay startup and does not accept unverified explicit binds', () => {
  const warnings = [];
  const env = { DEPLOY_MODE: 'terminal', RUNTIME_DIR: '/tmp/coc-config-test' };
  const options = {
    readSecret: () => 'isolated_config_test_secret',
    nativeSettings: value => ({ ...settings(value), root: '/tmp/coc-config-test' }),
    networkInterfaces() { throw Object.assign(Error('unavailable interfaces'), { code: 'EAFNOSUPPORT' }); },
    warn: message => warnings.push(message),
  };
  const config = readConfig(env, options);
  assert.equal(config.streamProtocol, 1);
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.webrtcAddress, '127.0.0.1');
  assert.equal(config.webrtcIPv6Address, undefined);
  assert.equal(config.webrtcAddressAuto, true);
  assert.equal(warnings.length, 1);
  assert.throws(() => readConfig({ ...env, WEBRTC_LAN_ADDRESS: '192.168.0.100' }, options), /WEBRTC_LAN_ADDRESS/);
  assert.throws(() => readConfig({ ...env, WEBRTC_IPV6_ADDRESS: 'fd00::1' }, options), /WEBRTC_IPV6_ADDRESS/);
  assert.doesNotThrow(() => readConfig({ ...env, WEBRTC_ENABLED: '0' }, options));
  assert.equal(warnings.length, 1);
});

test('runtime preflight includes the longest socket path and counts UTF-8 bytes', () => {
  const runtime = '/tmp/' + '界'.repeat(26) + 'ab';
  assert.equal(Buffer.byteLength(settings({ RUNTIME_DIR: runtime }).uiReloadSocket), 100);
  assert.throws(() => settings({ RUNTIME_DIR: runtime + 'a' }), /RUNTIME_DIR 太长/);
});
