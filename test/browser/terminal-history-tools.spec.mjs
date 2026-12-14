import { test, expect } from '@playwright/test';
import { fixture } from '../fixture.mjs';

async function prepare(page, terminalWidthMode = 'viewport') {
  await page.addInitScript(terminalWidthMode => {
    if (window === parent) localStorage.setItem('codex-cloud.display.v1', JSON.stringify({ layout: 2, workspaceLayout: 'top', zoom: 'width', pan: false, collapsed: false, mode: 'terminal', terminalInputCollapsed: true, terminalWidthMode }));
    if (location.pathname !== '/terminal/index.html') return;
    let Terminal; window.terminalInstances = 0;
    Object.defineProperty(window, 'Terminal', { configurable: true, get: () => Terminal,
      set: Native => { Terminal = class extends Native { constructor(...args) { super(...args); window.toolsTerminal = this; window.terminalInstances++; } }; } });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { (window.copiedHistory ||= []).push(text); } } });
  }, terminalWidthMode);
}
async function login(page, app, terminalWidthMode) {
  await prepare(page, terminalWidthMode); await page.goto(app.config.origin); await page.locator('#password').fill(app.config.password); await page.locator('#login-button').click();
  await expect(page.locator('#connection-status')).toContainText('终端在线');
  return page.frames().find(frame => frame.url().includes('/terminal/index.html'));
}
function output(app, text) {
  const bytes = Buffer.from(text), child = app.terminalChildren.at(-1);
  for (let index = 0; index < bytes.length; index += 8192) child.stdout.write(JSON.stringify({ type: 'output', data: bytes.subarray(index, index + 8192).toString('base64') }) + '\n');
}
async function snapshot(page, app) {
  const frame = await login(page, app); await frame.locator('#history-up').click(); await expect(frame.locator('#history-archive')).toBeVisible(); return frame;
}
const size = frame => frame.evaluate(() => ({ rows: window.toolsTerminal.rows, cols: window.toolsTerminal.cols, height: document.getElementById('terminal').clientHeight }));
async function select(frame, text) {
  return frame.evaluate(text => {
    const pre = document.getElementById('history-archive'), walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT), start = pre.textContent.indexOf(text);
    const range = document.createRange(); let node, offset = 0, began = false;
    while ((node = walker.nextNode())) {
      if (!began && start < offset + node.length) { range.setStart(node, start - offset); began = true; }
      if (began && start + text.length <= offset + node.length) { range.setEnd(node, start + text.length - offset); break; }
      offset += node.length;
    }
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); return selection.toString();
  }, text);
}

for (const program of [false, true]) test(`find and copy preserve program paging ${program ? 'on' : 'off'} while snapshot keyboard navigation stays local`, async ({ page }) => {
  const app = await fixture();
  try {
    const frame = await login(page, app);
    output(app, Array.from({ length: 240 }, (_, index) => `PAGING-COPY-${index}\r\n`).join(''));
    await expect.poll(() => frame.evaluate(() => window.toolsTerminal.buffer.active.baseY)).toBeGreaterThan(100);
    if (program) await frame.locator('#history-program').click();
    await frame.locator('#history-tools-toggle').click(); const archive = frame.locator('#history-archive');
    await expect(archive).toBeHidden(); await expect(page.locator('#history-tools')).toBeVisible();
    await expect(frame.locator('.xterm-helper-textarea')).toBeEditable();
    await expect(frame.locator('#history-program')).toHaveAttribute('aria-pressed', String(program));
    await page.locator('#history-query').fill('PAGING-COPY-12'); await expect(page.locator('#history-find-state')).toContainText('/11');
    await expect(archive).toBeVisible();
    if (program) await expect(frame.locator('#history-state')).toContainText('程序翻页已暂停');
    expect(await select(frame, 'PAGING-COPY-120')).toBe('PAGING-COPY-120');
    await page.locator('#history-copy-selection').click(); expect(await frame.evaluate(() => window.copiedHistory)).toEqual(['PAGING-COPY-120']);
    const middle = await archive.evaluate(element => { element.scrollTop = Math.floor((element.scrollHeight - element.clientHeight) / 2); return element.scrollTop; });
    await expect(frame.locator('#history-up')).toBeEnabled();
    if (program) await archive.press('PageUp'); else await frame.locator('#history-up').click();
    await expect.poll(() => archive.evaluate(element => element.scrollTop)).toBeLessThan(middle);
    const older = await archive.evaluate(element => element.scrollTop);
    if (program) await archive.press('PageDown'); else await frame.locator('#history-down').click();
    await expect.poll(() => archive.evaluate(element => element.scrollTop)).toBeGreaterThan(older);
    await archive.press('PageUp'); await expect(archive).toBeVisible();
    expect(app.terminalInputs).toEqual([]); expect(app.terminalHistoryReads).toEqual([]);
    await page.locator('#history-tools-close').click(); await expect(page.locator('#history-tools')).toBeHidden(); await expect(archive).toBeVisible();
    await expect(frame.locator('#history-program')).toHaveAttribute('aria-pressed', String(program));
    await frame.locator('#history-latest').click(); await expect(archive).toBeHidden();
    await expect(frame.locator('#history-program')).toHaveAttribute('aria-pressed', String(program));
    if (program) { await expect.poll(() => app.terminalInputs.map(value => value.text)).toEqual(['\x1b[1;5F']); await frame.locator('#history-up').click(); await expect.poll(() => app.terminalInputs.at(-1)?.text).toBe('\x1b[5~'); }
    else expect(app.terminalInputs).toEqual([]);
    expect(app.managementStats.restarts).toBe(0);
  } finally { await app.close(); }
});

test('program paging can change during find without closing or sending input from the readonly snapshot', async ({ page }) => {
  const app = await fixture();
  try {
    const frame = await login(page, app); output(app, 'COPY-MODE\r\n'.repeat(240));
    await expect.poll(() => frame.evaluate(() => window.toolsTerminal.buffer.active.baseY)).toBeGreaterThan(100);
    await frame.locator('#history-tools-toggle').click(); const archive = frame.locator('#history-archive');
    await page.locator('#history-query').fill('COPY-MODE'); await expect(archive).toBeVisible();
    const original = await archive.textContent();
    for (const program of [true, false, true]) {
      await frame.locator('#history-program').click();
      await expect(frame.locator('#history-program')).toHaveAttribute('aria-pressed', String(program));
      await expect(page.locator('#history-tools')).toBeVisible(); await expect(archive).toBeVisible(); await expect(archive).toHaveText(original);
      expect(app.terminalInputs).toEqual([]);
    }
    await page.locator('#history-tools-close').click(); await expect(archive).toBeVisible();
    await archive.press('Escape'); await expect(archive).toBeHidden(); await expect(frame.locator('#history-program')).toHaveAttribute('aria-pressed', 'true');
    expect(app.terminalInputs).toEqual([]); expect(app.terminalHistoryReads).toEqual([]);
    await frame.locator('#history-latest').click(); await expect.poll(() => app.terminalInputs.map(value => value.text)).toEqual(['\x1b[1;5F']);
    await expect(frame.locator('#history-program')).toHaveAttribute('aria-pressed', 'true');
  } finally { await app.close(); }
});

test('history search crosses styled runs, navigates literal Unicode matches, and never resizes the terminal or fetches more data', async ({ page }, info) => {
  const source = 'HEAD\n\x1b[31mERR\x1b[0m\x1b[1mOR\x1b[0m 中文😀\nerror 中文\nERROR\n[.*] <img src="/never-search-image">\n' + 'x'.repeat(180) + 'FAR-NEEDLE\n' + 'tail\n'.repeat(50);
  const app = await fixture({ webrtc: true, terminalHistory: source });
  try {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 844 });
    const frame = await snapshot(page, app), archive = frame.locator('#history-archive'), original = await archive.textContent(), dimensions = await size(frame), reads = app.terminalHistoryReads.length;
    const position = await archive.evaluate(element => { element.scrollTop = 22; return element.scrollTop; });
    await frame.locator('#history-tools-toggle').click(); await expect(page.locator('#history-tools')).toBeVisible();
    expect(await archive.evaluate(element => element.scrollTop)).toBe(position); expect(await size(frame)).toEqual(dimensions);
    await page.locator('#history-query').fill('error'); await expect(page.locator('#history-find-state')).toContainText('1/3');
    expect(await archive.textContent()).toBe(original);
    const styles = await archive.locator('mark[data-match="0"]').evaluateAll(marks => marks.map(mark => ({ text: mark.textContent, color: getComputedStyle(mark).color, weight: getComputedStyle(mark).fontWeight })));
    expect(styles).toEqual([{ text: 'ERR', color: 'rgb(204, 0, 0)', weight: '400' }, { text: 'OR', color: 'rgb(231, 238, 233)', weight: '700' }]);
    await page.locator('#history-find-next').click(); await expect(page.locator('#history-find-state')).toContainText('2/3');
    await page.locator('#history-query').press('Shift+Enter'); await expect(page.locator('#history-find-state')).toContainText('1/3');
    await page.locator('#history-find-prev').click(); await expect(page.locator('#history-find-state')).toContainText('3/3');
    await page.locator('#history-query').fill('[.*]'); await expect(page.locator('#history-find-state')).toContainText('1/1');
    await page.locator('#history-query').fill('😀'); await expect(page.locator('#history-find-state')).toContainText('1/1');
    await page.locator('#history-query').fill('FAR-NEEDLE'); await expect(page.locator('#history-find-state')).toContainText('1/1');
    await expect(archive.locator('mark[data-current=true]')).toHaveText('FAR-NEEDLE');
    expect(await archive.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
    expect(await archive.locator('img,script,a').count()).toBe(0); expect(await size(frame)).toEqual(dimensions);
    if (info.project.name === 'mobile') {
      await page.setViewportSize({ width: 320, height: 500 });
      await expect.poll(async () => { const tools = await page.locator('#history-tools').boundingBox(), pre = await archive.boundingBox(); return tools.y + tools.height <= pre.y + 1; }).toBe(true);
      await frame.locator('#history-tools-toggle').click(); await frame.locator('#history-tools-toggle').click();
      await expect.poll(async () => { const box = await page.locator('#history-query').boundingBox(); return box.y >= 0 && box.y + box.height <= 500; }).toBe(true);
      await page.locator('#history-query').fill('FAR-NEEDLE'); await expect(archive.locator('mark[data-current=true]')).toHaveText('FAR-NEEDLE');
    }
    await page.screenshot({ path: `test-results/${info.project.name}-history-search.png` });
    await page.locator('#history-query').press('Escape'); await expect(page.locator('#history-tools')).toBeHidden();
    expect(await archive.locator('mark').count()).toBe(0); expect(await archive.textContent()).toBe(original);
    expect(app.terminalHistoryReads.length).toBe(reads); expect(app.terminalInputs).toEqual([]); expect(app.inputCalls).toEqual([]); expect(app.terminalConnections).toBe(1);
  } finally { await app.close(); }
});

test('clipboard stub receives only the selected plain text or current snapshot, with a readonly manual fallback', async ({ page }) => {
  const app = await fixture({ terminalHistory: '\x1b[31mERR\x1b[0m\x1b[1mOR\x1b[0m 中文\n    code();\n' });
  try {
    const frame = await snapshot(page, app), archive = frame.locator('#history-archive'), original = await archive.textContent();
    await frame.locator('#history-tools-toggle').click(); await expect(page.locator('#history-copy-selection')).toBeDisabled();
    expect((await page.locator('#history-copy-all').boundingBox()).width).toBeGreaterThanOrEqual(128);
    expect(await select(frame, 'ERROR 中文')).toBe('ERROR 中文'); await expect(page.locator('#history-copy-selection')).toBeEnabled();
    await page.locator('#history-copy-selection').click(); await expect(page.locator('#history-copy-state')).toContainText('已复制选区');
    expect(await frame.evaluate(() => window.copiedHistory)).toEqual(['ERROR 中文']);
    await page.locator('#history-copy-all').click(); await expect(page.locator('#history-copy-state')).toContainText('已复制当前快照');
    expect(await frame.evaluate(() => window.copiedHistory)).toEqual(['ERROR 中文', original]);
    await frame.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));
    await page.locator('#history-copy-all').click(); const field = page.locator('#history-copy-text');
    await expect(field).toBeVisible(); await expect(field).toHaveValue(original);
    await expect(page.locator('#history-copy-manual')).toHaveJSProperty('open', true);
    const area = await field.boundingBox(); expect(area.height).toBeGreaterThanOrEqual(240); expect(area.width).toBeGreaterThanOrEqual(260);
    expect(await field.evaluate(el => { const rect = el.getBoundingClientRect(); return el.ownerDocument.elementFromPoint(rect.x + rect.width / 2, rect.bottom - 10) === el; })).toBe(true);
    expect(await field.evaluate(element => ({ readonly: element.readOnly, start: element.selectionStart, end: element.selectionEnd }))).toEqual({ readonly: true, start: 0, end: original.length });
    await field.press('x'); await expect(field).toHaveValue(original);
    await field.evaluate(el => el.setSelectionRange(0, 1)); await page.locator('#history-copy-select').click();
    expect(await field.evaluate(el => [el.selectionStart, el.selectionEnd])).toEqual([0, original.length]);
    await page.locator('#history-copy-dismiss').click(); await expect(field).toBeHidden(); await expect(field).toHaveValue('');
    await expect(page.locator('#history-copy-all')).toBeFocused(); await expect(page.locator('#history-tools')).toBeVisible();
    await page.locator('#history-copy-all').click(); await field.press('Escape');
    await expect(field).toBeHidden(); await expect(field).toHaveValue(''); await expect(page.locator('#history-tools')).toBeVisible();
    expect(app.terminalInputs).toEqual([]); expect(app.inputCalls).toEqual([]); expect(app.terminalHistoryReads.length).toBe(1);
  } finally { await app.close(); }
});

test('copying a history snapshot retains keyboard focus while the clipboard is pending', async ({ page }) => {
  const app = await fixture({ terminalHistory: '剪贴板测试快照\n' });
  try {
    const frame = await snapshot(page, app);
    await frame.evaluate(() => {
      window.snapshotCopies = [];
      navigator.clipboard.writeText = text => new Promise(resolve => window.snapshotCopies.push({ text, resolve }));
    });
    await frame.locator('#history-tools-toggle').click();
    const copy = page.locator('#history-copy-all');
    await copy.press('Enter');
    await expect(copy).toBeDisabled();
    await expect(copy).toBeFocused();
    await copy.press('Enter');
    expect(await frame.evaluate(() => window.snapshotCopies.length)).toBe(1);
    await frame.evaluate(() => window.snapshotCopies[0].resolve());
    await expect(copy).toBeEnabled();
    await expect(copy).toBeFocused();
    await expect(page.locator('#history-find-state')).toContainText('已复制当前快照');
    expect(app.terminalInputs).toEqual([]);
  } finally { await app.close(); }
});

test('manual history copying keeps its action buttons reachable in a short window', async ({ page }, info) => {
  const app = await fixture({ terminalHistory: 'SHORT-WINDOW-COPY\n' });
  try {
    await page.setViewportSize({ width: 320, height: 540 });
    const frame = await snapshot(page, app);
    await frame.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));
    await frame.locator('#history-tools-toggle').click();
    await page.locator('#history-copy-all').click();
    const dialog = page.locator('#history-copy-manual'), field = page.locator('#history-copy-text');
    await expect(dialog).toBeVisible();
    const original = await field.inputValue();
    await field.evaluate(element => element.setSelectionRange(0, 1));
    await page.setViewportSize({ width: 320, height: 170 });
    await expect.poll(async () => (await dialog.boundingBox()).height).toBeLessThanOrEqual(154);
    await dialog.hover({ position: { x: 20, y: 26 } });
    await page.mouse.wheel(0, 400);
    await expect.poll(() => dialog.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    const selectAll = page.locator('#history-copy-select');
    await expect(selectAll).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath('history-copy-short-window.png') });
    await selectAll.click();
    expect(await field.evaluate(element => [element.selectionStart, element.selectionEnd])).toEqual([0, original.length]);
    await field.press('Escape');
    await expect(dialog).toBeHidden();
    expect(app.terminalInputs).toEqual([]);
    expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('the copy window button writes the browser clipboard even when the Clipboard API is unavailable', async ({ page, context }) => {
  const app = await fixture({ terminalHistory: 'COPY-BUTTON 中文\n    preserved spaces\n' });
  try {
    const frame = await snapshot(page, app), original = await frame.locator('#history-archive').textContent();
    await context.grantPermissions(['clipboard-read'], { origin: app.config.origin });
    await frame.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));
    await page.evaluate(() => {
      window.browserClipboard = navigator.clipboard;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      const copy = document.execCommand.bind(document); window.copyCommands = [];
      document.execCommand = command => { window.copyCommands.push(command); return copy(command); };
    });
    await frame.locator('#history-tools-toggle').click(); await page.locator('#history-copy-all').click();
    await page.getByRole('button', { name: '复制到本机', exact: true }).click();
    await expect(page.locator('#history-copy-result')).toContainText('已复制到本机剪贴板');
    expect(await page.evaluate(() => window.browserClipboard.readText())).toBe(original);
    expect(await page.evaluate(() => window.copyCommands)).toEqual(['copy']);
    await expect(page.locator('#history-copy-manual')).toHaveJSProperty('open', true);
    await expect(page.locator('#history-copy-text')).toHaveValue(original);
    expect(app.terminalInputs).toEqual([]); expect(app.terminalHistoryReads.length).toBe(1);
  } finally { await app.close(); }
});

test('the copy button retries the local Clipboard API, reports denial and ignores results after closing', async ({ page }) => {
  const app = await fixture({ terminalHistory: 'COPY-RETRY-ONLY\n' });
  try {
    const frame = await snapshot(page, app), original = await frame.locator('#history-archive').textContent();
    await frame.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));
    await page.evaluate(() => {
      document.execCommand = () => false;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { (window.retryCopies ||= []).push(text); } } });
    });
    await frame.locator('#history-tools-toggle').click(); await page.locator('#history-copy-all').click();
    const retry = page.locator('#history-copy-retry'), field = page.locator('#history-copy-text'), result = page.locator('#history-copy-result');
    await retry.click(); await expect(result).toContainText('已复制'); expect(await page.evaluate(() => window.retryCopies)).toEqual([original]);
    await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('denied'); }; });
    await retry.click(); await expect(result).toContainText('复制未成功'); await expect(field).toHaveValue(original);
    expect(await field.evaluate(el => [el.selectionStart, el.selectionEnd])).toEqual([0, original.length]);
    await page.evaluate(() => { window.pendingCopyCalls = 0; navigator.clipboard.writeText = () => new Promise(resolve => { window.pendingCopyCalls++; window.finishCopy = resolve; }); });
    await retry.click(); await expect(retry).toBeDisabled(); await retry.dispatchEvent('click');
    expect(await page.evaluate(() => window.pendingCopyCalls)).toBe(1);
    await page.locator('#history-copy-dismiss').click(); await expect(field).toBeHidden(); await expect(field).toHaveValue('');
    await page.evaluate(async () => { window.finishCopy(); await new Promise(requestAnimationFrame); });
    await expect(page.locator('#history-copy-manual')).toBeHidden(); await expect(result).toHaveText('关闭窗口会清空这里的文字。');
    expect(await page.evaluate(() => document.activeElement.id)).not.toBe('history-copy-text');
    expect(app.terminalInputs).toEqual([]); expect(app.inputCalls).toEqual([]); expect(app.terminalHistoryReads.length).toBe(1);
  } finally { await app.close(); }
});

test('opening local find freezes already received rows and styles without sending a history request; new output cannot alter the results', async ({ page }) => {
  const app = await fixture();
  try {
    const frame = await login(page, app);
    output(app, Array.from({ length: 150 }, (_, index) => `LOCAL-${index}\r\n`).join('') + '\x1b[1;31mCOLORED-LOCAL\x1b[0m\r\n');
    await expect.poll(() => frame.evaluate(() => window.toolsTerminal.buffer.active.getLine(window.toolsTerminal.buffer.active.baseY)?.translateToString(true))).toContain('LOCAL-');
    await frame.evaluate(() => window.toolsTerminal.scrollLines(-10)); const dimensions = await size(frame);
    await frame.locator('#history-tools-toggle').click(); const archive = frame.locator('#history-archive');
    await expect(archive).toContainText('COLORED-LOCAL'); await expect(page.locator('#history-find-state')).toHaveAttribute('aria-label', /本地已加载内容/);
    const colored = archive.locator(':scope > span').filter({ hasText: /^COLORED-LOCAL$/ });
    expect(await colored.evaluate(element => getComputedStyle(element).color)).toBe('rgb(239, 41, 41)');
    await page.locator('#history-query').fill('LOCAL-12'); await expect(page.locator('#history-find-state')).toContainText('/11');
    const before = await archive.textContent(), position = await archive.evaluate(element => element.scrollTop);
    output(app, 'LOCAL-12-NEW\r\n'); await expect(frame.locator('#history-new-output')).toBeVisible();
    expect(await archive.textContent()).toBe(before); expect(await archive.evaluate(element => element.scrollTop)).toBe(position); expect(await size(frame)).toEqual(dimensions);
    expect(app.terminalHistoryReads).toEqual([]); expect(app.terminalInputs).toEqual([]);
    await frame.locator('#history-latest').click(); await expect(archive).toBeHidden(); await expect(page.locator('#history-tools')).toBeVisible();
  } finally { await app.close(); }
});

test('an empty or immediately cleared search leaves the live terminal editable', async ({ page }) => {
  const app = await fixture();
  try {
    const frame = await login(page, app);
    await frame.locator('#history-tools-toggle').click();
    const archive = frame.locator('#history-archive'), query = page.locator('#history-query');
    await query.press('Enter');
    await expect(archive).toBeHidden();
    await query.evaluate(el => {
      for (const text of ['短暂输入', '']) {
        el.value = text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await expect(page.locator('#history-find-state')).toHaveText('输入关键词');
    await expect(archive).toBeHidden();
    await expect(frame.locator('.xterm-helper-textarea')).toBeEditable();
    expect(app.terminalHistoryReads).toEqual([]);
    expect(app.terminalInputs).toEqual([]);
  } finally { await app.close(); }
});

test('history keeps the chosen search match when the terminal font is refitted', async ({ page }) => {
  const app = await fixture({ terminalMaxCols: 60, terminalHistory: 'NEEDLE one\n' + 'gap\n'.repeat(60) + 'NEEDLE two\nNEEDLE three\n' });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    const frame = await login(page, app, 'scale');
    await frame.locator('#history-up').click();
    await expect(frame.locator('#history-archive')).toBeVisible();
    await frame.locator('#history-tools-toggle').click();
    const query = page.locator('#history-query'), status = page.locator('#history-find-state');
    await query.fill('NEEDLE');
    await expect(status).toHaveText('1/3');
    await page.locator('#history-find-next').click();
    await expect(status).toHaveText('2/3');
    const fontSize = () => frame.evaluate(() => window.toolsTerminal.options.fontSize);
    const original = await fontSize();
    await page.setViewportSize({ width: 960, height: 844 });
    await expect.poll(fontSize).toBeGreaterThan(original);
    const match = frame.locator('#history-archive mark[data-current=true]');
    await expect(status).toHaveText('2/3');
    await expect(match).toHaveAttribute('data-match', '1');
    await expect(match).toBeInViewport();
    await query.fill('three');
    await expect(status).toHaveText('1/1');
    expect(app.terminalHistoryReads).toHaveLength(1);
    expect(app.terminalInputs).toEqual([]);
  } finally { await app.close(); }
});

test('a timeout while retrieving older history is visible and leaves the local snapshot intact', async ({ page }) => {
  const hold = Promise.withResolvers();
  const app = await fixture({ terminalHistoryHook: () => hold.promise });
  try {
    const frame = await login(page, app);
    output(app, 'LOCAL-HISTORY\r\n'.repeat(150));
    await expect.poll(() => frame.evaluate(() => window.toolsTerminal.buffer.active.baseY)).toBeGreaterThan(0);
    await frame.evaluate(() => window.toolsTerminal.scrollLines(-3));
    await frame.locator('#history-tools-toggle').click();
    const archive = frame.locator('#history-archive'), status = frame.locator('#history-state');
    await expect(archive).toContainText('LOCAL-HISTORY');
    const original = await archive.textContent();
    await archive.evaluate(element => { element.scrollTop = 0; });
    const up = frame.locator('#history-up');
    await up.press('Enter');
    await expect(status).toContainText('正在按需补取历史');
    await expect(up).toBeDisabled();
    await expect(up).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(status).toContainText('历史读取超时', { timeout: 10000 });
    await expect(archive).toHaveText(original);
    await expect(archive).toBeVisible();
    await expect(up).toBeEnabled();
    await expect(up).toBeFocused();
    expect(app.terminalHistoryReads).toHaveLength(1);
    expect(app.terminalInputs).toEqual([]);
  } finally { hold.resolve(); await app.close(); }
});

for (const id of ['history-new-output', 'history-latest']) test(`returning to live from ${id} puts keyboard focus on the history toolbar`, async ({ page }) => {
  const app = await fixture({ terminalHistory: '快照\n' });
  try {
    const frame = await snapshot(page, app);
    if (id === 'history-new-output') output(app, 'NEW OUTPUT\r\n');
    const button = frame.locator('#' + id);
    await expect(button).toBeVisible();
    await button.press('Enter');
    await expect(frame.locator('#history-archive')).toBeHidden();
    await expect(frame.locator('#history-up')).toBeFocused();
    expect(app.terminalInputs).toEqual([]);
  } finally { await app.close(); }
});

for (const key of ['End', 'Escape']) test(`${key} restores focus after leaving the history snapshot`, async ({ page }) => {
  const app = await fixture({ terminalHistory: '历史快照\n' });
  try {
    const frame = await snapshot(page, app);
    const archive = frame.locator('#history-archive');
    await archive.press(key);
    await expect(archive).toBeHidden();
    await expect(frame.locator('#history-up')).toBeFocused();
    expect(app.terminalHistoryReads).toHaveLength(1);
    expect(app.terminalInputs).toEqual([]);
    expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('search remains local across reconnect, respects IME composition, and caps highlighted matches', async ({ page }) => {
  const app = await fixture({ terminalHistory: '中文 中文\n' + 'a '.repeat(2500) });
  try {
    const frame = await snapshot(page, app); await frame.locator('#history-tools-toggle').click(); const query = page.locator('#history-query');
    await query.dispatchEvent('compositionstart'); await query.fill('中文');
    await query.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 229, isComposing: true }); await page.waitForTimeout(180);
    await expect(page.locator('#history-find-state')).toContainText('输入中'); expect(await frame.locator('#history-archive mark').count()).toBe(0);
    await query.dispatchEvent('compositionend'); await expect(page.locator('#history-find-state')).toContainText('1/2');
    await query.fill('a'); await expect(page.locator('#history-find-state')).toContainText('1/1000+');
    expect(await frame.locator('#history-archive mark').count()).toBe(1000); const before = await frame.locator('#history-archive').textContent();
    app.disconnectTerminals(); await expect.poll(() => app.terminalConnections).toBe(2); await expect(page.locator('#connection-status')).toContainText('终端在线');
    await expect(query).toHaveValue('a'); await expect(page.locator('#history-find-state')).toContainText('1/1000+');
    expect(await frame.locator('#history-archive').textContent()).toBe(before); expect(await frame.evaluate(() => window.terminalInstances)).toBe(1);
    expect(app.terminalHistoryReads.length).toBe(1); expect(app.terminalInputs).toEqual([]);
    await query.dispatchEvent('compositionstart'); await query.fill('中文');
    await frame.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
    await frame.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await expect(page.locator('#connection-status')).toContainText('终端在线'); await expect(page.locator('#history-find-state')).toContainText('1/2');
    await expect(query).toHaveValue('中文'); expect(app.terminalHistoryReads.length).toBe(1); expect(app.terminalInputs).toEqual([]);
    expect(await frame.evaluate(() => [localStorage, sessionStorage].every(storage => Object.values(storage).every(value => !String(value).includes('中文 中文'))))).toBe(true);
  } finally { await app.close(); }
});

test('a delayed clipboard denial cannot reopen the copy dialog or focus a hidden field after returning live', async ({ page }) => {
  const app = await fixture({ terminalHistory: 'COPY-REQUEST-ONLY\n' });
  try {
    const frame = await snapshot(page, app); await frame.locator('#history-tools-toggle').click();
    await frame.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => new Promise((_resolve, reject) => { window.denyHistoryCopy = reject; }) } }));
    await page.locator('#history-copy-all').click(); await expect(page.locator('#history-copy-all')).toBeDisabled();
    await frame.locator('#history-latest').click(); await frame.evaluate(() => window.denyHistoryCopy(new Error('denied'))); await page.waitForTimeout(100);
    await expect(page.locator('#history-tools')).toBeVisible(); await expect(page.locator('#history-copy-manual')).toBeHidden();
    expect(await frame.evaluate(() => document.activeElement.id)).not.toBe('history-copy-text');
    expect(app.terminalInputs).toEqual([]); expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('reopened history tools do not wait for a previous clipboard permission request', async ({ page }) => {
  const app = await fixture({ terminalHistory: 'history snapshot\n' });
  try {
    const frame = await snapshot(page, app);
    await frame.evaluate(() => {
      window.copies = [];
      navigator.clipboard.writeText = () => new Promise((resolve, reject) => window.copies.push({ resolve, reject }));
    });
    const toggle = frame.locator('#history-tools-toggle'), copy = page.locator('#history-copy-all');
    await toggle.click(); await copy.click(); await expect(copy).toBeDisabled();
    await page.locator('#history-tools-close').click(); await toggle.click();
    await expect(copy).toBeEnabled({ timeout: 1500 }); await copy.click();
    await frame.evaluate(() => window.copies[0].reject(Error('denied')));
    await expect(copy).toBeDisabled();
    await expect(page.locator('#history-copy-manual')).toBeHidden();
    await frame.evaluate(() => window.copies[1].resolve());
    await expect(copy).toBeEnabled();
    await expect(page.locator('#history-find-state')).toContainText('已复制当前快照');
    expect(app.terminalInputs).toEqual([]);
  } finally { await app.close(); }
});

test('exporting a snapshot retires an older copy fallback without interrupting the terminal', async ({ page }) => {
  const app = await fixture({ terminalHistory: '导出的终端快照\n' });
  try {
    const frame = await snapshot(page, app);
    await frame.evaluate(() => {
      navigator.clipboard.writeText = () => new Promise((_, reject) => { window.denyCopy = reject; });
    });
    await frame.locator('#history-tools-toggle').click();
    await page.locator('#history-copy-all').click();
    const download = page.waitForEvent('download');
    await page.locator('#history-download').click();
    expect((await download).suggestedFilename()).toBe('codex-terminal-history.txt');
    await frame.evaluate(async () => {
      window.denyCopy(Error('old denial'));
      await new Promise(resolve => requestAnimationFrame(resolve));
    });
    expect(await page.locator('#history-copy-manual').isVisible()).toBe(false);
    await expect(page.locator('#history-find-state')).toContainText('已导出');
    await expect(page.locator('#history-copy-all')).toBeEnabled();
    expect(app.terminalInputs).toEqual([]);
  } finally { await app.close(); }
});

test('history navigation during asynchronous rendering wins over the initial scroll position', async ({ page }) => {
  const app = await fixture({ terminalHistory: 'FIND-ME-FIRST\n' + 'slow history row\n'.repeat(2400) });
  try {
    const frame = await login(page, app);
    await frame.evaluate(() => {
      const Native = window.MessageChannel;
      window.MessageChannel = class extends Native {
        constructor() {
          super();
          if (!document.getElementById('history-archive').hasAttribute('aria-busy')) return;
          window.MessageChannel = Native;
          const port = this.port2, post = port.postMessage.bind(port);
          port.postMessage = (...args) => {
            port.postMessage = post;
            window.releaseRender = () => post(...args);
          };
        }
      };
    });
    await frame.locator('#history-up').click();
    await frame.waitForFunction(() => !!window.releaseRender, null, { timeout: 4000 });
    await frame.locator('#history-tools-toggle').click();
    await page.locator('#history-query').fill('FIND-ME-FIRST');
    await page.locator('#history-query').press('Enter');
    await frame.evaluate(() => window.releaseRender());
    await expect(page.locator('#history-find-state')).toContainText('1/1');
    const archive = frame.locator('#history-archive');
    await expect(archive.locator('mark[data-current=true]')).toHaveText('FIND-ME-FIRST');
    expect(await archive.evaluate(root => {
      const match = root.querySelector('mark[data-current=true]').getBoundingClientRect();
      return match.bottom > root.getBoundingClientRect().top && match.top < root.getBoundingClientRect().bottom;
    })).toBe(true);
    expect(app.terminalInputs).toEqual([]);
  } finally { await app.close(); }
});
