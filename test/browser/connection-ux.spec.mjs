import { test, expect } from '@playwright/test';
import { fixture } from '../fixture.mjs';

async function open(page, app) {
  await page.goto(app.config.origin); await page.locator('#password').fill(app.config.password); await page.locator('#login-button').click();
  await expect(page.locator('#connection-status')).toContainText('桌面在线');
  await page.locator('#connection-button').click();
}

test('connection overview keeps current routes and actions visible with details collapsed and no horizontal scrolling', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await open(page, app);
    await expect(page.locator('#connection-overview')).toHaveAttribute('data-state', 'healthy');
    await expect(page.locator('#connection-summary')).toHaveText('桌面在线');
    await expect(page.locator('#diag-transport')).toContainText('中转');
    await expect(page.locator('#diag-file-transport')).toContainText('HTTPS');
    await expect(page.locator('#connection-refresh-state')).toContainText('更新于');
    for (const id of ['connection-network', 'connection-services']) await expect(page.locator('#' + id)).toHaveJSProperty('open', false);
    for (const id of ['refresh-connection', 'close-connection']) {
      await expect(page.locator('#' + id)).toBeInViewport();
      expect((await page.locator('#' + id).boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
    await page.setViewportSize({ width: 320, height: 720 });
    expect(await page.locator('#connection-dialog').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.locator('#connection-services > summary').click();
    await expect(page.locator('#diag-tunnel')).toHaveText('已连接 · 3 条连接');
    await expect(page.locator('#diag-services')).toBeVisible();
    await page.locator('#connection-dialog').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(page.locator('#close-connection')).toBeInViewport();
    await page.locator('#close-connection').click(); await expect(page.locator('#connection-dialog')).toBeHidden();
    expect(app.inputCalls).toEqual([]); expect(app.managementStats.restarts).toBe(0);
  } finally { await app.close(); }
});

test('top-layout fullscreen or its fallback keeps connection details reachable', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    // Firefox may expand the layout viewport to the screen size on entry.
    await page.addInitScript(() => localStorage.setItem('codex-cloud.display.v1', JSON.stringify({ layout: 2, workspaceLayout: 'top' })));
    await open(page, app);
    await page.locator('#close-connection').click();
    await page.locator('#toggle-controls-button').click();
    const status = page.locator('#tools-connection-button');
    await expect(status).toBeHidden();
    const supported = await page.evaluate(() => Boolean(document.fullscreenEnabled && document.getElementById('desktop-card').requestFullscreen));
    await page.locator('#tools-fullscreen-button').click();
    if (supported) {
      await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('desktop-card');
      await page.locator('#toggle-controls-button').click();
      await status.click();
    } else {
      await expect(page.locator('#toast')).toContainText('不支持网页全屏');
      await page.locator('#connection-button').click();
    }
    await expect(page.locator('#connection-summary')).toHaveText('桌面在线');
    await expect(page.locator('#close-connection')).toBeVisible();
    // Native fullscreen can change Firefox's pointer coordinate mapping.
    await page.locator('#close-connection').press('Enter');
    await expect(page.locator('#connection-dialog')).toBeHidden();
    if (supported) await expect(status).toBeFocused();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id ?? null)).toBe(supported ? 'desktop-card' : null);
    expect(app.vncConnections).toBe(1);
    expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('connection diagnostics keep close and refresh reachable when the visual viewport is cropped', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const viewport = new EventTarget();
    Object.assign(viewport, { width: 390, height: 844, offsetLeft: 0, offsetTop: 0 });
    Object.defineProperty(window, 'visualViewport', { value: viewport });
  });
  const app = await fixture({ rfb: true });
  try {
    await open(page, app);
    await expect(page.locator('#refresh-connection')).toBeEnabled();
    await page.evaluate(() => {
      Object.assign(visualViewport, { width: 254, height: 520, offsetLeft: 12, offsetTop: 40 });
      visualViewport.dispatchEvent(new Event('resize'));
    });
    const dialog = page.locator('#connection-dialog');
    await expect.poll(async () => {
      const box = await dialog.boundingBox();
      return !!box && box.x >= 12 && box.x + box.width <= 266 && box.y >= 40 && box.y + box.height <= 560;
    }).toBe(true);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.locator('#refresh-connection').click({ trial: true });
    await page.locator('#close-connection').click();
    await expect(dialog).toBeHidden();
    expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('diagnostic failure stays separate from the live session and repeated refreshes cannot overlap', async ({ page }) => {
  const app = await fixture({ rfb: true }); let release, requests = 0;
  const gate = new Promise(resolve => { release = resolve; });
  try {
    await page.route('**/api/diagnostics', async route => { requests++; await gate; await route.fulfill({ status: 503, json: { error: '节点诊断暂不可用' } }).catch(() => {}); });
    await open(page, app); await expect.poll(() => requests).toBe(1);
    await expect(page.locator('#refresh-connection')).toBeDisabled();
    for (let n = 0; n < 3; n++) await page.locator('#refresh-connection').dispatchEvent('click');
    expect(requests).toBe(1); release();
    await expect(page.locator('#connection-refresh-state')).toContainText('节点状态未更新');
    await expect(page.locator('#refresh-connection')).toBeEnabled();
    await expect(page.locator('#connection-overview')).toHaveAttribute('data-state', 'healthy');
    await expect(page.locator('#connection-summary')).toHaveText('桌面在线');
    expect(app.inputCalls).toEqual([]); expect(app.managementStats.restarts).toBe(0);
  } finally { release?.(); await app.close(); }
});

test('refused fullscreen keeps the tools and keyboard focus available', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await open(page, app); await page.locator('#close-connection').click();
    await page.evaluate(() => {
      Object.defineProperty(document, 'fullscreenEnabled', { value: true });
      document.getElementById('desktop-card').requestFullscreen = () => Promise.reject(new TypeError());
    });
    await page.locator('#toggle-controls-button').click();
    const button = page.locator('#tools-fullscreen-button');
    await button.focus(); await button.press('Enter');
    await expect(page.locator('#toast')).toContainText('未允许切换全屏');
    await expect(page.locator('#workspace-tools')).toBeVisible();
    await expect(button).toBeFocused();
    expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('an incomplete diagnostic response does not claim a fresh update or interrupt the viewer', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await page.route('**/api/diagnostics', route => route.fulfill({ json: { tunnel: { available: true } } }), { times: 1 });
    await open(page, app);
    await expect(page.locator('#refresh-connection')).toBeEnabled();
    await expect(page.locator('#connection-refresh-state')).toContainText('未更新', { timeout: 1600 });
    await expect(page.locator('#diag-note')).toContainText('诊断响应不完整');
    await expect(page.locator('#connection-status')).toContainText('桌面在线');
    await page.locator('#refresh-connection').click();
    await expect(page.locator('#connection-refresh-state')).toContainText('更新于');
    await expect(page.locator('#diag-files')).toContainText('接口正常');
    expect(app.vncConnections).toBe(1);
  } finally { await app.close(); }
});

test('a reopened diagnostics dialog keeps its new read and polling after the prior close event', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await open(page, app);
    await expect(page.locator('#connection-refresh-state')).toContainText('更新于');
    await page.evaluate(async () => {
      const original = window.fetch.bind(window);
      window.fetch = (url, options) => {
        if (url !== '/api/diagnostics') return original(url, options);
        window.fetch = original;
        window.newRead = options.signal;
        return new Promise(resolve => { window.finishRead = () => resolve(original(url, options)); });
      };
      const closed = new Promise(resolve => document.getElementById('connection-dialog').addEventListener('close', resolve, { once: true }));
      document.getElementById('close-connection').click();
      document.getElementById('connection-button').click();
      await closed;
    });
    await expect(page.locator('#connection-dialog')).toBeVisible();
    expect(await page.evaluate(() => window.newRead.aborted)).toBe(false);
    await page.evaluate(() => window.finishRead());
    await expect(page.locator('#refresh-connection')).toBeEnabled();
    const next = page.waitForRequest('**/api/diagnostics', { timeout: 7500 });
    await next;
    expect(app.vncConnections).toBe(1);
  } finally { await app.close(); }
});

test('diagnostics that arrive after the deadline cannot mark the node as updated', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await open(page, app);
    await expect(page.locator('#connection-refresh-state')).toContainText('更新于');
    await page.clock.install();
    await page.evaluate(() => {
      const original = window.fetch.bind(window);
      window.fetch = (url, options) => {
        if (url !== '/api/diagnostics') return original(url, options);
        window.fetch = original;
        return new Promise(resolve => options.signal.addEventListener('abort', () => resolve(Response.json({
          tunnel: { available: false }, services: { available: false }, files: { ready: true },
        })), { once: true }));
      };
    });
    const refresh = page.locator('#refresh-connection');
    await refresh.click(); await expect(refresh).toBeDisabled();
    await page.clock.fastForward(6001); await expect(refresh).toBeEnabled();
    expect(await page.locator('#connection-refresh-state').textContent()).toContain('未更新');
    await expect(page.locator('#diag-note')).toContainText('诊断响应超时');
    await refresh.click(); await expect(page.locator('#connection-refresh-state')).toContainText('更新于');
    expect(app.vncConnections).toBe(1);
  } finally { await app.close(); }
});

test('a new login cannot display diagnostics collected in the previous session', async ({ page }) => {
  const app = await fixture({ rfb: true });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  try {
    await open(page, app);
    const status = page.locator('#connection-refresh-state'), files = page.locator('#diag-files');
    await expect(status).toContainText('节点状态更新于');
    await expect(files).toContainText('接口正常');
    await page.locator('#close-connection').click();
    await page.locator('#logout-button').click(); await page.locator('#accept-confirmation').click();
    await expect(page.locator('#login-view')).toBeVisible();
    await page.route('**/api/diagnostics', async route => { await gate; await route.continue(); });
    await page.locator('#password').fill(app.config.password); await page.locator('#login-button').click();
    await expect(page.locator('#connection-status')).toContainText('桌面在线');
    await page.locator('#connection-button').click();
    await expect(page.locator('#refresh-connection')).toBeDisabled();
    expect(await status.textContent()).not.toContain('节点状态更新于');
    expect(await files.textContent()).not.toContain('接口正常');
    expect(await page.locator('#diag-tunnel').textContent()).not.toContain('已连接');
    release(); await expect(status).toContainText('节点状态更新于');
    await expect(files).toContainText('接口正常');
  } finally { release(); await app.close(); }
});

test('server uplink is independent of the browser path and clears stale failover data', async ({ page }) => {
  const app = await fixture({ rfb: true });
  try {
    await open(page, app);
    const uplink = page.locator('#diag-uplink'), failover = page.locator('#diag-failover');
    await expect(uplink).toHaveText('Cloudflare · QUIC（UDP）');
    await expect(failover).toBeHidden();
    await page.setViewportSize({ width: 320, height: 720 });
    let tunnel, selfhost = false;
    await page.route('**/api/diagnostics', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), tunnel, selfhost } });
    });
    async function refresh(value) {
      tunnel = { available: true, connections: 4, ipv4: 4, ipv6: 0, checkedAt: Date.now(), failover: true, ...value };
      await page.locator('#refresh-connection').click();
    }
    await refresh({ quic: 0, http2: 4 });
    await expect(uplink).toHaveText('Cloudflare · HTTP/2（TCP）');
    await expect(failover).toContainText('备用通道接管');
    await refresh({ quic: 2, http2: 2 });
    await expect(uplink).toHaveText('QUIC（UDP）× 2 · HTTP/2（TCP）× 2');
    await expect(failover).toContainText('双通道在线');
    expect(await page.locator('#connection-dialog').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await refresh({ quic: 4, http2: 0 });
    await expect(failover).toContainText('QUIC 主通道');
    await refresh({ connections: 0, ipv4: 0, quic: 0, http2: 0 });
    await expect(failover).toContainText('等待重连');
    await refresh({});
    await expect(uplink).toContainText('协议未知');
    await expect(failover).toBeHidden();
    await refresh({ available: false });
    await expect(uplink).toHaveText('状态未知');
    selfhost = true;
    await refresh({ available: false });
    await expect(uplink).toHaveText('自建中心 · frp');
    await expect(failover).toBeHidden();
    await expect(page.locator('#diag-transport')).toContainText('中转');
    expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});
