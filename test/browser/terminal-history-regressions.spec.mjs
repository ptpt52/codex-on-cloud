import { test, expect } from '@playwright/test';
import { browserFixture as fixture } from '../fixture.mjs';

test.use({ serviceWorkers: 'block' });

async function terminal(page, app) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.regressionCopied = text; } } });
    if (window === parent) localStorage.setItem('codex-cloud.display.v1', JSON.stringify({ layout: 2, workspaceLayout: 'top', mode: 'terminal', terminalFontSize: 15, terminalWidthMode: 'viewport' }));
    if (!location.pathname.endsWith('/terminal/index.html')) return;
    let Terminal;
    Object.defineProperty(window, 'Terminal', { configurable: true, get: () => Terminal,
      set: Native => { Terminal = class extends Native { constructor(options) { super(options); window.regressionTerminal = this; } }; } });
  });
  await page.goto(app.config.origin); await page.locator('#password').fill(app.config.password); await page.locator('#login-button').click();
  await expect(page.locator('#connection-status')).toContainText('终端在线');
  return page.frames().find(frame => frame.url().includes('/terminal/index.html'));
}

test('wrapped commands remain searchable and copyable intact without changing their visible row layout', async ({ page }) => {
  const app = await fixture({ mode: 'terminal' });
  try {
    const frame = await terminal(page, app);
    // The connected status can precede the first animation-frame resize.
    // Capture rows only after xterm has left its default startup geometry.
    await expect.poll(() => app.terminalSizes.length).toBeGreaterThan(0);
    const seed = await frame.evaluate(async () => {
      const t = window.regressionTerminal, source = 'LONG-COMMAND-' + Array.from({ length: t.cols }, (_, index) => index.toString(36).padStart(3, '0')).join('');
      const text = source.slice(0, t.cols - 2) + '  ' + source.slice(t.cols);
      await new Promise(resolve => t.write('\x1bc' + text + '\r\nHARD\r\nBREAK', resolve));
      const rows = Array.from({ length: t.buffer.active.length }, (_, index) => t.buffer.active.getLine(index).translateToString(true, 0, t.cols));
      return { text, query: text.slice(t.cols - 4, t.cols + 8), rows };
    });
    await frame.locator('#history-tools-toggle').click(); await page.locator('#history-query').fill(seed.query);
    await expect(frame.locator('#history-archive')).toBeVisible(); await expect(page.locator('#history-find-state')).toContainText('1/1');
    expect((await frame.locator('#history-archive').textContent()).split('\n')).toEqual(seed.rows);
    await page.locator('#history-copy-all').click();
    expect(await frame.evaluate(() => window.regressionCopied)).toContain(seed.text + '\nHARD\nBREAK');
    const selected = await frame.locator('#history-archive').evaluate(element => {
      const selection = getSelection(), range = document.createRange(); range.selectNodeContents(element); selection.removeAllRanges(); selection.addRange(range);
      const event = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() }); element.dispatchEvent(event);
      return { copied: event.clipboardData.getData('text/plain'), visible: selection.toString() };
    });
    const physical = seed.rows.slice(0, seed.rows.indexOf('HARD')).join('\n');
    expect(selected.visible).toContain(physical);
    expect(selected.copied).toBe(selected.visible.replace(physical, seed.text));
    expect(selected.copied).toContain(seed.text + '\nHARD\nBREAK');
    expect(app.terminalInputs).toEqual([]); expect(app.inputCalls).toEqual([]);
  } finally { await app.close(); }
});

test('searching part of an emoji or combining character preserves its glyph and every following column', async ({ page }) => {
  const app = await fixture({ mode: 'terminal' });
  try {
    const frame = await terminal(page, app);
    await frame.evaluate(async () => {
      await new Promise(resolve => window.regressionTerminal.write('\x1bc👩‍💻 👩‍👩‍👧‍👦 👍🏻 ✈️ 🇨🇳 e\u0301 |END|', resolve));
    });
    await frame.locator('#history-tools-toggle').click(); await page.locator('#history-query').fill('|END|');
    await expect(frame.locator('#history-archive')).toBeVisible();
    const positions = () => frame.locator('#history-archive').evaluate(root => {
      const text = root.textContent, origin = root.getBoundingClientRect(), result = [];
      for (const target of ['👩‍💻', '👩‍👩‍👧‍👦', '👍🏻', '✈️', '🇨🇳', 'e\u0301', '|END|']) {
        const start = text.indexOf(target), end = start + target.length, walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), range = document.createRange();
        let node, offset = 0;
        while ((node = walker.nextNode())) {
          if (start >= offset && start < offset + node.length) range.setStart(node, start - offset);
          if (end > offset && end <= offset + node.length) { range.setEnd(node, end - offset); break; }
          offset += node.length;
        }
        const box = range.getBoundingClientRect(); result.push({ target, x: box.left - origin.left + root.scrollLeft, width: box.width });
      }
      return result;
    });
    const before = await positions(), text = await frame.locator('#history-archive').textContent();
    for (const query of ['👩', '💻', '🏻', '\ufe0f', '🇨', '\u0301']) {
      await page.locator('#history-query').fill(query); await expect(page.locator('#history-find-state')).toContainText(/1\/[1-9]/);
      const after = await positions();
      expect(await frame.locator('#history-archive').textContent()).toBe(text);
      for (let index = 0; index < before.length; index++) {
        // WebKit rounds inline-block fragments independently, within one CSS
        // pixel. Splitting a glyph used to move it by an entire terminal cell.
        expect(Math.abs(after[index].x - before[index].x), `${query}: ${before[index].target} position`).toBeLessThanOrEqual(1);
        expect(Math.abs(after[index].width - before[index].width), `${query}: ${before[index].target} width`).toBeLessThanOrEqual(1);
      }
      await page.locator('#history-find-next').click();
      expect(await frame.locator('#history-archive mark[data-current="true"]').count()).toBeGreaterThan(0);
    }
    expect(app.terminalInputs).toEqual([]);
  } finally { await app.close(); }
});

test('local snapshots preserve every underline style and adjacent underline colors through search', async ({ page }) => {
  const app = await fixture({ mode: 'terminal' });
  try {
    const frame = await terminal(page, app);
    await frame.evaluate(async () => {
      const source = Array.from({ length: 5 }, (_, index) => `\x1b[0;4:${index + 1};58:2::255:0:0mR${index + 1}\x1b[58:2::0:128:255mB${index + 1}\x1b[0m `).join('') + '\x1b[1;4;58;5;1mP\x1b[0m';
      await new Promise(resolve => window.regressionTerminal.write('\x1bc' + source, resolve));
    });
    const styles = archive => frame.evaluate(archive => {
      const root = document.querySelector(archive ? '#history-archive' : '.xterm-rows'), walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), result = [];
      let node;
      while ((node = walker.nextNode())) {
        const css = getComputedStyle(node.parentElement);
        for (const char of node.textContent) if (/[RB1-5P]/.test(char)) result.push({ char, line: css.textDecorationLine, style: css.textDecorationStyle, color: css.textDecorationColor });
      }
      return result;
    }, archive);
    await expect.poll(async () => (await styles(false)).length).toBe(21);
    const live = await styles(false);
    await frame.locator('#history-tools-toggle').click(); await page.locator('#history-query').fill('R');
    await expect(frame.locator('#history-archive')).toBeVisible(); await expect(page.locator('#history-find-state')).toContainText('1/5');
    expect(await styles(true)).toEqual(live);
    await page.locator('#history-query').fill('B'); await expect(page.locator('#history-find-state')).toContainText('1/5');
    expect(await styles(true)).toEqual(live);
    expect(app.terminalInputs).toEqual([]);
  } finally { await app.close(); }
});

test('large history yields to browser events, cancels cleanly and reuses the grid for searches', async ({ page }) => {
  const app = await fixture({ mode: 'terminal' });
  try {
    const frame = await terminal(page, app);
    const result = await frame.evaluate(async () => {
      const { parseHistoryStyles, createHistoryGrid, renderHistoryRunsAsync, highlightHistoryRuns, findHistoryMatches } = await import('/terminal/terminal-history-style.js');
      const host = document.getElementById('terminal'), pre = document.createElement('pre'); host.append(pre);
      const source = ('中文 ABC123 👩‍💻 e\u0301\n').repeat(6000), parsed = parseHistoryStyles(source), grid = createHistoryGrid(window.regressionTerminal, host);
      pre.textContent = 'ORIGINAL';
      const controller = new AbortController(), cancelled = renderHistoryRunsAsync(pre, parsed, grid, { signal: controller.signal });
      controller.abort();
      const aborted = await cancelled.then(() => false, error => error.name === 'AbortError'), untouched = pre.textContent === 'ORIGINAL';
      let turns = 0; const timer = setInterval(() => turns++, 0);
      await renderHistoryRunsAsync(pre, parsed, grid); clearInterval(timer);
      const first = pre.firstChild, same = pre.textContent === source;
      const a = highlightHistoryRuns(pre, parsed, findHistoryMatches(source, '💻').matches);
      const emojiWhole = a.every(group => group.every(mark => mark.textContent === '👩‍💻'));
      const b = highlightHistoryRuns(pre, parsed, findHistoryMatches(source, 'ABC').matches);
      const reused = first === pre.firstChild && pre.textContent === source && b.length === 1000;
      highlightHistoryRuns(pre, parsed); const cleared = !pre.querySelector('mark') && pre.textContent === source;
      pre.remove(); return { aborted, untouched, turns, same, emojiWhole, reused, cleared };
    });
    expect(result).toMatchObject({ aborted: true, untouched: true, same: true, emojiWhole: true, reused: true, cleared: true });
    expect(result.turns).toBeGreaterThan(0); expect(app.terminalInputs).toEqual([]);
  } finally { await app.close(); }
});
