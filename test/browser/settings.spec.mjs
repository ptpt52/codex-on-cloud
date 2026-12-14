import { openTools, openInput } from './ui.mjs';
import { test, expect } from '@playwright/test';
import { fixture } from '../fixture.mjs';

async function open(page, app, dimensions = '1600 × 1600') {
  await page.goto(app.config.origin);
  await page.getByLabel('密码', { exact: true }).fill(app.config.password);
  await page.getByRole('button', { name: '连接工作空间' }).click();
  await expect(page.locator('#connection-status')).toContainText('桌面在线');
  await openTools(page); await page.locator('#desktop-settings-button').click();
  await expect(page.locator('#settings-current')).toContainText(dimensions);
}

test('save persists pending settings; only explicit confirmed apply restarts and restores once', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await open(page, app);
    await page.locator('#resolution-preset').selectOption('1920x1600');
    await expect(page.locator('#apply-desktop-settings')).toBeDisabled();
    await page.locator('#save-desktop-settings').click();
    await expect(page.locator('#settings-pending')).toContainText('待应用：1920 × 1600');
    await expect(page.locator('#settings-current')).toContainText('1600 × 1600');
    expect(app.managementStats.restarts).toBe(0);
    await page.reload();
    await expect(page.locator('#connection-status')).toContainText('桌面在线');
    await openTools(page); await page.locator('#desktop-settings-button').click();
    await expect(page.locator('#desktop-width')).toHaveValue('1920');
    await expect(page.locator('#terminal-font-size')).toHaveCount(0);
    await expect(page.locator('#settings-recovery')).toContainText('11111111-1111-4111-8111-111111111111');
    await expect(page.locator('#apply-desktop-settings')).toBeDisabled();
    await page.locator('#confirm-desktop-restart').check();
    await page.locator('#apply-desktop-settings').click();
    await expect(page.locator('#desktop-settings-status')).toContainText('已按准确 ID 启动会话恢复', { timeout: 10000 });
    await expect(page.locator('#settings-current')).toContainText('1920 × 1600');
    expect(app.managementStats.restarts).toBe(1); expect(app.managementStats.resumes).toBe(1);
    await page.reload();
    await expect(page.locator('#connection-status')).toContainText('桌面在线');
    await expect(page.frameLocator('#desktop-frame').locator('#screen canvas')).toHaveJSProperty('width', 1920);
    expect(app.managementStats.restarts).toBe(1); expect(app.managementStats.resumes).toBe(1);
    expect(app.inputCalls).toHaveLength(0);
  } finally { await app.close(); }
});

test('shared window controls preserve tasks and browser preferences expose no global font update', async ({ page }) => {
  const app = await fixture({ rfb: true });
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  try {
    await open(page, app);
    await expect(page.locator('#terminal-font-size')).toHaveCount(0);
    await expect(page.locator('#apply-terminal-font')).toHaveCount(0);
    await expect(page.locator('#maximize-terminal')).toBeEnabled();
    await page.locator('#maximize-terminal').click();
    await expect.poll(() => app.managementStats.maximizes).toBe(1);
    const status = page.locator('#desktop-settings-status');
    await expect(status).toHaveText('终端显示已更新');
    await expect(page.locator('#restore-terminal')).toBeEnabled();
    await page.route('**/api/desktop/terminal-display', async route => { await hold; await route.continue(); }, { times: 1 });
    await page.locator('#restore-terminal').click();
    await expect(status).toHaveText('正在调整终端窗口…');
    await expect(page.locator('#restore-terminal')).toBeDisabled();
    release();
    await expect.poll(() => app.managementStats.restores).toBe(1);
    await expect(status).toHaveText('终端显示已更新');
    await expect(page.locator('#restore-terminal')).toBeEnabled();
    await page.route('**/api/desktop/terminal-display', route => route.fulfill({ status: 409, json: { error: '终端窗口暂不可用' } }), { times: 1 });
    await page.locator('#restore-terminal').click();
    await expect(page.locator('#restore-terminal')).toBeEnabled();
    await expect(status).toHaveText('终端窗口暂不可用');
    expect(app.managementStats.fontChanges).toBe(0); expect(app.managementStats.restarts).toBe(0); expect(app.managementStats.resumes).toBe(0);
    expect(app.inputCalls).toHaveLength(0);
    await page.locator('#desktop-width').fill('9999');
    await page.locator('#save-desktop-settings').click();
    expect(app.managementStats.saves).toBe(0);
    expect(await page.locator('#desktop-width').evaluate(input => input.validity.rangeOverflow)).toBe(true);
    await page.locator('#close-desktop-settings').click();
    await expect(page.locator('#desktop-settings-dialog')).not.toBeVisible();
  } finally { release(); await app.close(); }
});

test('saved in-range resolution applies exact pixels without restart, reconnect or input and persists as the fixed target', async ({ page }) => {
  const app = await fixture({ rfb: true, viewport: true, rfbSize: { width: 1600, height: 3200 } });
  let connections = 0, liveRequests = 0;
  page.on('websocket', () => connections++);
  page.on('request', request => { if (request.url().endsWith('/api/desktop/resolution')) liveRequests++; });
  try {
    await page.goto(app.config.origin); await page.getByLabel('密码', { exact: true }).fill(app.config.password);
    await page.getByRole('button', { name: '连接工作空间' }).click();
    await expect(page.locator('#connection-status')).toContainText('桌面在线');
    await openInput(page); await page.locator('#mobile-input').fill('手动应用后保留草稿');
    await openTools(page); await page.locator('#desktop-settings-button').click();
    await expect(page.locator('#settings-current')).toContainText('1600 × 3200');
    await page.locator('#desktop-width').fill('1366'); await page.locator('#desktop-height').fill('777');
    await page.locator('#save-desktop-settings').click();
    await expect(page.locator('#settings-pending')).toContainText('可立即生效');
    await expect(page.locator('#settings-current')).toContainText('1600 × 3200');
    await expect(page.locator('#desktop-restart-notice')).toBeHidden();
    await expect(page.locator('#apply-desktop-settings')).toHaveText('立即应用分辨率');
    await expect(page.locator('#apply-desktop-settings')).toBeEnabled();
    await page.locator('#apply-desktop-settings').click();
    await expect(page.locator('#desktop-settings-status')).toContainText('当前任务保留');
    await expect(page.locator('#settings-current')).toContainText('1366 × 777');
    await expect(page.frameLocator('#desktop-frame').locator('#screen canvas')).toHaveJSProperty('width', 1366);
    await expect(page.frameLocator('#desktop-frame').locator('#screen canvas')).toHaveJSProperty('height', 777);
    await expect(page.locator('#apply-desktop-settings')).toBeDisabled();
    await page.locator('#close-desktop-settings').click(); await page.waitForTimeout(4500);
    expect(connections).toBe(1); expect(liveRequests).toBe(1); expect(app.managementStats.viewportResizes).toBe(1);
    await page.reload(); await expect(page.locator('#connection-status')).toContainText('桌面在线');
    await expect(page.frameLocator('#desktop-frame').locator('#screen canvas')).toHaveJSProperty('width', 1366);
    await expect(page.locator('#mobile-input')).toHaveValue('手动应用后保留草稿');
    expect(liveRequests).toBe(1); expect(app.managementStats.restarts).toBe(0); expect(app.managementStats.resumes).toBe(0); expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('oversized saved resolution requires explicit restart confirmation and never resizes automatically', async ({ page }) => {
  const app = await fixture({ rfb: true, viewport: true, rfbSize: { width: 1600, height: 3200 } });
  let entered, release;
  const started = new Promise(resolve => { entered = resolve; }), hold = new Promise(resolve => { release = resolve; });
  await page.route('**/api/desktop/settings', async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch(); entered(); await hold; await route.fulfill({ response });
  });
  try {
    await page.goto(app.config.origin); await page.getByLabel('密码', { exact: true }).fill(app.config.password);
    await page.getByRole('button', { name: '连接工作空间' }).click(); await expect(page.locator('#connection-status')).toContainText('桌面在线');
    await openTools(page); await page.locator('#desktop-settings-button').click();
    await started;
    for (const id of ['resolution-preset', 'desktop-width', 'desktop-height', 'save-desktop-settings', 'apply-desktop-settings']) await expect(page.locator(`#${id}`)).toBeDisabled();
    expect(app.managementStats.saves).toBe(0);
    release();
    await page.locator('#desktop-width').fill('1920'); await page.locator('#save-desktop-settings').click();
    await expect(page.locator('#settings-pending')).toContainText('需确认重启');
    await expect(page.locator('#desktop-width')).toHaveValue('1920');
    expect(app.managementStats.saves).toBe(1);
    await expect(page.locator('#desktop-restart-notice')).toBeVisible();
    await expect(page.locator('#apply-desktop-settings')).toBeDisabled();
    await page.waitForTimeout(1500);
    expect(app.managementStats.restarts).toBe(0); expect(app.managementStats.viewportResizes).toBe(0);
    await page.locator('#confirm-desktop-restart').check(); await expect(page.locator('#apply-desktop-settings')).toBeEnabled();
    expect(app.inputCalls).toEqual([]);
  } finally { release(); await app.close(); }
});

test('refresh locks settings fields while reading and preserves edits already made', async ({ page }) => {
  const app = await fixture({ rfb: true });
  let entered, release, reads = 0;
  const started = new Promise(resolve => { entered = resolve; }), hold = new Promise(resolve => { release = resolve; });
  try {
    await open(page, app);
    await page.locator('#desktop-width').fill('1920');
    await page.route('**/api/desktop/settings', async route => {
      if (route.request().method() !== 'GET') return route.continue();
      reads++;
      const response = await route.fetch(); entered(); await hold; await route.fulfill({ response });
    });
    const refresh = page.locator('#refresh-desktop-settings');
    await refresh.press('Enter'); await started;
    await expect(refresh).toHaveText('正在刷新…');
    await expect(refresh).toBeDisabled();
    await expect(refresh).toBeFocused();
    for (let n = 0; n < 3; n++) await refresh.dispatchEvent('click');
    for (const id of ['resolution-preset', 'desktop-width', 'desktop-height', 'save-desktop-settings']) await expect(page.locator(`#${id}`)).toBeDisabled();
    release();
    await expect(refresh).toBeEnabled();
    await expect(refresh).toBeFocused();
    await expect(page.locator('#save-desktop-settings')).toBeEnabled();
    await expect(page.locator('#desktop-width')).toHaveValue('1920');
    expect(reads).toBe(1);
    expect(app.managementStats.saves).toBe(0);
    await page.locator('#save-desktop-settings').click();
    await expect(page.locator('#settings-pending')).toContainText('待应用：1920 × 1600');
    await expect(page.locator('#desktop-width')).toHaveValue('1920');
    expect(app.managementStats.saves).toBe(1); expect(app.managementStats.restarts).toBe(0); expect(app.inputCalls).toEqual([]);
  } finally { release(); await app.close(); }
});

test('lost live-apply response never repeats the action or falls back to restarting', async ({ page }) => {
  const app = await fixture({ rfb: true, viewport: true, rfbSize: { width: 1600, height: 3200 } }); let requests = 0;
  await page.route('**/api/desktop/resolution', async route => { requests++; await route.fetch(); await route.abort('connectionclosed'); });
  try {
    await page.goto(app.config.origin); await page.getByLabel('密码', { exact: true }).fill(app.config.password);
    await page.getByRole('button', { name: '连接工作空间' }).click(); await expect(page.locator('#connection-status')).toContainText('桌面在线');
    await openTools(page); await page.locator('#desktop-settings-button').click();
    await page.locator('#desktop-width').fill('1366'); await page.locator('#desktop-height').fill('777');
    await page.locator('#save-desktop-settings').click(); await expect(page.locator('#apply-desktop-settings')).toBeEnabled();
    await page.locator('#apply-desktop-settings').click();
    await expect(page.locator('#desktop-settings-status')).toContainText('结果未确认');
    await expect(page.locator('#settings-current')).toContainText('1366 × 777');
    await page.waitForTimeout(4500);
    expect(requests).toBe(1); expect(app.managementStats.viewportResizes).toBe(1); expect(app.managementStats.restarts).toBe(0); expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

for (const failure of ['http', 'timeout']) test(`a ${failure} settings refresh failure stays visible over a completed job until a successful retry`, async ({ page }) => {
  const app = await fixture({ rfb: true });
  let failRead = true, entered, release;
  const started = new Promise(resolve => { entered = resolve; }), hold = new Promise(resolve => { release = resolve; });
  try {
    await open(page, app);
    await page.locator('#maximize-terminal').click();
    await expect(page.locator('#desktop-settings-status')).toHaveText('终端显示已更新');
    await expect(page.locator('#maximize-terminal')).toBeEnabled();
    await page.clock.install();
    await page.route('**/api/desktop/settings', async route => {
      if (route.request().method() !== 'GET' || !failRead) return route.continue();
      entered();
      if (failure === 'http') return route.fulfill({ status: 503, json: { error: '设置读取暂不可用' } });
      await hold;
      await route.abort().catch(() => {}); // The browser may have already aborted on its deadline.
    });
    await page.locator('#refresh-desktop-settings').click(); await started;
    if (failure === 'timeout') {
      await expect(page.locator('#desktop-width')).toBeDisabled();
      await page.clock.fastForward(8001);
    }
    const expected = failure === 'http' ? '设置读取暂不可用' : '读取设置超时，请手动刷新';
    await expect(page.locator('#desktop-settings-status')).toHaveText(expected);
    await page.clock.fastForward(5000); // The ordinary connection poll also renders settings.
    await expect(page.locator('#desktop-settings-status')).toHaveText(expected);
    failRead = false; release();
    await page.locator('#refresh-desktop-settings').click();
    await expect(page.locator('#desktop-settings-status')).toHaveText('终端显示已更新');
    await expect(page.locator('#desktop-width')).toBeEnabled();
    expect(app.managementStats.saves).toBe(0); expect(app.managementStats.maximizes).toBe(1);
    expect(app.managementStats.restarts).toBe(0); expect(app.inputCalls).toEqual([]);
  } finally { release(); await app.close(); }
});

test('a malformed desktop settings refresh preserves the last display and unsaved dimensions', async ({ page }) => {
  const app = await fixture({ rfb: true }), errors = [];
  page.on('pageerror', error => errors.push(error.name));
  try {
    await open(page, app);
    await page.locator('#resolution-preset').selectOption('1920x1600');
    await page.route('**/api/desktop/settings', route => route.fulfill({ json: { busy: false } }), { times: 1 });
    await page.locator('#refresh-desktop-settings').click();
    await expect(page.locator('#desktop-settings-status')).toContainText('设置响应不完整', { timeout: 1800 });
    await expect(page.locator('#settings-current')).toContainText('1600 × 1600');
    await expect(page.locator('#desktop-width')).toHaveValue('1920');
    await expect(page.locator('#save-desktop-settings')).toBeDisabled();
    await page.locator('#refresh-desktop-settings').click();
    await expect(page.locator('#save-desktop-settings')).toBeEnabled();
    await expect(page.locator('#desktop-width')).toHaveValue('1920');
    expect(errors).toEqual([]);
    expect(app.managementStats.saves).toBe(0); expect(app.managementStats.restarts).toBe(0);
  } finally { await app.close(); }
});

for (const committed of [false, true]) test(`uncertain settings saves retain manual dimensions without replay (committed=${committed})`, async ({ page }) => {
  const app = await fixture({ rfb: true });
  let writes = 0;
  try {
    await open(page, app);
    await page.route('**/api/desktop/settings', async route => {
      if (route.request().method() !== 'POST') return route.continue();
      writes++;
      if (committed) {
        const response = await route.fetch(), json = await response.json();
        json.saved.width = 1600;
        return route.fulfill({ response, json });
      }
      return route.fulfill({ json: {} });
    });
    await page.locator('#desktop-width').fill('1920');
    await page.locator('#save-desktop-settings').click();
    await expect(page.locator('#desktop-settings-status')).toContainText('保存结果未确认', { timeout: 2200 });
    await expect(page.locator('#desktop-width')).toHaveValue('1920');
    await expect(page.locator('#save-desktop-settings')).toBeDisabled();
    await expect(page.locator('#apply-desktop-settings')).toBeDisabled();
    await page.locator('#refresh-desktop-settings').click();
    await expect(page.locator('#desktop-width')).toBeEnabled();
    await expect(page.locator('#desktop-width')).toHaveValue('1920');
    if (committed) await expect(page.locator('#settings-pending')).toContainText('待应用：1920 × 1600');
    else await expect(page.locator('#save-desktop-settings')).toBeEnabled();
    expect(writes).toBe(1); expect(app.managementStats.saves).toBe(Number(committed));
    expect(app.managementStats.restarts).toBe(0); expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('terminal window actions preserve unsaved resolution edits', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await open(page, app);
    await page.locator('#desktop-width').fill('1920');
    await page.locator('#desktop-height').fill('1080');
    for (const button of ['maximize-terminal', 'restore-terminal']) {
      await page.locator('#' + button).click();
      await expect(page.locator('#desktop-settings-status')).toHaveText('终端显示已更新');
      await expect(page.locator('#' + button)).toBeEnabled();
      expect(await page.locator('#desktop-width').inputValue()).toBe('1920');
      expect(await page.locator('#desktop-height').inputValue()).toBe('1080');
      await expect(page.locator('#save-desktop-settings')).toBeEnabled();
    }
    expect(app.managementStats).toMatchObject({ saves: 0, restarts: 0, maximizes: 1, restores: 1 });
  } finally { await app.close(); }
});

for (const action of ['terminal-display', 'apply']) test('missing desktop job acknowledgement for ' + action + ' blocks repeat until refresh', async ({ page }) => {
  const app = await fixture({ rfb: true });
  let writes = 0;
  try {
    await open(page, app);
    const restart = action === 'apply';
    if (restart) {
      await page.locator('#resolution-preset').selectOption('1920x1600');
      await page.locator('#save-desktop-settings').click();
      await page.locator('#confirm-desktop-restart').check();
    }
    await page.route('**/api/desktop/' + action, route => { writes++; return route.fulfill({ json: {} }); });
    await page.locator(restart ? '#apply-desktop-settings' : '#maximize-terminal').click();
    await expect(page.locator('#desktop-settings-status')).toContainText('结果未确认', { timeout: 2000 });
    await expect(page.locator('#confirm-desktop-restart')).not.toBeChecked();
    await expect(page.locator('#maximize-terminal')).toBeDisabled();
    await page.locator('#refresh-desktop-settings').click();
    await expect(page.locator('#maximize-terminal')).toBeEnabled();
    await expect(page.locator('#apply-desktop-settings')).toBeDisabled();
    expect(writes).toBe(1);
    expect(app.managementStats.restarts).toBe(0);
  } finally { await app.close(); }
});

test('wrong live dimensions cannot confirm an application just because the old canvas matches', async ({ page }) => {
  const app = await fixture({ rfb: true, viewport: true, rfbSize: { width: 1600, height: 3200 } });
  let writes = 0;
  try {
    await open(page, app, '1600 × 3200');
    await page.locator('#desktop-height').fill('1200');
    await page.locator('#save-desktop-settings').click();
    await page.route('**/api/desktop/resolution', route => {
      writes++;
      const actual = { width: 1600, height: 3200 };
      return route.fulfill({ json: { actual, fixed: actual, maximum: actual } });
    });
    await page.locator('#apply-desktop-settings').click();
    await expect(page.locator('#desktop-settings-status')).toContainText('结果未确认', { timeout: 5500 });
    await expect(page.locator('#settings-current')).toContainText('1600 × 3200');
    await expect(page.locator('#settings-pending')).toContainText('待应用：1600 × 1200');
    expect(writes).toBe(1);
    expect(app.managementStats).toMatchObject({ restarts: 0, viewportResizes: 0 });
  } finally { await app.close(); }
});

test('a failed resize reconciliation keeps writes disabled until settings can be read', async ({ page }) => {
  const app = await fixture({ rfb: true, viewport: true, rfbSize: { width: 1600, height: 3200 } });
  let writes = 0;
  try {
    await open(page, app, '1600 × 3200');
    await page.locator('#desktop-height').fill('1200');
    await page.locator('#save-desktop-settings').click();
    await expect(page.locator('#apply-desktop-settings')).toBeEnabled();
    await page.route('**/api/desktop/resolution', route => { writes++; return route.fulfill({ status: 409, json: { error: '设置已变化' } }); });
    await page.route('**/api/desktop/settings', route => route.fulfill({ status: 503, json: { error: '读取失败' } }), { times: 1 });
    await page.locator('#apply-desktop-settings').click();
    await expect(page.locator('#desktop-settings-status')).toContainText('设置已变化');
    await expect(page.locator('#desktop-settings-status')).toContainText('读取失败', { timeout: 1800 });
    await expect(page.locator('#apply-desktop-settings')).toBeDisabled();
    await page.locator('#refresh-desktop-settings').click();
    await expect(page.locator('#apply-desktop-settings')).toBeEnabled();
    expect(writes).toBe(1);
  } finally { await app.close(); }
});

test('a rapid settings reopen replaces the previous read and unlocks the new form', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await open(page, app);
    await page.locator('#desktop-width').fill('1500');
    const reads = await page.evaluate(async () => {
      const original = window.fetch.bind(window), pending = [];
      window.fetch = (url, options) => {
        if (url !== '/api/desktop/settings') return original(url, options);
        return new Promise((resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
          pending.push(options.signal);
          window.finishRead = () => resolve(original(url, options));
        });
      };
      const closed = new Promise(resolve => document.getElementById('desktop-settings-dialog').addEventListener('close', resolve, { once: true }));
      document.getElementById('refresh-desktop-settings').click();
      document.getElementById('close-desktop-settings').click();
      document.getElementById('desktop-settings-button').click();
      await closed;
      return pending.map(signal => signal.aborted);
    });
    expect(reads).toEqual([true, false]);
    await page.evaluate(() => window.finishRead());
    await expect(page.locator('#desktop-width')).toBeEnabled();
    await expect(page.locator('#desktop-width')).toHaveValue('1600');
    expect(app.managementStats.restarts).toBe(0);
  } finally { await app.close(); }
});

test('signing out clears the desktop settings snapshot and recovery details before a new login', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await open(page, app);
    const recovery = page.locator('#settings-recovery'), width = page.locator('#desktop-width');
    await expect(recovery).not.toBeEmpty(); await width.fill('1700');
    await page.locator('#close-desktop-settings').click();
    if (await page.locator('#workspace-tools').isVisible()) await page.locator('#close-controls-button').click();
    await page.locator('#logout-button').click(); await page.locator('#accept-confirmation').click();
    await expect(page.locator('#login-view')).toBeVisible();
    expect(await recovery.textContent()).toBe('');
    await expect(width).toHaveValue('');
    await page.route('**/api/desktop/settings', route => route.fulfill({ status: 503, json: { error: '设置暂不可用' } }));
    await page.locator('#password').fill(app.config.password); await page.locator('#login-button').click();
    await expect(page.locator('#connection-status')).toContainText('桌面在线');
    await openTools(page); await page.locator('#desktop-settings-button').click();
    await expect(page.locator('#desktop-settings-status')).toContainText('设置暂不可用');
    await expect(recovery).toBeEmpty(); await expect(width).toHaveValue('');
    await expect(page.locator('#settings-current')).not.toContainText('1600');
  } finally { await app.close(); }
});

test('a desktop save from a previous login cannot lock or replace the new form', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await open(page, app);
    await page.evaluate(() => {
      const original = window.fetch.bind(window);
      window.fetch = async (url, options) => {
        if (url !== '/api/desktop/settings' || options.method !== 'POST') return original(url, options);
        window.fetch = original;
        const reply = await original(url, options);
        const value = await reply.json();
        window.oldSave = options.signal;
        return new Promise(resolve => { window.releaseSave = () => resolve(Response.json(value)); });
      };
    });
    const width = page.locator('#desktop-width');
    await width.fill('1700'); await page.locator('#save-desktop-settings').click();
    await page.waitForFunction(() => !!window.releaseSave);
    await page.locator('#close-desktop-settings').click();
    if (await page.locator('#workspace-tools').isVisible()) await page.locator('#close-controls-button').click();
    await page.locator('#logout-button').click(); await page.locator('#accept-confirmation').click();
    await expect(page.locator('#login-view')).toBeVisible();
    await page.locator('#password').fill(app.config.password); await page.locator('#login-button').click();
    await expect(page.locator('#connection-status')).toContainText('桌面在线');
    await openTools(page); await page.locator('#desktop-settings-button').click();
    await expect(width).toHaveValue('1700');
    expect(await width.isEnabled()).toBe(true);
    expect(await page.evaluate(() => window.oldSave.aborted)).toBe(true);
    await width.fill('1800');
    await page.evaluate(async () => { window.releaseSave(); await new Promise(resolve => requestAnimationFrame(resolve)); });
    await expect(page.locator('#refresh-desktop-settings')).toBeEnabled();
    await expect(width).toHaveValue('1800');
    await expect(page.locator('#desktop-settings-status')).not.toContainText('已保存');
    expect(app.managementStats.restarts).toBe(0);
  } finally { await app.close(); }
});
