import { test, expect } from '@playwright/test';
import { fixture } from '../fixture.mjs';
import { login, open, choose, discard } from './forward-support.mjs';

test('one connection type selector preserves Web and HTTPS semantics on custom ports in both directions', async ({ page }) => {
  const app = await fixture({ rfb: true, forwardPorts: '*' });
  try {
    await login(page, app); await open(page);
    await expect(page.locator('#forward-port-preset')).toHaveCount(0);
    for (const [direction, protocol, port] of [['forward', 'http', '80'], ['reverse', 'https', '443']]) {
      const name = direction === 'forward' ? 'Web 服务' : 'HTTPS 服务';
      await page.locator('#forward-rule-add').click(); await page.locator('#forward-rule-name').fill(name);
      await page.locator('#forward-direction').selectOption(direction);
      const local = await page.locator('#forward-local').inputValue();
      await page.locator('#forward-protocol').selectOption(protocol);
      await expect(page.locator('#forward-target')).toHaveValue(port); await expect(page.locator('#forward-local')).toHaveValue(local);
      await expect(page.locator('#forward-rule-preview')).toContainText('127.0.0.1:' + port);
      await expect(page.locator('#forward-protocol')).toHaveValue(protocol);
      if (direction === 'forward') await expect(page.locator('#forward-protocol option[value="serial"]')).toHaveJSProperty('disabled', true);
      await page.locator('#forward-create').click(); await expect(page.locator('#forward-rule-dialog')).not.toBeVisible();
      const row = page.locator('#forward-agent-rules article').filter({ hasText: name });
      await row.getByRole('button', { name: '编辑规则', exact: true }).click();
      await expect(page.locator('#forward-direction')).toHaveValue(direction);
      await expect(page.locator('#forward-protocol')).toHaveValue(protocol); await expect(page.locator('#forward-target')).toHaveValue(port);
      const custom = direction === 'forward' ? '8080' : '8443';
      await page.locator('#forward-target').fill(custom); await expect(page.locator('#forward-protocol')).toHaveValue(protocol);
      await page.locator('#forward-create').click(); await expect(page.locator('#forward-rule-dialog')).not.toBeVisible();
      await row.getByRole('button', { name: '编辑规则', exact: true }).click();
      await expect(page.locator('#forward-target')).toHaveValue(custom); await expect(page.locator('#forward-protocol')).toHaveValue(protocol);
      if (direction === 'reverse') {
        await page.locator('#forward-protocol').selectOption('serial');
        await expect(page.locator('#forward-target')).toBeHidden(); await expect(page.locator('#forward-target')).toBeDisabled();
        await page.locator('#forward-protocol').selectOption('tcp'); await expect(page.locator('#forward-target')).toHaveValue(custom);
      }
      await discard(page);
    }
    expect(app.inputCalls).toEqual([]); expect(app.managementStats.restarts).toBe(0);
  } finally { await app.close(); }
});

test('new rules choose unused scoped listeners and editable names while manual choices and saved edits stay intact', async ({ page }) => {
  const app = await fixture({ rfb: true, forwardPorts: '*' });
  const start = () => page.locator('#forward-rule-add').click();
  const save = async () => { await page.locator('#forward-create').click(); await expect(page.locator('#forward-rule-dialog')).not.toBeVisible(); };
  try {
    await login(page, app); await open(page);
    await start(); await expect(page.locator('#forward-local')).toHaveValue('22001');
    await expect(page.locator('#forward-rule-name')).toHaveValue('助手1 SSH 22001'); await save();
    await start(); await expect(page.locator('#forward-local')).toHaveValue('22002');
    await page.locator('#forward-direction').selectOption('forward'); await expect(page.locator('#forward-local')).toHaveValue('2222');
    await expect(page.locator('#forward-rule-name')).toHaveValue('助手1 SSH 2222'); await save();
    await choose(page, 2); await start(); await expect(page.locator('#forward-local')).toHaveValue('22002');
    await expect(page.locator('#forward-rule-name')).toHaveValue('助手2 SSH 22002'); await save();
    await start(); await expect(page.locator('#forward-local')).toHaveValue('22003');
    await page.locator('#forward-direction').selectOption('forward'); await expect(page.locator('#forward-local')).toHaveValue('2222'); await save();
    await choose(page, 1);
    const first = page.locator('#forward-agent-rules article').filter({ hasText: '助手1 SSH 22001' });
    await first.getByRole('button', { name: '停用规则', exact: true }).click(); await page.locator('#forward-agent-confirm-accept').click();
    await expect(first).toContainText('已停用');
    await start(); await expect(page.locator('#forward-local')).toHaveValue('22003');
    await page.locator('#forward-local').fill('34567'); await expect(page.locator('#forward-rule-name')).toHaveValue('助手1 SSH 34567');
    await page.locator('#forward-rule-name').fill('我的规则'); await page.locator('#forward-protocol').selectOption('https');
    await expect(page.locator('#forward-target')).toHaveValue('443'); await page.locator('#forward-target').fill('8443');
    await page.locator('#forward-direction').selectOption('forward'); await page.locator('#forward-direction').selectOption('reverse');
    await expect(page.locator('#forward-local')).toHaveValue('34567'); await expect(page.locator('#forward-rule-name')).toHaveValue('我的规则');
    await save();
    const custom = page.locator('#forward-agent-rules article').filter({ hasText: '我的规则' });
    await custom.getByRole('button', { name: '编辑规则', exact: true }).click();
    await expect(page.locator('#forward-local')).toHaveValue('34567'); await expect(page.locator('#forward-rule-name')).toHaveValue('我的规则');
    await expect(page.locator('#forward-protocol')).toHaveValue('https'); await expect(page.locator('#forward-target')).toHaveValue('8443');
    await discard(page); expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('a lost save reply preserves the submitted automatic port and name instead of preparing a second rule', async ({ page }) => {
  const app = await fixture({ rfb: true, forwardPorts: '*' }); let saves = 0;
  try {
    await page.route('**/api/forward/agents/rule', async route => { saves++; await route.fetch(); await route.abort(); });
    await login(page, app); await open(page); await page.locator('#forward-rule-add').click();
    const port = await page.locator('#forward-local').inputValue(), name = await page.locator('#forward-rule-name').inputValue();
    await page.locator('#forward-create').click(); await expect(page.locator('#forward-rule-error')).toContainText('结果未确认');
    await expect(page.locator('#forward-agent-rules article')).toHaveCount(1);
    await expect(page.locator('#forward-local')).toHaveValue(port); await expect(page.locator('#forward-rule-name')).toHaveValue(name);
    expect(saves).toBe(1); await discard(page);
  } finally { await app.close(); }
});

test('automatic listeners skip node management ports delivered by the actual policy API', async ({ page }) => {
  const app = await fixture({ rfb: true, forwardPorts: '*' });
  app.config.tunnelMetricsPort = 22001;
  try {
    await login(page, app); await open(page); await page.locator('#forward-rule-add').click();
    await expect(page.locator('#forward-create')).toBeEnabled();
    await expect(page.locator('#forward-local')).toHaveValue('22002');
    await expect(page.locator('#forward-rule-name')).toHaveValue('助手1 SSH 22002');
    await discard(page); expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('daily actions stay in the first viewport while installation and advanced information are collapsed', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await login(page, app); await open(page);
    await expect(page.locator('#forward-download-section')).not.toHaveAttribute('open', '');
    for (const id of ['forward-agent-bar', 'forward-agent-key-copy', 'forward-rule-add']) await expect(page.locator('#' + id)).toBeInViewport();
    expect(await page.locator('#forward-dialog').evaluate(n => n.scrollWidth <= n.clientWidth + 1)).toBe(true);
    await page.locator('#forward-rule-add').click();
    await expect(page.locator('#forward-direction')).toHaveValue('reverse');
    await expect(page.locator('#forward-direction option').first()).toHaveAttribute('value', 'reverse');
    await expect(page.locator('#forward-local')).toHaveValue('22001');
    await expect(page.locator('#forward-target-label')).toHaveText('目标 IP（助手侧）');
    await page.locator('#forward-direction').selectOption('forward'); await expect(page.locator('#forward-local')).toHaveValue('2222');
    await page.locator('#forward-direction').selectOption('reverse'); await expect(page.locator('#forward-local')).toHaveValue('22001');
    await page.locator('#forward-local').fill('34567'); await page.locator('#forward-direction').selectOption('forward');
    await expect(page.locator('#forward-local')).toHaveValue('34567');
    await page.locator('#forward-direction').selectOption('reverse'); await expect(page.locator('#forward-local')).toHaveValue('34567');
    await page.locator('#forward-local').fill('22001');
    await expect(page.locator('#forward-rule-advanced')).not.toHaveAttribute('open', '');
    await expect(page.locator('#forward-create')).toHaveText('保存规则');
    await expect(page.locator('#forward-rule-effect')).toContainText('助手当前离线');
    await expect(page.locator('#forward-create')).toBeInViewport();
    await page.locator('#forward-direction').selectOption('reverse'); await page.locator('#forward-protocol').selectOption('serial');
    await expect(page.locator('#forward-create')).toBeInViewport();
    await expect(page.locator('#forward-rule-preview')).toContainText('节点主机 127.0.0.1:22001');
    await page.locator('#forward-serial-path').fill('COM8');
    await expect(page.locator('#forward-rule-preview')).toContainText('助手侧串口（助手1） COM8 @ 115200');
    await discard(page); expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('Escape and close preserve dirty input until explicit discard without submitting a rule', async ({ page }) => {
  const app = await fixture({ rfb: true }); let writes = 0;
  try {
    page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/forward/agents/rule')) writes++; });
    await login(page, app); await open(page); await page.locator('#forward-rule-add').click();
    await page.locator('#forward-rule-name').fill('保留的草稿'); await page.keyboard.press('Escape');
    await expect(page.locator('#forward-agent-confirm')).toBeVisible(); await expect(page.locator('#forward-agent-confirm-cancel')).toBeFocused();
    await page.keyboard.press('Enter'); await expect(page.locator('#forward-agent-confirm')).not.toBeVisible();
    await expect(page.locator('#forward-rule-name')).toHaveValue('保留的草稿');
    await page.locator('#forward-rule-close').click(); await expect(page.locator('#forward-agent-confirm-accept')).toHaveText('放弃填写');
    await page.keyboard.press('Tab'); await expect(page.locator('#forward-agent-confirm-accept')).toBeFocused();
    await page.keyboard.press('Enter'); await expect(page.locator('#forward-rule-dialog')).not.toBeVisible();
    expect(writes).toBe(0); await expect(page.locator('#forward-agent-rules article')).toHaveCount(0);
    await page.locator('#forward-rule-add').click(); await expect(page.locator('#forward-rule-name')).toHaveValue('助手1 SSH 22001');
    await page.locator('#forward-direction').selectOption('forward'); await page.locator('#forward-direction').selectOption('reverse');
    await page.locator('#forward-protocol').selectOption('serial'); await page.locator('#forward-protocol').selectOption('ssh');
    await page.keyboard.press('Escape'); await expect(page.locator('#forward-rule-dialog')).not.toBeVisible();
  } finally { await app.close(); }
});

test('hiding the page clears the key but preserves input while takeover still clears the editor', async ({ page, context }) => {
  const app = await fixture({ rfb: true }); let writes = 0;
  try {
    page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/forward/agents/rule')) writes++; });
    await login(page, app); await open(page); const a = await choose(page, 1); await page.locator('#forward-rule-add').click();
    await page.locator('#forward-rule-name').fill('切换窗口保留');
    await page.evaluate(() => { window.auditHidden = true; Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.auditHidden }); document.dispatchEvent(new Event('visibilitychange')); });
    await expect(page.locator('#forward-agent-key')).toHaveValue(''); await expect(page.locator('#forward-rule-name')).toHaveValue('切换窗口保留');
    await page.evaluate(() => { window.auditHidden = false; document.dispatchEvent(new Event('visibilitychange')); });
    await expect(page.locator('#forward-agent-key')).toHaveValue(a.key); await expect(page.locator('#forward-rule-name')).toHaveValue('切换窗口保留');
    const other = await context.newPage(); await other.goto(app.config.origin); await expect(other.locator('#connection-status')).toContainText('在线');
    await expect(page.locator('#forward-rule-dialog')).not.toBeVisible(); await expect(page.locator('#forward-rule-name')).toHaveValue('');
    await expect(page.locator('#forward-agent-key')).toHaveValue(''); expect(writes).toBe(0); await other.close();
  } finally { await app.close(); }
});

test('short rule editors keep focused fields clear of the save actions', async ({ page }) => {
  const app = await fixture({ rfb: true, forwardPorts: '*' });
  try {
    await page.setViewportSize({ width: 390, height: 520 });
    await login(page, app); await open(page); await page.locator('#forward-rule-add').click();
    for (const id of ['forward-target', 'forward-rule-name', 'forward-host']) {
      const field = page.locator('#' + id); await field.focus(); await expect(field).toBeFocused();
      await expect.poll(() => field.evaluate(input => {
        const label = input.closest('label').getBoundingClientRect();
        const port = input.form.getBoundingClientRect();
        const actions = document.querySelector('.forward-rule-footer').getBoundingClientRect();
        return Math.min(label.top - port.top, Math.min(port.bottom, actions.top) - label.bottom);
      })).toBeGreaterThanOrEqual(2);
      await expect(page.locator('#forward-create')).toBeInViewport({ ratio: 1 });
    }
    await page.locator('#forward-rule-name').fill('确认后保存');
    await page.locator('#forward-host').press('Enter');
    await expect(page.locator('#forward-rule-dialog')).toBeHidden();
    await expect(page.locator('#forward-agent-rules article')).toContainText('确认后保存');
  } finally { await app.close(); }
});

for (const issue of ['an incomplete rule acknowledgement', 'a changed rule target']) test(issue + ' keeps the submitted editor open without repeating the write', async ({ page }) => {
  const app = await fixture({ rfb: true, forwardPorts: '*' }); let writes = 0;
  try {
    await page.route('**/api/forward/agents/rule', async route => {
      writes++;
      const response = await route.fetch();
      const json = issue === 'a changed rule target' ? await response.json() : {};
      if (json.config) json.config.targetPort = 23;
      await route.fulfill({ response, json });
    });
    await login(page, app); await open(page);
    await page.locator('#forward-rule-add').click();
    await page.locator('#forward-rule-name').fill('需要核对');
    await page.locator('#forward-target').fill('22');
    await page.locator('#forward-create').click();
    await expect(page.locator('#forward-agent-rules')).toContainText('需要核对');
    await expect(page.locator('#forward-rule-dialog')).toBeVisible();
    await expect(page.locator('#forward-rule-error')).toContainText('结果未确认');
    await expect(page.locator('#forward-rule-name')).toHaveValue('需要核对');
    await expect(page.locator('#forward-target')).toHaveValue('22');
    expect(writes).toBe(1);
  } finally { await app.close(); }
});

test('a malformed port policy leaves the rule draft usable and recovers on refresh', async ({ page }) => {
  const app = await fixture({ rfb: true, forwardPorts: '*' }), errors = [];
  page.on('pageerror', error => errors.push(error.name));
  app.config.tunnelMetricsPort = 22001;
  try {
    await login(page, app); await open(page);
    await page.locator('#forward-rule-add').click();
    await expect(page.locator('#forward-create')).toBeEnabled();
    await page.locator('#forward-rule-name').fill('手动名称');
    await page.route('**/api/forward', async route => {
      const response = await route.fetch(), json = await response.json();
      json.reservedPorts = {};
      await route.fulfill({ response, json });
    });
    await expect(page.locator('#forward-status')).toContainText('端口策略无效', { timeout: 6500 });
    await expect(page.locator('#forward-create')).toBeDisabled();
    await page.unroute('**/api/forward');
    await expect(page.locator('#forward-create')).toBeEnabled({ timeout: 7000 });
    await expect(page.locator('#forward-rule-name')).toHaveValue('手动名称');
    await expect(page.locator('#forward-local')).toHaveValue('22002');
    expect(errors).toEqual([]);
  } finally { await page.unrouteAll({ behavior: 'wait' }); await app.close(); }
});

test('a port policy timeout reports the failure and a fresh read restores saving', async ({ page }) => {
  const app = await fixture({ rfb: true, forwardPorts: '*' });
  try {
    await login(page, app);
    await page.clock.install();
    await page.evaluate(() => {
      const original = window.fetch.bind(window);
      window.fetch = (url, options) => {
        if (url !== '/api/forward') return original(url, options);
        window.fetch = original;
        return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
      };
    });
    await open(page);
    // Keep the three-second retry from racing a slow click while the timeout is on screen.
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 8100));
    await expect(page.locator('#forward-status')).toContainText('超时', { timeout: 1500 });
    await page.locator('#forward-rule-add').click();
    await expect(page.locator('#forward-create')).toBeDisabled();
    await page.clock.fastForward(3100);
    await expect(page.locator('#forward-create')).toBeEnabled();
    await expect(page.locator('#forward-status')).toHaveText('');
  } finally { await app.close(); }
});

test('a helper protocol mismatch invalidates the old port policy without losing the draft', async ({ page }) => {
  const app = await fixture({ rfb: true, forwardPorts: '*' });
  try {
    await login(page, app); await open(page);
    await page.locator('#forward-rule-add').click();
    await expect(page.locator('#forward-create')).toBeEnabled();
    await page.locator('#forward-rule-name').fill('保留此名称');
    await page.route('**/api/forward', route => route.fulfill({ json: { managedHelpersProtocol: 1 } }));
    await expect(page.locator('#forward-status')).toContainText('版本不匹配', { timeout: 6500 });
    expect(await page.locator('#forward-create').isEnabled()).toBe(false);
    await page.unroute('**/api/forward');
    await expect(page.locator('#forward-create')).toBeEnabled({ timeout: 6500 });
    await expect(page.locator('#forward-rule-name')).toHaveValue('保留此名称');
  } finally { await app.close(); }
});

for (const dialog of ['editor', 'confirmation']) test('a queued close cannot reset a reopened helper ' + dialog, async ({ page }) => {
  const app = await fixture({ rfb: true, forwardPorts: '*' });
  try {
    await login(page, app); await open(page);
    await page.locator('#forward-rule-add').click();
    const name = page.locator('#forward-rule-name');
    await expect(page.locator('#forward-create')).toBeEnabled();
    if (dialog === 'confirmation') {
      await name.fill('需要确认放弃');
      await page.locator('#forward-rule-cancel').click();
    }
    await page.evaluate(dialog => {
      const click = id => document.getElementById(id).click();
      if (dialog === 'editor') {
        click('forward-rule-cancel'); click('forward-rule-add');
        const input = document.getElementById('forward-rule-name');
        input.value = '新草稿'; input.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        click('forward-agent-confirm-cancel'); click('forward-rule-cancel');
      }
      return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }, dialog);
    if (dialog === 'editor') expect(await name.inputValue()).toBe('新草稿');
    else {
      await page.locator('#forward-agent-confirm-accept').click();
      await expect(page.locator('#forward-rule-dialog')).toBeHidden({ timeout: 1600 });
    }
  } finally { await app.close(); }
});

test('a retired helper read cannot disconnect the desktop with a late node change', async ({ page }) => {
  const app = await fixture({ rfb: true, forwardPorts: '*' });
  try {
    await login(page, app);
    await page.evaluate(() => {
      const original = window.fetch.bind(window);
      window.fetch = (url, options) => {
        if (url !== '/api/forward') return original(url, options);
        window.fetch = original;
        window.policySignal = options.signal;
        return new Promise(resolve => {
          window.finishPolicy = () => resolve(Response.json({ code: 'node_changed', error: '入口已切换' }, { status: 409 }));
        });
      };
    });
    await open(page);
    await page.locator('#forward-close').click();
    await page.waitForFunction(() => window.policySignal.aborted);
    await page.evaluate(() => window.finishPolicy());
    await expect(page.locator('#connection-status')).toContainText('桌面在线', { timeout: 1800 });
    await open(page);
    await expect(page.locator('#forward-agent-section')).toBeVisible();
  } finally { await app.close(); }
});

test('equivalent normalized IPv6 rule targets are acknowledged', async ({ page }) => {
  const app = await fixture({ rfb: true, forwardPorts: '*' });
  try {
    await login(page, app); await open(page);
    for (const [host, expected] of [['[0:0:0:0:0:0:0:1]', '::1'], ['::ffff:127.0.0.1', '127.0.0.1']]) {
      await page.locator('#forward-rule-add').click();
      await page.locator('#forward-host').fill(host);
      await page.locator('#forward-create').click();
      await expect(page.locator('#forward-rule-dialog')).toBeHidden();
      await expect(page.locator('#forward-agent-rules')).toContainText(expected);
    }
  } finally { await app.close(); }
});

test('choosing an IME candidate in a helper rule name cannot save the mapping', async ({ page }) => {
  const app = await fixture({ rfb: true, forwardPorts: '*' });
  try {
    await login(page, app); await open(page);
    let writes = 0;
    page.on('request', request => { if (new URL(request.url()).pathname === '/api/forward/agents/rule') writes++; });
    await page.locator('#forward-rule-add').click();
    const name = page.locator('#forward-rule-name'), editor = page.locator('#forward-rule-dialog');
    await name.fill('中文名称'); await expect(page.locator('#forward-create')).toBeEnabled();
    await name.dispatchEvent('compositionstart', { data: '称' });
    await name.press('Enter');
    await expect(page.locator('#forward-create')).toBeEnabled();
    expect(writes).toBe(0);
    await expect(editor).toBeVisible();
    await name.dispatchEvent('compositionend', { data: '称' });
    await name.press('Enter'); await expect(editor).toBeHidden();
    await expect(page.locator('#forward-agent-rules')).toContainText('中文名称');
    expect(writes).toBe(1);
  } finally { await app.close(); }
});

test('a rule response delivered after the deadline keeps the submitted draft for reconciliation', async ({ page }) => {
  const app = await fixture({ rfb: true, forwardPorts: '*' });
  try {
    await login(page, app); await open(page); await page.locator('#forward-rule-add').click();
    await page.locator('#forward-rule-name').fill('核对这条规则');
    await page.clock.install();
    await page.evaluate(() => {
      const original = window.fetch;
      window.saves = 0;
      window.fetch = async (url, options) => {
        if (!String(url).endsWith('/api/forward/agents/rule')) return original(url, options);
        window.saves++;
        const value = await (await original(url, options)).json();
        window.waitingForDeadline = true;
        return new Promise(resolve => options.signal.addEventListener('abort', () => resolve(Response.json(value)), { once: true }));
      };
    });
    await page.locator('#forward-create').click();
    await page.waitForFunction(() => window.waitingForDeadline);
    await page.clock.fastForward(8100);
    await expect(page.locator('#forward-agent-rules article')).toHaveCount(1);
    await expect(page.locator('#forward-rule-error')).toContainText('结果未确认', { timeout: 1500 });
    await expect(page.locator('#forward-rule-name')).toHaveValue('核对这条规则');
    expect(await page.evaluate(() => window.saves)).toBe(1);
  } finally { await app.close(); }
});
