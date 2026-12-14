import { TERMINAL_CAPACITY, TERMINAL_IDS } from './terminal-slots.js';

export const TERMINAL_STATE_KEY = 'codex-cloud.terminals.v1';
export const DRAFT_LIMIT = 32768;
export const DRAFT_SLOTS = 9; // current window and eight terminals; stale identities share this bound
export const STATE_LIMIT = 2 * 1024 * 1024; // includes worst-case JSON escaping
export const NODE_DRAFT_LIMIT = 16; // Node inventory is unbounded; browser draft persistence is not.
const ids = new Set(TERMINAL_IDS);
export function validTerminalIdentity(value) {
  return !!value && ((value.id === '' && value.token === '') || (ids.has(value.id) && typeof value.token === 'string' && /^%\d{1,10}:\d{1,10}$/.test(value.token)));
}
export function validateTerminalCatalog(result) {
  if (!result || !Number.isInteger(result.limit) || result.limit < 1 || result.limit > TERMINAL_CAPACITY || !Array.isArray(result.terminals) || result.terminals.length > TERMINAL_CAPACITY || result.terminals.some(item =>
    !TERMINAL_IDS.includes(item?.id) || typeof item.supported !== 'boolean' ||
    (item.supported ? !validTerminalIdentity(item) : item.token !== null) || typeof item.name !== 'string' || item.name.length > 96
  ) || new Set(result.terminals.map(item => item.id)).size !== result.terminals.length) throw new Error('终端列表格式无效，请手动刷新');
  if (result.slots !== undefined && (!Array.isArray(result.slots) || result.slots.length !== result.limit || result.slots.some((item, i) => item?.id !== TERMINAL_IDS[i] || typeof item.name !== 'string' || !item.name || item.name.length > 96))) throw new Error('终端位置格式无效，请手动刷新');
}

export function terminalChoices(terminalCatalog, terminalSlots, maxTerminals) {
  const entries = TERMINAL_IDS.map(id => terminalCatalog.find(item => item.id === id)).filter(Boolean);
  if (terminalSlots.length) entries.push({ id: 'new', name: '新开终端', available: true,
    supported: terminalCatalog.length < maxTerminals && terminalSlots.some(slot => !terminalCatalog.some(item => item.id === slot.id)) });
  return entries;
}

const keyOf = value => value.id ? `${value.id}:${value.token}` : 'window';
const windowIdentity = { id: '', token: '' };
function selectionOnly(raw) {
  if (!raw || raw.length > 256) return false;
  try {
    const value = JSON.parse(raw);
    return value?.version === 1 && Array.isArray(value.drafts) && value.drafts.length === 0 &&
      (value.selection === null || validTerminalIdentity(value.selection));
  } catch { return false; }
}

// Text stays in this browser tab. The server receives neither this state nor
// stale drafts; selecting a target never sends any terminal input.
export function createTerminalState(storage, nodeId = '') {
  if (nodeId && !/^[a-f0-9]{32}$/.test(nodeId)) throw Error('终端节点身份无效');
  const storageKey = nodeId ? TERMINAL_STATE_KEY + '.' + nodeId : TERMINAL_STATE_KEY;
  const drafts = new Map();
  let selection = null, persistenceFailed = false;
  try {
    const raw = storage?.getItem(storageKey);
    if (raw && raw.length <= STATE_LIMIT) {
      const value = JSON.parse(raw);
      if (value?.version === 1 && Array.isArray(value.drafts) && value.drafts.length <= DRAFT_SLOTS) {
        if (validTerminalIdentity(value.selection)) selection = { id: value.selection.id, token: value.selection.token };
        for (const draft of value.drafts) if (validTerminalIdentity(draft) && typeof draft.text === 'string' && draft.text.length <= DRAFT_LIMIT) {
          drafts.set(keyOf(draft), { id: draft.id, token: draft.token, text: draft.text });
        }
      }
    }
    if (!raw && !nodeId) {
      const legacy = storage?.getItem('codex-cloud.draft');
      if (legacy && legacy.length <= DRAFT_LIMIT) drafts.set('window', { ...windowIdentity, text: legacy });
    }
  } catch { persistenceFailed = true; }
  // An unsupported layout still identifies a live slot, but cannot identify
  // its pane. Keep that slot's drafts until a later catalog resolves it.
  function staleKeys(catalog, active) {
    const keys = [];
    for (const [key, draft] of drafts) {
      if (!draft.id || active && keyOf(active) === key) continue;
      if (!catalog.some(item => item.id === draft.id && (item.supported === false || item.token === draft.token))) keys.push(key);
    }
    return keys;
  }
  function persist() {
    const raw = JSON.stringify({ version: 1, selection, drafts: [...drafts.values()] });
    if (raw.length > STATE_LIMIT) { persistenceFailed = true; return; }
    try {
      if (!storage) throw new Error('Session storage unavailable');
      let reclaim;
      if (nodeId) {
        if (!Number.isInteger(storage.length) || storage.length > 256) throw Error('Draft storage metadata limit');
        const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(key => key?.startsWith(TERMINAL_STATE_KEY + '.'));
        const full = !keys.includes(storageKey) && keys.length >= NODE_DRAFT_LIMIT;
        let total = raw.length;
        for (const key of keys) {
          if (key === storageKey) continue;
          const saved = storage.getItem(key);
          const length = saved?.length || 0;
          // When saving text, reclaim a selection-only record before turning
          // down a new draft. A node that contains text never loses its slot.
          if (!reclaim && full && drafts.size && keys.length === NODE_DRAFT_LIMIT && selectionOnly(saved)) reclaim = { key, saved };
          else total += length;
        }
        if (full && !reclaim) throw Error('Node draft limit');
        if (total > STATE_LIMIT) throw Error('Node draft byte limit');
        if (reclaim) storage.removeItem(reclaim.key);
      }
      try { storage.setItem(storageKey, raw); }
      catch (error) {
        // Quota can still reject the larger draft. Restore the bounded
        // selection while storage is writable, keeping the draft in memory.
        if (reclaim) storage.setItem(reclaim.key, reclaim.saved);
        throw error;
      }
      if (!nodeId) storage.removeItem('codex-cloud.draft');
      persistenceFailed = false;
    } catch { persistenceFailed = true; }
  }
  return {
    get selection() { return selection && { ...selection }; },
    get persistenceFailed() { return persistenceFailed; },
    get hasDrafts() { return drafts.size > 0; },
    snapshot(identity, text) {
      if (!validTerminalIdentity(identity) || typeof text !== 'string' || text.length > DRAFT_LIMIT) throw Error('当前草稿过长，请手动复制保护文字');
      const values = [...drafts.values()].filter(draft => keyOf(draft) !== keyOf(identity)).map(draft => ({ ...draft }));
      if (text) values.push({ ...identity, text });
      // At most nine retained drafts plus the one editor that could not be saved.
      return { version: 1, nodeId, selection: { ...identity }, drafts: values };
    },
    read(identity) { return validTerminalIdentity(identity) ? drafts.get(keyOf(identity))?.text || '' : ''; },
    save(identity, text) {
      if (!validTerminalIdentity(identity) || typeof text !== 'string' || text.length > DRAFT_LIMIT) return false;
      const key = keyOf(identity);
      if (text && !drafts.has(key) && drafts.size >= DRAFT_SLOTS) return false;
      if (text) drafts.set(key, { id: identity.id, token: identity.token, text }); else drafts.delete(key);
      persist(); return true;
    },
    choose(identity) {
      if (!validTerminalIdentity(identity)) return false;
      selection = { id: identity.id, token: identity.token }; persist(); return true;
    },
    adoptWindow(identity) {
      if (!validTerminalIdentity(identity) || !identity.id || drafts.has(keyOf(identity))) return false;
      const draft = drafts.get('window');
      if (!draft?.text) return false;
      drafts.delete('window'); drafts.set(keyOf(identity), { ...identity, text: draft.text }); persist(); return true;
    },
    stale(catalog, active) {
      return staleKeys(catalog, active).length;
    },
    clearStale(catalog, active) {
      for (const key of staleKeys(catalog, active)) drafts.delete(key);
      persist();
    },
  };
}
