// Real HTTP authentication under one origin. Node processes and their desktop
// managers use fixtures; password-manager save dialogs are outside this test.
import { test, expect } from '@playwright/test';
import http from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fixture } from '../fixture.mjs';
import { createSelfhostCenter } from '../selfhost-fixture.mjs';

test.use({ serviceWorkers: 'block' });

test('a stalled startup session read reveals login after its deadline and never submits credentials', async ({ page }) => {
  const app = await fixture({ mode: 'terminal' }); let release, reads = 0, logins = 0;
  const gate = new Promise(resolve => { release = resolve; });
  try {
    page.on('request', request => { if (request.url().endsWith('/api/login')) logins++; });
    await page.route('**/api/me', async route => { reads++; await gate; await route.fulfill({ status: 401, json: { error: 'isolated delayed response' } }).catch(() => {}); });
    await page.goto(app.config.origin, { waitUntil: 'commit' });
    await expect(page.locator('#login-view')).toBeVisible({ timeout: 12000 });
    await expect(page.locator('#login-error')).toContainText('读取登录状态超时');
    await expect(page.locator('#login-button')).toBeEnabled();
    release(); await page.waitForTimeout(200);
    expect(reads).toBe(1); expect(logins).toBe(0); expect(app.terminalConnections).toBe(0);
  } finally { release(); await app.close(); }
});

test('a lost accepted login response releases the button and never repeats login or claims a desktop', async ({ page }) => {
  const app = await fixture({ mode: 'terminal' }); let release, logins = 0, accepted = false, claims = 0;
  const gate = new Promise(resolve => { release = resolve; });
  try {
    page.on('request', request => { if (request.url().endsWith('/api/desktop/claim')) claims++; });
    await page.goto(app.config.origin); await expect(page.locator('#login-view')).toBeVisible();
    await page.route('**/api/login', async route => {
      logins++; const response = await route.fetch(); accepted = response.ok();
      await gate; await route.fulfill({ response }).catch(() => {});
    });
    await page.locator('#password').fill(app.config.password); await page.locator('#login-button').click();
    await expect.poll(() => accepted).toBe(true);
    await expect(page.locator('#login-error')).toContainText('结果尚未确认', { timeout: 12000 });
    await expect(page.locator('#login-button')).toBeEnabled();
    release(); await page.waitForTimeout(200);
    await expect(page.locator('#login-view')).toBeVisible();
    expect(logins).toBe(1); expect(claims).toBe(0); expect(app.terminalInputs).toEqual([]);
  } finally { release(); await app.close(); }
});

test('a stalled automatic claim is bounded without repeating the claim or sending input', async ({ page }) => {
  const app = await fixture({ mode: 'terminal' }); let release, claims = 0;
  const gate = new Promise(resolve => { release = resolve; });
  try {
    await page.route('**/api/desktop/claim', async route => { claims++; await gate; await route.fulfill({ status: 503, json: { error: 'isolated claim stall' } }).catch(() => {}); });
    await page.goto(app.config.origin); await page.locator('#password').fill(app.config.password); await page.locator('#login-button').click();
    await expect(page.locator('#workspace-view')).toBeVisible();
    await expect(page.locator('#login-button')).toBeEnabled({ timeout: 12000 });
    release(); await page.waitForTimeout(200);
    expect(claims).toBe(1); expect(app.terminalConnections).toBe(0); expect(app.terminalInputs).toEqual([]);
  } finally { release(); await app.close(); }
});

test('shared-root login shows the node name and short ID, keeps full autofill scope and accepts old saved names', async ({ page }, testInfo) => {
  const nodeId = 'a1b2c3d4' + 'a'.repeat(24), app = await fixture({ mode: 'terminal', nodeId, sharedEntry: true, gatewayNode: { name: 'home' } });
  try {
    await page.goto(app.config.origin); await expect(page.locator('#login-view')).toBeVisible();
    await expect(page.locator('#username')).toHaveValue('admin@home-a1b2c3d4');
    await expect(page.locator('#username')).toHaveAttribute('autocomplete', 'section-coc-nodeid-' + nodeId + ' username');
    await expect(page.locator('#password')).toHaveAttribute('autocomplete', 'section-coc-nodeid-' + nodeId + ' current-password');
    await expect(page.locator('#login-form')).toHaveAttribute('name', 'login-nodeid-' + nodeId);
    await expect(page.locator('#login-identity-note')).toContainText('旧登录名也可登录');
    await page.screenshot({ path: testInfo.outputPath('friendly-node-login.png'), fullPage: true });
    for (const name of ['admin@nodeid-' + nodeId, 'admin@previous-home-a1b2c3d4', 'admin@home-a1b2c3d4']) {
      await page.locator('#username').fill(name); await page.locator('#password').fill(app.config.password);
      const response = page.waitForResponse(res => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/login');
      await page.locator('#login-button').click(); const result = await response;
      expect(result.status()).toBe(200); expect((await result.json()).username).toBe('admin');
      await expect(page.locator('#workspace-view')).toBeVisible();
      await page.context().clearCookies(); await page.reload(); await expect(page.locator('#login-view')).toBeVisible();
      await expect(page.locator('#username')).toHaveValue('admin@home-a1b2c3d4');
    }
    expect(app.inputCalls).toEqual([]); expect(app.terminalInputs).toEqual([]); expect(app.managementStats.restarts).toBe(0);
  } finally { await app.close(); }
});

test('one domain presents separate center and node login identities while retaining independent sessions', async ({ page, context }, testInfo) => {
  const directory = await mkdtemp(join(tmpdir(), 'codex-login-identities-'));
  const a = await fixture({ mode: 'terminal', nodeId: 'a'.repeat(32), entryBasePath: '/node/a/' });
  const b = await fixture({ mode: 'terminal', nodeId: 'b'.repeat(32), entryBasePath: '/node/b/', password: 'other_node_password_12345' });
  const sockets = new Set(), submitted = []; let center;
  const proxy = http.createServer((req, res) => {
    const path = new URL(req.url, 'http://internal').pathname;
    const target = path.startsWith('/node/a/') ? a.config.origin : path.startsWith('/node/b/') ? b.config.origin : `http://127.0.0.1:${center.server.address().port}`;
    const upstream = http.request(new URL(req.url, target), { method: req.method, headers: req.headers }, response => { res.writeHead(response.statusCode, response.headers); response.pipe(res); });
    upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); }); req.pipe(upstream);
  });
  proxy.maxConnections = 32;
  proxy.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  proxy.on('upgrade', (_req, socket) => socket.destroy()); // Audit login, not a native terminal connection.
  proxy.listen(0, '127.0.0.1'); await once(proxy, 'listening');
  const origin = `http://127.0.0.1:${proxy.address().port}`;
  const password = 'center_password_very_long_123';
  try {
    center = await createSelfhostCenter({ origin, dataDir: directory, password, frpToken: 'frp_test_token_very_long_123' });
    center.server.listen(0, '127.0.0.1'); await once(center.server, 'listening');
    for (const node of [a, b]) node.config.hosts.add(new URL(origin).host);
    page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/api/login')) submitted.push(request.postDataJSON().username); });
    await page.goto(origin + '/admin/'); await expect(page.locator('#login-view')).toBeVisible();
    await expect(page.locator('#username')).toHaveValue('admin@center');
    await expect(page.locator('#password')).toHaveAttribute('autocomplete', 'section-coc-center current-password');
    await page.screenshot({ path: testInfo.outputPath('center-login.png'), fullPage: true });
    await page.locator('#password').fill(password); await page.locator('#login-form button[type=submit]').click(); await expect(page.locator('#center-view')).toBeVisible();
    for (const [name, node] of [['a', a], ['b', b]]) {
      await page.goto(origin + '/node/' + name + '/'); await expect(page.locator('#login-view')).toBeVisible();
      await expect(page.locator('#username')).toHaveValue('admin@node-' + name);
      await expect(page.locator('#login-form')).toHaveAttribute('action', '/node/' + name + '/api/login');
      await expect(page.locator('#username')).toHaveAttribute('autocomplete', 'section-coc-node-' + name + ' username');
      if (name === 'a') await page.screenshot({ path: testInfo.outputPath('node-login.png'), fullPage: true });
      await page.locator('#password').fill(node.config.password); await page.locator('#login-button').click(); await expect(page.locator('#workspace-view')).toBeVisible();
    }
    expect(submitted).toEqual(['admin@center', 'admin@node-a', 'admin@node-b']);
    for (const [path, name] of [['/admin/', 'coc_session_center_admin'], ['/node/a/', 'coc_session_' + a.config.nodeId], ['/node/b/', 'coc_session_' + b.config.nodeId]]) {
      const cookies = await context.cookies(origin + path); expect(cookies.find(cookie => cookie.name === name)?.path).toBe(path);
    }
    await page.goto(origin + '/admin/'); await expect(page.locator('#center-view')).toBeVisible();
    await page.goto(origin + '/node/a/'); await expect(page.locator('#workspace-view')).toBeVisible();
    expect(submitted).toHaveLength(3); expect(a.inputCalls).toEqual([]); expect(b.inputCalls).toEqual([]);
    expect(a.managementStats.restarts + b.managementStats.restarts).toBe(0);
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => proxy.close(resolve));
    await Promise.all([a.close(), b.close(), center?.close()]); await rm(directory, { recursive: true, force: true });
  }
});

test('rejected node login returns to the password for a keyboard retry', async ({ page }) => {
  const app = await fixture({ mode: 'terminal' });
  try {
    await page.goto(app.config.origin);
    const field = page.locator('#password');
    await field.fill('incorrect');
    await page.locator('#login-button').click();
    await expect(page.locator('#login-error')).toContainText('用户名或密码错误');
    await expect(field).toBeFocused();
    expect(await field.evaluate(el => [el.selectionStart, el.selectionEnd])).toEqual([0, 9]);
    await page.keyboard.insertText(app.config.password);
    await field.press('Enter');
    await expect(page.locator('#workspace-view')).toBeVisible();
  } finally { await app.close(); }
});

test('incomplete session responses keep login visible and never trigger a claim', async ({ page }) => {
  const app = await fixture({ mode: 'terminal' }); let claims = 0, logins = 0;
  try {
    page.on('request', request => {
      if (request.url().endsWith('/api/desktop/claim')) claims++;
      if (request.url().endsWith('/api/login')) logins++;
    });
    await page.route('**/api/me', route => route.fulfill({ json: {} }));
    await page.goto(app.config.origin);
    await expect(page.locator('#login-error')).toContainText('响应不完整');
    await expect(page.locator('#workspace-view')).toBeHidden();
    expect(claims).toBe(0); expect(logins).toBe(0);
    await page.unroute('**/api/me');

    await page.route('**/api/login', async route => {
      const response = await route.fetch(), json = await response.json();
      delete json.access;
      await route.fulfill({ response, json });
    });
    await page.locator('#password').fill(app.config.password); await page.locator('#login-button').click();
    await expect(page.locator('#login-button')).toBeEnabled();
    await expect(page.locator('#login-error')).toContainText('响应不完整');
    await expect(page.locator('#login-view')).toBeVisible();
    expect(claims).toBe(0); expect(logins).toBe(1); expect(app.terminalConnections).toBe(0);

    await page.reload();
    await expect(page.locator('#connection-status')).toContainText('终端在线');
    expect(claims).toBe(1); expect(logins).toBe(1); expect(app.terminalInputs).toEqual([]);
  } finally { await app.close(); }
});
