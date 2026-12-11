// These cases use the repository's mock terminal helper. No command reaches a shell.
import { test, expect } from '@playwright/test';
import { fixture } from '../fixture.mjs';

test.use({ serviceWorkers: 'block' });

async function login(page, app) {
  await page.goto(app.config.origin);
  await page.locator('#password').fill(app.config.password);
  await page.locator('#login-button').click();
}

async function inTerminal(page, apple, verify) {
  await page.addInitScript(apple => {
    if (apple) {
      Object.defineProperty(navigator, 'platform', { configurable: true, value: 'MacIntel' });
      Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 5 });
    }
    if (window === parent) localStorage.setItem('codex-cloud.display.v1', JSON.stringify({
      layout: 2, mode: 'terminal', zoom: 'width', pan: false, collapsed: true, controlsCollapsed: true, terminalInputCollapsed: true,
    }));
  }, apple);
  const app = await fixture({ rfb: true, seamless: true, fastConnect: true });
  try {
    await login(page, app);
    await expect(page.locator('#connection-status')).toContainText('终端在线');
    const frame = page.frames().find(value => value.url().includes('/terminal/index.html'));
    const field = frame.locator('.xterm-helper-textarea');
    await expect(frame.locator('.xterm-rows')).toContainText('中文显示');
    await field.focus();
    await verify({ app, frame, field });
  } finally { await app.close(); }
}

async function edit(field, text, inputType) {
  await field.evaluate((el, { text, inputType }) => {
    const options = { inputType, data: text, bubbles: true };
    if (!el.dispatchEvent(new InputEvent('beforeinput', { ...options, cancelable: true }))) return;
    el.value = text;
    el.dispatchEvent(new InputEvent('input', options));
  }, { text, inputType });
}

async function paste(field, text, apple) {
  const allowed = await field.evaluate((el, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    return el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, text);
  // Synthetic paste has no native default action. Reproduce Apple's DOM update.
  if (apple && allowed) await edit(field, text, 'insertFromPaste');
}

const inputs = app => app.terminalInputs.map(input => input.text).join('');

for (const apple of [false, true]) {
  test((apple ? 'Apple touch' : 'xterm') + ' paste cannot submit lines without bracketed mode', async ({ page }) => {
    await inTerminal(page, apple, async ({ app, frame, field }) => {
      const data = Buffer.from('\x1b[?2004l\r\nPASTE-OFF\r\n').toString('base64');
      app.terminalChildren[0].stdout.write(JSON.stringify({ type: 'output', data }) + '\n');
      await expect(frame.locator('.xterm-rows')).toContainText('PASTE-OFF');
      await paste(field, 'a\nb', apple);
      await expect(frame.locator('#terminal-status')).toContainText('未启用多行粘贴保护');
      expect(inputs(app)).toBe('');
      await field.focus();
      await paste(field, 'ok', apple);
      await expect.poll(() => inputs(app)).toBe('ok');
      await field.press('Enter');
      await expect.poll(() => inputs(app)).toBe('ok\r');
    });
  });
}

test('Apple touch editing a previous paste does not reissue an unprotected newline', async ({ page }) => {
  await inTerminal(page, true, async ({ app, field }) => {
    await paste(field, 'a\nb', true);
    await expect.poll(() => inputs(app)).toContain('\x1b[201~');
    await edit(field, 'A\nb', 'insertText');
    await expect.poll(() => inputs(app)).toContain('\x1b[200~A\rb\x1b[201~');
    expect(inputs(app)).toBe('\x1b[200~a\rb\x1b[201~\x7f\x7f\x7f\x1b[200~A\rb\x1b[201~');
  });
});
