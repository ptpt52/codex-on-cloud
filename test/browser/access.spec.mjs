import { test, expect } from '@playwright/test';
import { fixture } from '../fixture.mjs';

const pin = 'test-only-screen-password', guestPassword = 'test-only-visitor-password';
async function login(page, app, username = 'admin', password = app.config.password) {
  await page.goto(app.config.origin);
  await expect(page.locator('#username')).toHaveAttribute('autocomplete', 'username');
  await expect(page.locator('#password')).toHaveAttribute('autocomplete', 'current-password');
  await expect(page.locator('#password')).not.toHaveAttribute('data-1p-ignore');
  await page.locator('#username').fill(username); await page.locator('#password').fill(password); await page.locator('#login-button').click();
  await expect(page.locator('#workspace-view')).toBeVisible();
}
async function unlock(page, password = pin) {
  await expect(page.locator('#unlock-dialog')).toBeVisible();
  // A clean browser checks form separation and the unlock flow, not native
  // password-manager UI from a user's saved-password profile or extensions.
  await expect(page.locator('#unlock-password')).toHaveAttribute('type', 'password');
  await expect(page.locator('#unlock-password')).toHaveAttribute('autocomplete', /one-time-code$/);
  await page.locator('#unlock-password').fill(password); await page.locator('#unlock-password').press('Enter');
  await expect(page.locator('#unlock-dialog')).toBeHidden(); await expect(page.locator('#connection-status')).toContainText('桌面在线');
}
async function security(page) {
  await page.locator('#toggle-controls-button').click(); await page.locator('#access-settings-button').click();
  await expect(page.locator('#access-status')).toHaveText(''); await expect(page.locator('#screen-lock-save')).toBeEnabled();
  await expect(page.locator('#screen-lock-password')).toHaveAttribute('type', 'password');
  await expect(page.locator('#screen-lock-password')).toHaveAttribute('autocomplete', /one-time-code$/);
}
async function configure(app) {
  await app.login(); await app.claim();
  expect((await app.request('/api/security/temporary-account', { method: 'POST', body: { enabled: true, username: 'visitor', password: guestPassword, durationMs: 3600000 } })).status).toBe(200);
  expect((await app.request('/api/security/screen-lock', { method: 'POST', body: { enabled: true, password: pin } })).status).toBe(200);
}

test('screen settings, first-entry unlock and each takeover require a fresh password without sending it to the desktop', async ({ page, browser }, info) => {
  const app = await fixture({ rfb: true, rfbSize: { width: 640, height: 480 } }); let other;
  try {
    await login(page, app); await expect(page.locator('#connection-status')).toContainText('桌面在线'); await security(page);
    await page.locator('#screen-lock-enabled').check(); await page.locator('#screen-lock-password').fill(pin); await page.locator('#screen-lock-save').click();
    await expect(page.locator('#access-dialog')).toBeHidden(); await expect(page.locator('#unlock-dialog')).toBeVisible();
    await page.locator('#unlock-password').fill('wrong'); await page.locator('#unlock-submit').click(); await expect(page.locator('#unlock-error')).toContainText('密码不正确'); await expect(page.locator('#unlock-password')).toHaveValue('');
    await expect(page.locator('#unlock-password')).toBeFocused();
    await unlock(page);
    other = await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'mobile', hasTouch: info.project.name === 'mobile' });
    const second = await other.newPage(); await login(second, app); await expect(second.locator('#unlock-dialog')).toBeVisible();
    await expect(page.locator('#connection-status')).toContainText('桌面在线');
    await unlock(second); await expect(page.locator('#takeover-button')).toBeVisible({ timeout: 10000 });
    await page.locator('#takeover-button').click(); await expect(page.locator('#unlock-dialog')).toBeVisible(); await expect(page.locator('#unlock-password')).toHaveValue('');
    await page.locator('#unlock-cancel').click(); await expect(page.locator('#desktop-frame')).toBeHidden(); await page.locator('#forward-button').click();
    await expect(page.locator('#forward-agent-section')).toBeHidden(); await expect(page.locator('#forward-agent-key')).toHaveValue('');
    await page.locator('#forward-close').click(); await page.locator('#takeover-button').click(); await unlock(page);
    await page.reload(); await expect(page.locator('#unlock-dialog')).toBeVisible(); await expect(page.locator('#desktop-frame')).toBeHidden(); await unlock(page);
    await security(page); await page.screenshot({ path: `test-results/${info.project.name}-access-settings.png` });
    expect(await page.locator('#access-dialog').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    expect(app.inputCalls).toEqual([]); expect(app.terminalInputs).toEqual([]); expect(app.managementStats.restarts).toBe(0);
  } finally { await other?.close(); await app.close(); }
});

test('a pending screen lock pauses desktop input and blocks repeated lock requests', async ({ page }) => {
  const app = await fixture({ rfb: true });
  let release, requests = 0;
  const hold = new Promise(resolve => { release = resolve; });
  try {
    await app.login(); await app.claim();
    expect((await app.request('/api/security/screen-lock', { method: 'POST', body: { enabled: true, password: pin } })).status).toBe(200);
    await login(page, app); await unlock(page);
    await page.route('**/api/security/lock', async route => {
      requests++; await hold; await route.continue();
    });
    await page.locator('#toggle-controls-button').click();
    const lock = page.locator('#screen-lock-button');
    await lock.click();
    await expect(lock).toHaveText('正在锁定…');
    await expect(lock).toBeDisabled();
    await expect.poll(() => requests).toBe(1);
    for (let n = 0; n < 3; n++) await lock.dispatchEvent('click');
    await page.locator('#toggle-input-button').click();
    await expect(page.locator('[data-key="Enter"]')).toBeDisabled();
    release();
    await expect(page.locator('#connection-status')).toContainText('屏幕已锁定');
    await expect(page.locator('#desktop-overlay')).toContainText('请先解锁并接管');
    await expect(page.locator('#desktop-frame')).toBeHidden();
    expect(requests).toBe(1);
    expect(app.inputCalls).toEqual([]);
    expect(app.managementStats.restarts).toBe(0);
  } finally { release(); await app.close(); }
});

test('temporary browser login exposes only status, authenticated helper downloads and file transfer and is revoked immediately', async ({ page }, info) => {
  const app = await fixture({ rfb: true, rfbSize: { width: 640, height: 480 }, forwardPorts: '*' });
  try {
    await configure(app); await login(page, app, 'visitor', guestPassword);
    await expect(page.locator('#connection-status')).toContainText('临时访问'); await expect(page.locator('#unlock-dialog')).toBeHidden(); await expect(page.locator('#takeover-button')).toBeHidden(); await expect(page.locator('#toggle-controls-button')).toBeHidden(); await expect(page.locator('#terminal-mode')).toBeHidden();
    await expect(page.locator('#desktop-overlay')).toContainText('临时账号不能修改映射规则');
    await page.locator('#connection-button').click(); await expect(page.locator('#connection-dialog')).toBeVisible(); await page.locator('#close-connection').click();
    await page.locator('#forward-button').click(); await expect(page.locator('#forward-agent-section')).toBeHidden(); await expect(page.locator('#forward-agent-key')).toHaveValue('');
    await page.screenshot({ path: `test-results/${info.project.name}-temporary-device-access.png` });
    await page.locator('#forward-close').click(); await page.locator('#files-button').click(); await expect(page.locator('#files-dialog')).toBeVisible();
    await page.locator('#upload-input').setInputFiles({ name: 'visitor.txt', mimeType: 'text/plain', buffer: Buffer.from('visitor upload') });
    await expect.poll(() => app.files.get('visitor.txt')?.toString()).toBe('visitor upload');
    expect(app.vncConnections).toBe(0); expect(app.terminalConnections).toBe(0);
    const denied = await page.evaluate(async () => (await fetch('/api/terminals')).status); expect(denied).toBe(403);
    expect((await app.request('/api/desktop/claim', { method: 'POST', body: { viewer: app.viewer, lockPassword: pin } })).status).toBe(200);
    expect((await app.request('/api/security/temporary-account', { method: 'POST', body: { enabled: false } })).status).toBe(200);
    await page.reload(); await expect(page.locator('#login-view')).toBeVisible(); expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('temporary account setup copies credentials only after save and clears secrets when closed', async ({ page }) => {
  const app = await fixture({ rfb: true, rfbSize: { width: 640, height: 480 } });
  try {
    await login(page, app); await expect(page.locator('#connection-status')).toContainText('桌面在线'); await security(page);
    let release; const responseGate = new Promise(resolve => { release = resolve; });
    await page.route('**/api/security/temporary-account', async route => { await responseGate; await route.continue(); });
    await page.locator('#temporary-enabled').check(); await page.locator('#temporary-username').fill('visitor'); await page.locator('#temporary-password').fill(guestPassword); await page.locator('#temporary-save').click();
    await expect(page.locator('#temporary-password')).toBeDisabled(); await expect(page.locator('#temporary-copy')).toBeDisabled(); release();
    await expect(page.locator('#temporary-current')).toContainText('当前有效'); await expect(page.locator('#temporary-copy')).toBeEnabled();
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.sharedCredentials = text; } } }));
    await page.locator('#temporary-copy').click(); expect(await page.evaluate(() => window.sharedCredentials)).toContain(guestPassword);
    await page.evaluate(() => { navigator.clipboard.writeText = () => new Promise((_resolve, reject) => { window.rejectCredentialCopy = reject; }); });
    await page.locator('#temporary-copy').click(); await page.locator('#access-close').click(); await page.evaluate(() => window.rejectCredentialCopy(Error('late clipboard denial')));
    await expect(page.locator('#temporary-password')).toHaveValue(''); await expect(page.locator('#temporary-share')).toHaveValue(''); await expect(page.locator('#temporary-share')).toBeHidden(); await page.locator('#access-settings-button').click();
    await expect(page.locator('#temporary-password')).toHaveValue(''); await expect(page.locator('#temporary-copy')).toBeDisabled();
    await page.locator('#temporary-enabled').uncheck(); await page.locator('#temporary-save').click(); await expect(page.locator('#access-confirm-cancel')).toBeFocused(); await page.keyboard.press('Enter');
    await expect(page.locator('#access-confirm')).toBeHidden(); await expect(page.locator('#temporary-current')).toContainText('当前有效');
    expect(app.inputCalls).toEqual([]); expect(app.terminalInputs).toEqual([]);
  } finally { await app.close(); }
});

test('terminal-only deployment unlocks explicitly and locks again without sending the password or restarting terminals', async ({ page }) => {
  const app = await fixture({ mode: 'terminal' });
  try {
    await configure(app); await login(page, app); await expect(page.locator('#unlock-dialog')).toBeVisible(); expect(app.terminalConnections).toBe(0);
    await page.locator('#unlock-password').fill(pin); await page.locator('#unlock-submit').click(); await expect(page.locator('#connection-status')).toContainText('终端在线');
    await security(page); await expect(page.locator('#screen-lock-enabled')).toBeChecked(); await page.locator('#access-close').click(); await page.locator('#screen-lock-button').click();
    await expect(page.locator('#takeover-button')).toBeVisible(); await expect(page.locator('#desktop-frame')).toBeHidden();
    await page.locator('#takeover-button').click(); await expect(page.locator('#unlock-password')).toHaveValue('');
    expect(app.vncConnections).toBe(0); expect(app.terminalInputs).toEqual([]); expect(app.inputCalls).toEqual([]); expect(app.managementStats.restarts).toBe(0);
  } finally { await app.close(); }
});

test('stalled access settings reads time out without enabling writes and can be reopened safely', async ({ page }) => {
  const app = await fixture({ rfb: true, rfbSize: { width: 640, height: 480 } }); let release, reads = 0;
  const responseGate = new Promise(resolve => { release = resolve; });
  try {
    await login(page, app); await expect(page.locator('#connection-status')).toContainText('桌面在线');
    await page.route('**/api/security', async route => { if (++reads === 1) await responseGate; try { await route.continue(); } catch {} });
    await page.locator('#toggle-controls-button').click(); await page.locator('#access-settings-button').click();
    await expect(page.locator('#access-status')).toContainText('超时', { timeout: 10000 });
    await expect(page.locator('#screen-lock-save')).toBeDisabled(); await expect(page.locator('#temporary-save')).toBeDisabled();
    await page.locator('#access-close').click(); release(); await page.locator('#access-settings-button').click();
    await expect(page.locator('#access-status')).toHaveText(''); await expect(page.locator('#screen-lock-save')).toBeEnabled();
    expect(reads).toBe(2); expect(app.inputCalls).toEqual([]); expect(app.terminalInputs).toEqual([]);
  } finally { release(); await app.close(); }
});

test('malformed access settings never enable writes with unverified defaults', async ({ page }) => {
  const app = await fixture({ rfb: true, rfbSize: { width: 640, height: 480 } });
  try {
    await login(page, app); await expect(page.locator('#connection-status')).toContainText('桌面在线'); await page.locator('#toggle-controls-button').click();
    for (const body of ['{}', '{"screen":']) {
      await page.route('**/api/security', route => route.fulfill({ status: 200, contentType: 'application/json', body }));
      await page.locator('#access-settings-button').click(); await expect(page.locator('#access-status')).not.toHaveText('正在读取…');
      await expect(page.locator('#screen-lock-save')).toBeDisabled(); await expect(page.locator('#temporary-save')).toBeDisabled();
      await page.locator('#access-close').click(); await page.unroute('**/api/security');
    }
    await page.locator('#access-settings-button').click(); await expect(page.locator('#access-status')).toHaveText(''); await expect(page.locator('#screen-lock-save')).toBeEnabled();
    expect(app.inputCalls).toEqual([]); expect(app.terminalInputs).toEqual([]);
  } finally { await app.close(); }
});

test('an incomplete successful settings response requires a fresh read and never repeats the committed write', async ({ page }) => {
  const app = await fixture({ rfb: true, rfbSize: { width: 640, height: 480 } }); let writes = 0;
  try {
    await login(page, app); await expect(page.locator('#connection-status')).toContainText('桌面在线'); await security(page);
    await page.route('**/api/security/temporary-account', async route => { writes++; await route.fetch(); await route.fulfill({ status: 200, contentType: 'application/json', body: '{"temporary":' }); });
    await page.locator('#temporary-enabled').check(); await page.locator('#temporary-username').fill('visitor'); await page.locator('#temporary-password').fill(guestPassword); await page.locator('#temporary-save').click();
    await expect(page.locator('#access-status')).toContainText('结果未知');
    await expect(page.locator('#temporary-save')).toBeDisabled(); await expect(page.locator('#screen-lock-save')).toBeDisabled(); await expect(page.locator('#temporary-copy')).toBeDisabled();
    await page.locator('#access-close').click(); await page.locator('#access-settings-button').click(); await expect(page.locator('#temporary-current')).toContainText('当前有效');
    await expect(page.locator('#temporary-save')).toBeEnabled(); expect(writes).toBe(1); expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('access settings can recover in place with a read and no repeated write', async ({ page }) => {
  const app = await fixture({ rfb: true }); let reads = 0, writes = 0;
  try {
    await login(page, app); await expect(page.locator('#connection-status')).toContainText('桌面在线');
    await page.route('**/api/security', async route => {
      if (++reads === 1) await route.fulfill({ status: 503, json: { error: '暂时无法读取设置' } });
      else await route.continue();
    });
    page.on('request', request => { if (request.method() === 'POST' && new URL(request.url()).pathname.startsWith('/api/security/')) writes++; });
    await page.locator('#toggle-controls-button').click(); await page.locator('#access-settings-button').click();
    const retry = page.locator('#access-retry');
    await expect(retry).toBeVisible(); await expect(page.locator('#temporary-save')).toBeDisabled();
    await retry.focus(); await retry.press('Enter');
    await expect(page.locator('#screen-lock-enabled')).toBeFocused(); await expect(retry).toBeHidden();
    await expect(page.locator('#temporary-save')).toBeEnabled(); expect(reads).toBe(2); expect(writes).toBe(0);
  } finally { await app.close(); }
});

test('an unconfirmed unlock keeps the dialog open until an explicit retry', async ({ page }) => {
  const app = await fixture({ rfb: true }); let claims = 0;
  try {
    await configure(app);
    await page.route('**/api/desktop/claim', route => ++claims === 1 ? route.fulfill({ json: { ok: false } }) : route.continue());
    await login(page, app);
    await page.locator('#unlock-password').fill(pin);
    await page.locator('#unlock-submit').click();
    await expect(page.locator('#unlock-error')).toContainText('响应不完整');
    await expect(page.locator('#unlock-dialog')).toBeVisible();
    await expect(page.locator('#desktop-frame')).toBeHidden();
    await expect(page.locator('#unlock-password')).toHaveValue('');
    expect(claims).toBe(1); expect(app.vncConnections).toBe(0);
    await unlock(page);
    expect(claims).toBe(2); expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('a state snapshot collected before locking cannot reopen the desktop', async ({ page }) => {
  const app = await fixture({ rfb: true }); let claims = 0;
  try {
    await configure(app);
    page.on('request', request => { if (request.url().endsWith('/api/desktop/claim')) claims++; });
    await login(page, app); await unlock(page);
    await page.locator('#toggle-controls-button').click();
    await page.evaluate(() => {
      const original = window.fetch;
      window.fetch = async (...args) => {
        const response = await original(...args);
        if (new URL(args[0], location.href).pathname === '/api/state') {
          window.fetch = original;
          const snapshot = await response.json();
          response.json = () => new Promise(resolve => { window.releaseState = () => resolve(snapshot); });
        }
        return response;
      };
      window.dispatchEvent(new Event('online'));
    });
    await page.waitForFunction(() => !!window.releaseState);
    await page.locator('#screen-lock-button').click();
    await expect(page.locator('#connection-status')).toContainText('屏幕已锁定');
    await expect(page.locator('#desktop-frame')).toBeHidden();
    await page.evaluate(() => { window.releaseState(); });
    expect(await page.locator('#desktop-frame').isHidden()).toBe(true);
    await expect(page.locator('#connection-status')).toContainText('屏幕已锁定');
    expect(claims).toBe(1); expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('an incomplete lock response reports uncertainty and never repeats the request', async ({ page }) => {
  const app = await fixture({ rfb: true }); let locks = 0;
  try {
    await configure(app);
    await login(page, app); await unlock(page);
    await page.route('**/api/security/lock', route => ++locks === 1 ? route.fulfill({ json: { ok: true } }) : route.continue());
    await page.locator('#toggle-controls-button').click();
    const lock = page.locator('#screen-lock-button');
    const checked = page.waitForResponse(response => response.url().endsWith('/api/state'));
    await lock.click();
    await expect(page.locator('#toast')).toContainText('锁定结果未知');
    expect((await checked).ok()).toBe(true);
    await expect(lock).toBeEnabled();
    expect(locks).toBe(1);
    await lock.click();
    await expect(page.locator('#connection-status')).toContainText('屏幕已锁定');
    await expect(page.locator('#desktop-frame')).toBeHidden();
    expect(locks).toBe(2); expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('a delayed lock acknowledgement cannot retire a subsequently unlocked viewer', async ({ page }) => {
  const app = await fixture({ rfb: true }); let locks = 0;
  try {
    await configure(app);
    await login(page, app); await unlock(page);
    page.on('request', request => { if (request.url().endsWith('/api/security/lock')) locks++; });
    await page.evaluate(() => {
      const original = window.fetch;
      window.fetch = async (...args) => {
        const response = await original(...args);
        if (new URL(args[0], location.href).pathname === '/api/security/lock') {
          window.fetch = original;
          const acknowledgement = await response.json();
          response.json = () => new Promise(resolve => { window.releaseLock = () => resolve(acknowledgement); });
        }
        return response;
      };
    });
    await page.locator('#toggle-controls-button').click();
    await page.locator('#screen-lock-button').click();
    await page.waitForFunction(() => !!window.releaseLock);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.locator('#connection-status')).toContainText('屏幕已锁定');
    await page.locator('#takeover-button').click();
    await unlock(page);
    const frame = page.locator('#desktop-frame'), src = await frame.getAttribute('src');
    await page.evaluate(() => { window.releaseLock(); });
    expect(await frame.getAttribute('src')).toBe(src);
    await expect(page.locator('#connection-status')).toContainText('桌面在线');
    expect(locks).toBe(1); expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

async function openAccessSettings(page, app) {
  await login(page, app);
  await expect(page.locator('#connection-status')).toContainText('桌面在线');
  await security(page);
}

async function submitVisitor(page) {
  await page.locator('#temporary-enabled').check();
  await page.locator('#temporary-username').fill('visitor');
  await page.locator('#temporary-password').fill(guestPassword);
  await page.locator('#temporary-save').click();
}

test('renewing temporary access clears manual sharing text with the old expiration', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await openAccessSettings(page, app);
    await submitVisitor(page);
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
    await page.locator('#temporary-copy').click();
    await expect(page.locator('#temporary-share')).toBeVisible();
    await page.locator('#temporary-save').click();
    await page.locator('#access-confirm-accept').click();
    await expect(page.locator('#access-status')).toContainText('临时账号设置已保存');
    expect(await page.locator('#temporary-share').evaluate(input => input.value.length)).toBe(0);
    await expect(page.locator('#temporary-share')).toBeHidden();
    await expect(page.locator('#temporary-copy')).toBeDisabled();
  } finally { await app.close(); }
});

test('a mismatched temporary account reply cannot offer the submitted password for another user', async ({ page }) => {
  const app = await fixture({ rfb: true }); let writes = 0;
  try {
    await openAccessSettings(page, app);
    await page.route('**/api/security/temporary-account', async route => {
      writes++;
      const response = await route.fetch(), json = await response.json();
      json.temporary.username = 'other';
      await route.fulfill({ response, json });
    });
    await submitVisitor(page);
    await expect(page.locator('#temporary-account-form')).toHaveAttribute('aria-busy', 'false');
    expect(await page.locator('#temporary-copy').isEnabled()).toBe(false);
    await expect(page.locator('#access-status')).toContainText('结果未知');
    await page.locator('#access-retry').click();
    await expect(page.locator('#temporary-username')).toHaveValue('visitor');
    await expect(page.locator('#temporary-save')).toBeEnabled();
    await expect(page.locator('#temporary-copy')).toBeDisabled();
    expect(writes).toBe(1);
  } finally { await app.close(); }
});

test('a queued close event does not erase new input in a reopened unlock dialog', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await configure(app); await login(page, app);
    await expect(page.locator('#unlock-dialog')).toBeVisible();
    await page.evaluate(() => {
      document.getElementById('unlock-cancel').click();
      document.getElementById('takeover-button').click();
      document.getElementById('unlock-password').value = 'new';
      return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    await expect(page.locator('#unlock-dialog')).toBeVisible();
    expect(await page.locator('#unlock-password').evaluate(input => input.value.length)).toBe(3);
    await page.locator('#unlock-close').click();
    await expect(page.locator('#unlock-password')).toHaveValue('');
    expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

for (const save of ['temporary', 'screen']) test('saving ' + save + ' settings preserves the unrelated access draft', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await openAccessSettings(page, app);
    const temporary = save === 'temporary';
    if (temporary) {
      await page.locator('#screen-lock-enabled').check();
      await page.locator('#screen-lock-password').fill(pin);
      await submitVisitor(page);
    } else {
      await page.locator('#temporary-enabled').check();
      await page.locator('#temporary-username').fill('pending');
      await page.locator('#temporary-password').fill(guestPassword);
      await page.locator('#screen-lock-save').click();
    }
    await expect(page.locator('#access-status')).toContainText('已保存');
    const draft = temporary ? 'screen-lock' : 'temporary';
    expect(await page.locator('#' + draft + '-enabled').isChecked()).toBe(true);
    expect(await page.locator('#' + draft + '-password').evaluate(input => input.value.length)).toBe(temporary ? pin.length : guestPassword.length);
    if (!temporary) await expect(page.locator('#temporary-username')).toHaveValue('pending');
    await page.locator('#access-close').click();
    await expect(page.locator('#' + draft + '-password')).toHaveValue('');
    expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('disabled password fields are never submitted when turning access features off', async ({ page }) => {
  const app = await fixture({ rfb: true });
  const submitted = [];
  try {
    await openAccessSettings(page, app);
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.startsWith('/api/security/')) {
        const body = request.postDataJSON();
        submitted.push({ enabled: body.enabled, sentPassword: !!body.password });
      }
    });
    for (const id of ['screen-lock', 'temporary']) {
      await page.locator('#' + id + '-enabled').check();
      await page.locator('#' + id + '-password').fill(guestPassword);
      await page.locator('#' + id + '-enabled').uncheck();
      await expect(page.locator('#' + id + '-password')).toBeDisabled();
      await page.locator('#' + id + '-save').click();
      await expect(page.locator('#access-status')).toContainText(id === 'temporary' ? '临时账号设置已保存' : '屏幕锁设置已保存');
    }
    expect(submitted).toEqual(Array(2).fill({ enabled: false, sentPassword: false }));
    await page.locator('#screen-lock-enabled').check();
    await expect(page.locator('#screen-lock-password')).toHaveJSProperty('required', true);
  } finally { await app.close(); }
});

test('a failed access reload does not advertise the previous temporary account as active', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await openAccessSettings(page, app); await submitVisitor(page);
    await expect(page.locator('#temporary-current')).toContainText('当前有效');
    await page.locator('#access-close').click();
    await page.route('**/api/security', route => route.fulfill({ status: 503, json: { error: '暂不可用' } }), { times: 1 });
    await page.locator('#access-settings-button').click();
    await expect(page.locator('#access-retry')).toBeVisible();
    expect(await page.locator('#temporary-current').textContent()).not.toContain('当前有效');
    await expect(page.locator('#temporary-state')).toHaveText('未读取');
    await page.locator('#access-retry').click();
    await expect(page.locator('#temporary-current')).toContainText('当前有效');
    await expect(page.locator('#temporary-copy')).toBeDisabled();
  } finally { await app.close(); }
});

test('closing access settings retires a pending save before reopening and reading again', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await openAccessSettings(page, app);
    await page.evaluate(() => {
      const original = window.fetch;
      window.saveCount = 0;
      window.fetch = async (url, options) => {
        if (!String(url).endsWith('/api/security/temporary-account')) return original(url, options);
        window.saveCount++;
        const value = await (await original(url, options)).json();
        return new Promise(resolve => { window.finishSave = () => resolve(Response.json(value)); });
      };
    });
    await submitVisitor(page);
    await page.waitForFunction(() => window.finishSave !== undefined);
    await page.locator('#access-close').click();
    await expect(page.locator('#temporary-password')).toHaveValue('');
    await page.locator('#access-settings-button').click();
    await expect(page.locator('#access-dialog')).toBeVisible({ timeout: 1500 });
    await expect(page.locator('#temporary-current')).toContainText('当前有效');
    await page.locator('#temporary-username').fill('newdraft');
    await page.evaluate(() => window.finishSave());
    await expect(page.locator('#temporary-username')).toHaveValue('newdraft');
    await expect(page.locator('#temporary-copy')).toBeDisabled();
    expect(await page.evaluate(() => window.saveCount)).toBe(1);
  } finally { await app.close(); }
});

test('cancelling an unlock frees the reopened dialog even if the transport settles late', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await configure(app); await login(page, app);
    await page.evaluate(() => {
      const original = window.fetch;
      window.pendingClaims = [];
      window.fetch = (url, options) => String(url).endsWith('/api/desktop/claim')
        ? new Promise((_, reject) => window.pendingClaims.push(() => reject(new TypeError('offline'))))
        : original(url, options);
    });
    const password = page.locator('#unlock-password'), submit = page.locator('#unlock-submit');
    await password.fill(pin); await submit.click();
    await page.waitForFunction(() => window.pendingClaims.length === 1);
    await page.locator('#unlock-cancel').click(); await page.locator('#takeover-button').click();
    await expect(password).toHaveValue('');
    await expect(submit).toBeEnabled({ timeout: 1500 });
    await password.fill(pin); await submit.click();
    await page.waitForFunction(() => window.pendingClaims.length === 2);
    await page.evaluate(() => window.pendingClaims[0]());
    await expect(submit).toBeDisabled(); await expect(page.locator('#unlock-error')).toBeEmpty();
    await page.evaluate(() => window.pendingClaims[1]());
    await expect(submit).toBeEnabled(); await expect(page.locator('#unlock-error')).not.toBeEmpty();
    expect(app.vncConnections).toBe(0); expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});
