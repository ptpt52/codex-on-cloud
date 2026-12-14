const $ = id => document.getElementById(id);
const labels = { offline: '离线', connecting: '接入中', authenticated: '认证中', online: '在线', grace: '断线恢复', revoked: '已撤销', expired: '已过期' };
let csrf = '', keys = new Map(), revision = 0, timer, loading, controller, epoch = 0, suspended = false, fresh = false, writing = false, target, pendingAction;
const rows = new Map();
const dialogTriggers = new WeakMap(), pendingCopies = new WeakMap();
const date = value => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '从未';
const localTime = value => { const d = new Date(value); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const modalOpen = () => !!document.querySelector('dialog[open], .node-row details[open]');
function view(id) { for (const name of ['state-view', 'login-view', 'center-view']) $(name).hidden = name !== id; }
function message(text = '', error = false) { pendingCopies.delete($('list-message')); $('list-message').textContent = text; $('list-message').className = error ? 'error' : 'muted'; }
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const loginResponse = value => typeof value.username === 'string' && value.username.length <= 100 && /^[a-f0-9]{48}$/.test(value.csrf);
const keyResponse = value => object(value) && /^[a-f0-9]{32}$/.test(value.id) && typeof value.name === 'string' && value.name.length <= 80 && /^[a-z0-9-]{1,48}$/.test(value.slug) && value.path === '/node/' + value.slug + '/' && Object.hasOwn(labels, value.status);
function validResponse(path, method, value) {
  if (!object(value)) return false;
  if (['/api/login', '/api/me'].includes(path)) return loginResponse(value);
  if (path === '/api/overview') return loginResponse(value) && Number.isSafeInteger(value.revision) && object(value.status) &&
    ['onlineNodes', 'connectingNodes', 'graceNodes', 'activeKeys', 'totalKeys'].every(key => Number.isSafeInteger(value.status[key]) && value.status[key] >= 0) && Array.isArray(value.keys) && value.keys.every(keyResponse);
  if (method === 'POST' && (path === '/api/keys' || /^\/api\/keys\/[a-f0-9]{32}\/reissue$/.test(path))) return keyResponse(value) && /^coc_[A-Za-z0-9_-]{43}$/.test(value.key);
  if (/^\/api\/keys\/[a-f0-9]{32}$/.test(path)) {
    return keyResponse(value) && path === '/api/keys/' + value.id &&
      (method !== 'DELETE' || (value.status === 'revoked' && Number.isSafeInteger(value.revokedAt) && value.revokedAt > 0));
  }
  return value.ok === true;
}
async function api(path, { method = 'GET', body, signal } = {}) {
  const timeout = AbortSignal.timeout(10000), headers = { accept: 'application/json' };
  if (method !== 'GET') headers['x-csrf-token'] = csrf;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch('/admin' + path, { method, credentials: 'same-origin', headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  const value = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(Error(typeof value?.error === 'string' ? value.error : '请求失败'), { status: response.status });
  if (!validResponse(path, method, value)) throw Object.assign(Error('服务响应不完整，请刷新核对操作结果'), { outcome: 'unknown' });
  return value;
}
function schedule() {
  clearTimeout(timer);
  if (!suspended && !$('center-view').hidden && !document.hidden && !modalOpen() && !writing) timer = setTimeout(() => void load(), 5000);
}
function cancelOverview() {
  controller?.abort(); controller = loading = undefined;
  $('refresh').disabled = $('retry').disabled = false;
}
function endSession() {
  epoch++; cancelOverview(); clearTimeout(timer); fresh = writing = false; csrf = ''; keys.clear(); target = pendingAction = null; rows.clear(); $('key-list').replaceChildren();
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  clearSecret(); $('password').value = ''; $('login-form').querySelector('button[type="submit"]').disabled = false; view('login-view'); permissions();
}
function permissions() {
  $('new-key').disabled = suspended || !fresh || writing;
  $('logout').disabled = suspended || writing;
  for (const button of document.querySelectorAll('dialog button[type="submit"]')) button.disabled = suspended || !fresh || writing;
  for (const field of document.querySelectorAll('dialog form input, dialog form select')) {
    field.disabled = suspended || !fresh || writing || (field.type === 'datetime-local' && !field.required);
  }
  for (const button of document.querySelectorAll('[data-manage]')) button.disabled = suspended || !fresh || writing;
}
async function load() {
  if (suspended) return;
  if (loading) return loading;
  if (!$('state-view').hidden && !$('retry').hidden) {
    $('state-title').textContent = '正在加载管理中心';
    $('state-message').textContent = '正在检查登录和节点状态…';
    $('retry').hidden = true;
  }
  const request = controller = new AbortController(); $('refresh').disabled = true; $('retry').disabled = true;
  loading = (async () => {
    try {
      const value = await api('/api/overview', { signal: request.signal });
      if (controller !== request) return;
      const next = new Map(value.keys.map(item => [item.id, item]));
      if (next.size !== value.keys.length || next.size !== value.status.totalKeys || new Set(value.keys.map(item => item.slug)).size !== next.size) {
        throw Error('节点列表不一致，请刷新核对');
      }
      csrf = value.csrf; revision = value.revision; keys = next; fresh = true;
      $('center-host').textContent = value.host;
      const status = value.status;
      for (const [id, count] of [['online-count', status.onlineNodes], ['connecting-count', status.connectingNodes], ['grace-count', status.graceNodes], ['active-count', status.activeKeys]]) $(id).textContent = count;
      $('total-count').textContent = '共 ' + status.totalKeys + ' 个'; $('turn-state').textContent = value.turn ? '已配置' : '未配置';
      $('connection-state').textContent = '已更新'; $('connection-state').className = 'status online'; message(); render(); view('center-view');
    } catch (error) {
      if (controller !== request) return;
      fresh = false;
      if (error.status === 401) endSession();
      else if (!$('center-view').hidden) { $('connection-state').textContent = '数据待刷新'; $('connection-state').className = 'status warning'; message('刷新失败：' + error.message + '。当前显示上次数据，请刷新后再管理节点。', true); }
      else { view('state-view'); $('state-title').textContent = '暂时无法加载管理中心'; $('state-message').textContent = error.message + '。请重试或返回节点首页。'; $('retry').hidden = false; }
    } finally { if (controller === request) { controller = loading = null; $('refresh').disabled = false; $('retry').disabled = false; permissions(); schedule(); } }
  })();
  return loading;
}
function element(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; }
function makeRow(id) {
  const row = element('article', 'node-row'); row.setAttribute('role', 'listitem'); row.dataset.id = id;
  const info = element('div', 'node-info'), name = element('h3'), path = element('span', 'mono'), state = element('span', 'status'), expiry = element('span', 'node-expiry');
  info.append(name, path); const meta = element('div', 'node-meta'); meta.append(state, expiry);
  const actions = element('div', 'node-actions'), enter = element('a', 'primary node-enter', '进入节点'), copy = element('button', 'quiet', '复制地址');
  copy.type = 'button'; copy.addEventListener('click', () => { const item = keys.get(id); if (item) void copyText(new URL(item.path, location.origin).href, $('list-message')); });
  enter.addEventListener('click', event => { if (enter.getAttribute('aria-disabled') === 'true') event.preventDefault(); });
  const more = element('details', 'node-more'), summary = element('summary', 'quiet', '更多'), menu = element('div', 'node-menu');
  for (const [action, text] of [['details', '查看详情'], ['edit', '修改名称 / 有效期'], ['reissue', '重新授权'], ['disconnect', '断开连接'], ['revoke', '撤销授权']]) {
    const button = element('button', action === 'revoke' ? 'danger-text' : 'quiet', text); button.type = 'button'; button.dataset.action = action; if (action !== 'details') button.dataset.manage = '';
    button.addEventListener('click', () => { const item = keys.get(id); more.open = false; if (item) openAction(action, item, summary); }); menu.append(button);
  }
  more.append(summary, menu); more.addEventListener('toggle', () => { if (more.open) for (const other of document.querySelectorAll('.node-more[open]')) if (other !== more) other.open = false; schedule(); }); actions.append(enter, copy, more); row.append(info, meta, actions);
  return { row, name, path, state, expiry, enter, menu, more };
}
function render() {
  const query = $('search').value.trim().toLocaleLowerCase(), filter = $('filter').value;
  const filtered = [...keys.values()].filter(item => {
    const history = ['revoked', 'expired'].includes(item.status);
    return (!query || (item.name + ' ' + item.path).toLocaleLowerCase().includes(query)) && (filter === 'all' || filter === 'current' && !history || filter === 'history' && history || filter === 'connecting' && ['connecting', 'authenticated'].includes(item.status) || filter === item.status);
  }).sort((a, b) => (['online', 'connecting', 'authenticated', 'grace', 'offline', 'expired', 'revoked'].indexOf(a.status) - ['online', 'connecting', 'authenticated', 'grace', 'offline', 'expired', 'revoked'].indexOf(b.status)) || a.name.localeCompare(b.name, 'zh-CN'));
  const visible = new Set(filtered.map(item => item.id));
  for (const [id, parts] of rows) if (!keys.has(id)) { parts.row.remove(); rows.delete(id); }
  let previous = null;
  for (const item of filtered) {
    let p = rows.get(item.id); if (!p) { p = makeRow(item.id); rows.set(item.id, p); }
    // Preserve nodes and focused controls across polling; only move changed order.
    p.row.hidden = false;
    if (p.name.textContent !== item.name) p.name.textContent = item.name;
    p.path.textContent = item.path; p.state.textContent = labels[item.status] || item.status;
    p.state.className = 'status ' + (item.status === 'online' ? 'online' : ['connecting', 'authenticated', 'grace'].includes(item.status) ? 'warning' : ['revoked', 'expired'].includes(item.status) ? 'error' : 'neutral');
    p.expiry.textContent = item.revokedAt ? '授权已撤销' : item.expiresAt === null ? '无限期' : '到期 ' + date(item.expiresAt);
    p.enter.href = item.path; p.enter.setAttribute('aria-disabled', String(item.status !== 'online')); p.enter.tabIndex = item.status === 'online' ? 0 : -1; p.enter.title = item.status === 'online' ? '进入 ' + item.name : '节点在线后可进入';
    p.menu.querySelector('[data-action="disconnect"]').hidden = !item.session || ['revoked', 'expired'].includes(item.status);
    p.menu.querySelector('[data-action="revoke"]').hidden = !!item.revokedAt;
    const expected = previous ? previous.nextElementSibling : $('key-list').firstElementChild;
    if (expected !== p.row) { const focused = p.row.contains(document.activeElement) ? document.activeElement : null; $('key-list').insertBefore(p.row, expected); focused?.focus({ preventScroll: true }); }
    previous = p.row;
  }
  for (const [id, parts] of rows) if (!visible.has(id)) {
    // Keyboard filtering can hide the open menu without an outside click.
    parts.more.open = false; parts.row.hidden = true;
  }
  $('empty').hidden = keys.size !== 0; $('no-results').hidden = keys.size === 0 || filtered.length !== 0; $('result-count').textContent = '显示 ' + filtered.length + ' / ' + keys.size + ' 个'; permissions();
}
function resetDialog(dialog) {
  dialog.querySelectorAll('[role="alert"]').forEach(node => { node.textContent = ''; });
  dialog.querySelectorAll('.reconcile').forEach(node => { node.hidden = true; });
  dialog.querySelectorAll('button').forEach(node => { node.disabled = false; });
}
function show(dialog, trigger = document.activeElement) { clearTimeout(timer); resetDialog(dialog); dialogTriggers.set(dialog, trigger); dialog.showModal(); }
function restoreDialogFocus(dialog) {
  if (dialog.open || writing || $('center-view').hidden || document.querySelector('dialog[open]')) return;
  const trigger = dialogTriggers.get(dialog);
  const destination = trigger?.isConnected && !trigger.disabled && trigger.getClientRects().length ? trigger : $('filter');
  destination.focus({ preventScroll: true });
}
function expiryFields(prefix, finite) {
  $(prefix === 'key' ? 'expiry-field' : 'edit-expiry-field').hidden = !finite;
  const input = $(prefix + '-expiry'); input.required = finite; input.disabled = !finite; input.min = localTime(Date.now() + 60000);
}
function expiration(prefix, infinite) {
  if (infinite) return { neverExpires: true, expiresAt: null };
  const value = new Date($(prefix + '-expiry').value).getTime();
  if (!Number.isSafeInteger(value) || value <= Date.now()) throw Error('请选择有效的未来到期时间');
  return { neverExpires: false, expiresAt: value };
}
function openKey(item, trigger) {
  target = item ? { ...item, revision } : null;
  $('key-form').reset(); $('key-name').value = item?.name || ''; $('key-slug').value = item?.slug || ''; $('key-name').readOnly = !!item; $('key-slug').readOnly = !!item;
  $('key-dialog-title').textContent = item ? '重新授权节点' : '创建节点授权'; $('create-key').textContent = item ? '重新授权并生成 key' : '创建';
  $('key-warning').hidden = !item; $('key-warning').textContent = item ? '将替换“' + item.name + '”的 key。旧 key 和节点凭据失效，新请求立即被阻止，现有隧道在下一次心跳（约 5 秒）关闭。地址 ' + item.path + ' 保持不变；不会结束节点上的终端或桌面任务。请在节点重新执行接入命令。' : '';
  $('key-never-expires').checked = !item?.expiresAt; $('key-expiry').value = item?.expiresAt && item.expiresAt > Date.now() ? localTime(item.expiresAt) : ''; expiryFields('key', !$('key-never-expires').checked); show($('key-dialog'), trigger);
}
function openAction(action, item, trigger) {
  if (action !== 'details' && (!fresh || writing)) return;
  target = { ...item, revision };
  if (action === 'reissue') return openKey(item, trigger);
  if (action === 'edit') { $('edit-name').value = item.name; $('edit-context').textContent = item.path + ' · ' + (item.expiresAt === null ? '无限期' : '到期 ' + date(item.expiresAt)); $('edit-validity').value = 'keep'; $('edit-expiry').value = ''; expiryFields('edit', false); return show($('edit-dialog'), trigger); }
  if (action === 'details') {
    $('details-title').textContent = item.name; const list = $('node-details'); list.replaceChildren();
    for (const [label, value] of [['访问路径', item.path], ['连接状态', labels[item.status]], ['授权有效期', item.expiresAt === null ? '无限期' : date(item.expiresAt)], ['创建时间', date(item.createdAt)], ['撤销时间', date(item.revokedAt)], ['模式', item.session ? item.session.mode === 'terminal' ? '网页终端' : '开发桌面' : '尚无连接'], ['来源', item.session?.source || '—'], ['连接时间', date(item.session?.connectedAt)], ['最近活动', date(item.session?.lastSeenAt)]]) list.append(element('dt', '', label), element('dd', '', value));
    return show($('details-dialog'), trigger);
  }
  const revoke = action === 'revoke'; pendingAction = { path: revoke ? '/api/keys/' + item.id : '/api/nodes/' + item.slug + '/disconnect', method: revoke ? 'DELETE' : 'POST', revision };
  $('confirm-title').textContent = revoke ? '撤销节点授权' : '断开节点连接'; $('confirm-target').textContent = item.name + ' · ' + item.path;
  $('confirm-message').textContent = revoke ? '将使该 key 和节点凭据失效，立即阻止新请求；现有隧道在下一次心跳（约 5 秒）关闭。终端和桌面任务继续运行。以后可在此节点重新授权，保留访问路径。' : '下一次心跳（约 5 秒）关闭当前隧道，保留授权和节点上的终端、桌面任务。节点客户端可能自动重连；要持续阻止接入，请撤销授权。';
  $('confirm-action').textContent = revoke ? '撤销此节点授权' : '断开此节点连接'; show($('confirm-dialog'), trigger);
}
async function mutate(dialog, errorId, action, success) {
  if (suspended || writing || !fresh) return;
  const current = epoch;
  writing = true; clearTimeout(timer); $(errorId).textContent = '';
  dialog.querySelectorAll('button').forEach(button => { button.disabled = true; }); permissions();
  try {
    const value = await action();
    if (current !== epoch) return;
    // A read begun before this write cannot confirm the committed revision.
    cancelOverview();
    dialog.close(); await success?.(value);
    if (current === epoch) await load();
  }
  catch (error) {
    if (current !== epoch) return;
    if (error.status === 401) { endSession(); $('login-message').textContent = '登录已过期，请重新登录并核对节点状态。'; }
    else {
      $(errorId).textContent = error.status && error.status < 500 ? error.message : '操作结果未确认：' + error.message + '。请刷新核对列表后再决定，系统不会自动重试此操作。';
      if (!error.status || error.status >= 500 || error.status === 409) { cancelOverview(); fresh = false; dialog.querySelector('.reconcile').hidden = false; message('操作结果需要核对，请刷新列表后再管理节点。', true); $('connection-state').textContent = '待核对'; $('connection-state').className = 'status warning'; }
    }
  } finally { if (current === epoch) { writing = false; dialog.querySelectorAll('button').forEach(button => { button.disabled = false; }); permissions(); restoreDialogFocus(dialog); schedule(); } }
}
function clearSecret() { pendingCopies.delete($('copy-state')); $('secret-value').textContent = ''; $('join-command').value = ''; $('secret-context').textContent = ''; $('copy-state').textContent = ''; }
function secret(value, reissued) {
  clearSecret();
  $('secret-context').textContent = value.name + ' · ' + value.path; $('secret-value').textContent = value.key;
  $('join-command').value = 'npm run server:join -- --server ' + location.origin + ' --slug ' + value.slug + (reissued ? ' --reauthorize' : '');
  show($('secret-dialog'), dialogTriggers.get($('key-dialog')));
}
async function copyText(text, output) {
  if (suspended) return;
  const request = {}, current = epoch;
  pendingCopies.set(output, request);
  const active = () => current === epoch && pendingCopies.get(output) === request;
  try { await navigator.clipboard.writeText(text); if (active()) { output.textContent = '已复制'; output.classList.remove('error'); } }
  catch { if (active()) output.textContent = '无法自动复制，请手动选择文本复制。'; }
  finally { if (active()) pendingCopies.delete(output); }
}
for (const dialog of document.querySelectorAll('dialog')) {
  // The key is already committed when shown. Waiting for the overview must
  // not prevent the user from dismissing this or another read-only dialog.
  const saving = () => writing && dialog.querySelector('form');
  dialog.addEventListener('cancel', event => { if (saving()) event.preventDefault(); });
  dialog.addEventListener('close', () => { if (dialog.id === 'secret-dialog' && !dialog.open) clearSecret(); restoreDialogFocus(dialog); schedule(); });
  dialog.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => { if (!saving()) dialog.close(); }));
  dialog.querySelector('.reconcile')?.addEventListener('click', () => { dialog.close(); void load(); });
}
// Keep validation feedback inside the modal instead of browser popups that
// can cover adjacent controls (notably Firefox datetime-local validation).
for (const [form, output] of [['key-form', 'key-form-error'], ['edit-form', 'edit-error']]) {
  $(form).addEventListener('invalid', event => {
    event.preventDefault();
    $(output).textContent = event.target.type === 'datetime-local' ? '请选择有效的未来到期时间' : event.target.validationMessage;
    event.target.focus();
  }, true);
}
$('secret-close').addEventListener('click', () => $('secret-dialog').close());
$('copy-secret').addEventListener('click', () => void copyText($('secret-value').textContent, $('copy-state')));
$('copy-command').addEventListener('click', () => void copyText($('join-command').value, $('copy-state')));
$('key-never-expires').addEventListener('change', () => expiryFields('key', !$('key-never-expires').checked));
$('edit-validity').addEventListener('change', () => expiryFields('edit', $('edit-validity').value === 'finite'));
$('new-key').addEventListener('click', () => openKey(undefined, $('new-key')));
$('key-form').addEventListener('submit', event => {
  event.preventDefault(); let expiry;
  try { expiry = expiration('key', $('key-never-expires').checked); } catch (error) { $('key-form-error').textContent = error.message; return; }
  const reissued = !!target, path = target ? '/api/keys/' + target.id + '/reissue' : '/api/keys';
  const body = target ? { ...expiry, revision: target.revision } : { name: $('key-name').value, slug: $('key-slug').value, ...expiry, revision };
  const expected = target || body;
  void mutate($('key-dialog'), 'key-form-error', async () => {
    const value = await api(path, { method: 'POST', body });
    if (value.slug !== expected.slug || value.name !== expected.name.trim() || value.expiresAt !== expiry.expiresAt || (reissued && value.id !== expected.id)) {
      throw Error('授权响应与所选节点不符');
    }
    return value;
  }, value => secret(value, reissued));
});
$('edit-form').addEventListener('submit', event => {
  event.preventDefault(); const body = { name: $('edit-name').value, revision: target.revision };
  try { if ($('edit-validity').value !== 'keep') Object.assign(body, expiration('edit', $('edit-validity').value === 'forever')); } catch (error) { $('edit-error').textContent = error.message; return; }
  const { id, slug, expiresAt } = target;
  const expectedExpiry = Object.hasOwn(body, 'expiresAt') ? body.expiresAt : expiresAt;
  void mutate($('edit-dialog'), 'edit-error', async () => {
    const value = await api('/api/keys/' + id, { method: 'PATCH', body });
    if (value.slug !== slug || value.name !== body.name.trim() || value.expiresAt !== expectedExpiry) {
      throw Error('修改响应与所选节点或有效期不符');
    }
  });
});
$('confirm-form').addEventListener('submit', event => { event.preventDefault(); const action = pendingAction; void mutate($('confirm-dialog'), 'confirm-error', () => api(action.path, { method: action.method, body: { revision: action.revision } })); });
$('login-form').addEventListener('submit', async event => {
  event.preventDefault(); if (suspended) return;
  const current = epoch, button = event.submitter; button.disabled = true;
  try {
    const value = await api('/api/login', { method: 'POST', body: { username: $('username').value, password: $('password').value } });
    if (current !== epoch) return;
    csrf = value.csrf; $('password').value = ''; $('login-message').textContent = '使用中心管理员密码登录。'; $('login-message').className = 'muted'; view('state-view'); await load();
  }
  catch (error) { if (current === epoch) { $('login-message').textContent = error.message; $('login-message').className = 'error'; } }
  finally { if (current === epoch) button.disabled = false; }
});
$('logout').addEventListener('click', async () => {
  if (suspended || writing) return; writing = true; clearTimeout(timer); $('logout').disabled = true; permissions();
  const current = ++epoch, logoutCsrf = csrf; cancelOverview();
  try { await api('/api/logout', { method: 'POST', body: {} }); if (current === epoch) endSession(); }
  catch (error) {
    if (current !== epoch) return;
    // Read back session state when the response is lost; never replay logout.
    let loggedOut = error.status === 401, sameSession = false;
    if (!loggedOut) {
      try { sameSession = (await api('/api/me')).csrf === logoutCsrf; }
      catch (check) { loggedOut = check.status === 401; }
    }
    if (current !== epoch) return;
    if (loggedOut) endSession();
    else if (sameSession) message('退出未完成：' + error.message + '。登录仍保留，可再次点击退出。', true);
    else {
      endSession(); view('state-view');
      $('state-title').textContent = '退出结果未确认';
      $('state-message').textContent = '请重试以核对登录状态。系统不会自动重复退出。';
      $('retry').hidden = false;
    }
  } finally { if (current === epoch) { writing = false; $('logout').disabled = false; $('refresh').disabled = false; $('retry').disabled = false; permissions(); schedule(); } }
});
for (const id of ['refresh', 'retry']) $(id).addEventListener('click', () => void load());
for (const id of ['search', 'filter']) $(id).addEventListener(id === 'search' ? 'input' : 'change', render);
$('clear-filters').addEventListener('click', () => { $('search').value = ''; $('filter').value = 'all'; render(); });
document.addEventListener('click', event => {
  for (const more of document.querySelectorAll('.node-more[open]')) if (!more.contains(event.target)) more.open = false;
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  for (const more of document.querySelectorAll('.node-more[open]')) { more.open = false; more.querySelector('summary').focus(); }
});
document.addEventListener('visibilitychange', () => {
  clearTimeout(timer);
  // A foreground 401 must not clear an unfinished or in-flight login.
  if (!suspended && !document.hidden && $('login-view').hidden && !modalOpen() && !writing) void load();
});
// Cached documents must not retain one-time secrets or accept old callbacks.
// Returning only reads authorization and committed state; writes are never replayed.
window.addEventListener('pagehide', () => { suspended = true; endSession(); view('state-view'); });
window.addEventListener('pageshow', event => {
  if (!suspended && !event.persisted) return;
  suspended = false; view('state-view'); void load();
});
void load();
