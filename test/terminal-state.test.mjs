import test from 'node:test';
import assert from 'node:assert/strict';
import { createTerminalState, validateTerminalCatalog, terminalChoices, DRAFT_LIMIT, DRAFT_SLOTS, STATE_LIMIT, TERMINAL_STATE_KEY } from '../panel/public/terminal-state.js';
const main = { id: 'main', token: '%0:4000' }, auxiliary = { id: 'aux1', token: '%1:4100' }, current = { id: '', token: '' };
function memory() { const map = new Map(); return { map, getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) }; }

test('catalog validation rejects ambiguous slots and counts a split terminal against capacity', () => {
  const first = { ...main, supported: true, name: '主终端' }, split = { id: 'aux1', supported: false, token: null, name: '分屏' };
  const slots = [first, split].map(({ id, name }) => ({ id, name }));
  const catalog = { limit: 2, slots, terminals: [split, first] };
  validateTerminalCatalog(catalog);
  const entries = terminalChoices(catalog.terminals, slots, catalog.limit);
  assert.deepEqual(entries.map(item => item.id), ['main', 'aux1', 'new']);
  assert.equal(entries.at(-1).supported, false);
  assert.throws(() => validateTerminalCatalog({ ...catalog, terminals: [first, first] }), /终端列表/);
  assert.throws(() => validateTerminalCatalog({ ...catalog, slots: [...slots].reverse() }), /终端位置/);
  assert.throws(() => validateTerminalCatalog({ ...catalog, terminals: [{ ...split, token: auxiliary.token }] }), /终端列表/);
});

test('cleanup retains drafts for a temporarily split session and removes only confirmed stale identities', () => {
  const storage = memory(), state = createTerminalState(storage);
  const split = [main, { id: auxiliary.id, supported: false, token: null }];
  state.save(auxiliary, 'unsent'); state.choose(main);
  assert.equal(state.stale(split, main), 0);
  state.save({ id: 'aux2', token: '%2:4200' }, 'ended');
  assert.equal(state.stale(split, main), 1);
  state.clearStale(split, main);
  assert.equal(createTerminalState(storage).read(auxiliary), 'unsent');
  assert.equal(state.stale([main, auxiliary], main), 0);
  assert.equal(state.stale([main, { ...auxiliary, token: '%3:4300' }], main), 1);
});

test('shared-origin nodes with identical pane identities keep independent drafts and do not adopt unscoped legacy text', () => {
  const storage = memory(); Object.defineProperty(storage, 'length', { get: () => storage.map.size }); storage.key = index => [...storage.map.keys()][index] ?? null;
  createTerminalState(storage).save(main, 'legacy machine draft');
  const a = createTerminalState(storage, 'a'.repeat(32)), b = createTerminalState(storage, 'b'.repeat(32));
  assert.equal(a.read(main), ''); a.save(main, 'node A'); a.choose(main); assert.equal(b.read(main), ''); assert.equal(b.selection, null);
  b.save(main, 'node B'); assert.equal(createTerminalState(storage, 'a'.repeat(32)).read(main), 'node A');
  assert.equal(createTerminalState(storage, 'b'.repeat(32)).read(main), 'node B'); assert.equal(createTerminalState(storage).read(main), 'legacy machine draft');
});

test('node draft persistence has bounded namespace count and preserves prior nodes instead of evicting unsent text', () => {
  const storage = memory(); Object.defineProperty(storage, 'length', { get: () => storage.map.size }); storage.key = index => [...storage.map.keys()][index] ?? null;
  for (let n = 0; n < 16; n++) createTerminalState(storage, n.toString(16).padStart(32, '0')).save(main, 'keep');
  const next = createTerminalState(storage, 'f'.repeat(32)); next.save(main, 'still available in this tab'); assert.equal(next.persistenceFailed, true); assert.equal(next.read(main), 'still available in this tab'); assert.equal(storage.length, 16);
  assert.equal(createTerminalState(storage, '0'.repeat(32)).read(main), 'keep');
});

test('a new node draft can reclaim a selection-only record at the node limit', () => {
  const storage = memory(); Object.defineProperty(storage, 'length', { get: () => storage.map.size }); storage.key = index => [...storage.map.keys()][index] ?? null;
  const id = n => n.toString(16).padStart(32, '0');
  for (let n = 0; n < 16; n++) {
    const state = createTerminalState(storage, id(n)); state.choose(main);
    if (n !== 9) state.save(main, 'keep ' + n);
  }
  const next = createTerminalState(storage, id(16));
  next.save(main, 'new draft');
  assert.equal(next.persistenceFailed, false);
  assert.equal(storage.length, 16);
  assert.equal(createTerminalState(storage, id(16)).read(main), 'new draft');
  for (let n = 0; n < 16; n++) assert.equal(createTerminalState(storage, id(n)).read(main), n === 9 ? '' : 'keep ' + n);
  assert.equal(createTerminalState(storage, id(9)).selection, null);
});

test('terminal drafts and selection survive reconstruction without crossing identities', () => {
  const storage = memory(), state = createTerminalState(storage);
  assert.equal(state.save(main, '主终端\n中文'), true); state.save(auxiliary, '日志'); state.choose(auxiliary);
  const restored = createTerminalState(storage);
  assert.deepEqual(restored.selection, auxiliary); assert.equal(restored.read(main), '主终端\n中文'); assert.equal(restored.read(auxiliary), '日志');
  assert.equal(restored.read({ ...auxiliary, token: '%1:4200' }), '');
});
test('all eight user terminals and the current window retain separate bounded drafts', () => {
  const storage = memory(), state = createTerminalState(storage);
  const identities = [current, main, ...Array.from({ length: 7 }, (_, index) => ({ id: `aux${index + 1}`, token: `%${index + 1}:${4100 + index}` }))];
  for (const identity of identities) assert.equal(state.save(identity, `草稿 ${identity.id}`), true);
  state.choose(identities.at(-1));
  const restored = createTerminalState(storage);
  for (const identity of identities) assert.equal(restored.read(identity), `草稿 ${identity.id}`);
  assert.deepEqual(restored.selection, identities.at(-1));
  assert.equal(restored.choose({ id: 'aux8', token: '%8:4200' }), false);
});
test('draft slots, individual text and escaped serialized state have explicit bounds', () => {
  const storage = memory(), state = createTerminalState(storage), identities = Array.from({ length: DRAFT_SLOTS }, (_, index) => ({ id: 'aux1', token: `%1:${4100 + index}` }));
  for (const identity of identities) assert.equal(state.save(identity, '\0'.repeat(DRAFT_LIMIT)), true);
  assert.equal(state.save({ id: 'aux2', token: '%2:5000' }, '超过容量'), false);
  assert.equal(state.save(identities[0], 'x'.repeat(DRAFT_LIMIT + 1)), false);
  assert.equal(state.read(identities[0]).length, DRAFT_LIMIT); assert.ok(storage.getItem(TERMINAL_STATE_KEY).length <= STATE_LIMIT);
  state.save(identities[1], ''); assert.equal(state.save({ id: 'aux2', token: '%2:5000' }, '新草稿'), true);
});
test('legacy draft migration adopts an unassigned draft once and never overwrites an existing terminal draft', () => {
  const storage = memory(); storage.setItem('codex-cloud.draft', '旧版草稿');
  const state = createTerminalState(storage); assert.equal(state.read(current), '旧版草稿');
  assert.equal(state.adoptWindow(main), true); assert.equal(state.read(main), '旧版草稿'); assert.equal(state.read(current), '');
  assert.equal(storage.getItem('codex-cloud.draft'), null);
  state.save(current, '另一份草稿'); assert.equal(state.adoptWindow(main), false); assert.equal(state.read(current), '另一份草稿');
});
test('stale cleanup preserves live and currently edited drafts', () => {
  const state = createTerminalState(memory()); const old = { id: 'aux2', token: '%2:4200' };
  state.save(main, '保留'); state.save(auxiliary, '仍在编辑'); state.save(old, '过期'); state.save(current, '未指定');
  assert.equal(state.stale([main], auxiliary), 1); state.clearStale([main], auxiliary);
  assert.equal(state.read(main), '保留'); assert.equal(state.read(auxiliary), '仍在编辑'); assert.equal(state.read(old), ''); assert.equal(state.read(current), '未指定');
});
test('storage denial preserves bounded drafts in memory and reports persistence failure', () => {
  const storage = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } };
  const state = createTerminalState(storage); assert.equal(state.save(main, '不要丢失'), true); state.choose(main);
  assert.equal(state.read(main), '不要丢失'); assert.equal(state.persistenceFailed, true);
});
test('draft export includes the editor that exhausted its slots and never mutates retained drafts', () => {
  const state = createTerminalState(memory(), 'a'.repeat(32));
  for (let i = 0; i < DRAFT_SLOTS; i++) state.save({ id: 'main', token: `%${i}:${4000 + i}` }, `旧草稿 ${i}`);
  assert.equal(state.hasDrafts, true); assert.equal(state.save(current, '尚未存入的文字'), false);
  const exported = state.snapshot(current, '尚未存入的文字');
  assert.equal(exported.drafts.length, 10); assert.equal(exported.nodeId, 'a'.repeat(32));
  assert.equal(exported.drafts.at(-1).text, '尚未存入的文字');
  exported.drafts[0].text = 'changed'; assert.equal(state.read({ id: 'main', token: '%0:4000' }), '旧草稿 0');
  assert.throws(() => state.snapshot(current, 'x'.repeat(DRAFT_LIMIT + 1)));
});
test('malformed identities and oversized saved state cannot restore an unsafe target', () => {
  const storage = memory(); storage.setItem(TERMINAL_STATE_KEY, ' '.repeat(STATE_LIMIT + 1));
  const state = createTerminalState(storage); assert.equal(state.selection, null);
  assert.equal(state.choose({ id: 'main', token: 'untrusted' }), false); assert.equal(state.save({ id: '__proto__', token: '%0:1' }, 'bad'), false);
});

test('a failed node draft write restores the selection reclaimed for that write', () => {
  const storage = memory();
  Object.defineProperty(storage, 'length', { get: () => storage.map.size });
  storage.key = index => [...storage.map.keys()][index] ?? null;
  const node = n => n.toString(16).padStart(32, '0');
  for (let i = 0; i < 16; i++) createTerminalState(storage, node(i)).choose(main);
  const before = new Map(storage.map);
  const save = storage.setItem;
  storage.setItem = (key, value) => {
    if (value.length > 256) throw Error('quota exceeded');
    save(key, value);
  };
  const next = createTerminalState(storage, node(16));
  next.save(main, 'x'.repeat(500));
  assert.equal(next.persistenceFailed, true);
  assert.equal(next.read(main).length, 500);
  assert.equal(storage.length, 16);
  assert.deepEqual(storage.map, before);
  storage.setItem = save;
  next.save(main, 'saved');
  assert.equal(next.persistenceFailed, false);
  assert.equal(createTerminalState(storage, node(16)).read(main), 'saved');
  assert.equal(storage.length, 16);
});
