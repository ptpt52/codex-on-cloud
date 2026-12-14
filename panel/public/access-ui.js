import { entryURL } from './entry-path.js';

export function createAccessUI({ api, allowed, canUnlock, needsUnlock, lockEnabled, claim, changed, recheck, activity = () => {}, toast }) {
  const $ = id => document.getElementById(id), dialog = $('access-dialog'), unlockDialog = $('unlock-dialog'), confirmation = $('access-confirm');
  const lockButton = $('screen-lock-button');
  const retry = $('access-retry');
  let controller, unlockController, lockController, busy = false, loading = false, current, confirmResolve, sharedCredential, savingSection = '';
  const clearSharing = () => { $('temporary-share').value = ''; $('temporary-share').hidden = true; sharedCredential = null; $('temporary-copy').disabled = true; };
  const clearPasswords = () => { $('screen-lock-password').value = $('temporary-password').value = ''; clearSharing(); };
  function closeConfirmation() { if (confirmation.open) confirmation.close(); if (confirmResolve) { const resolve = confirmResolve; confirmResolve = null; resolve(false); } }
  function retireLock() { lockController?.abort(); lockController = null; }
  function update() {
    // A poll may confirm the lock before the write reply arrives. A later
    // unlock belongs to a new viewer and must not receive that old reply.
    if (lockController && !allowed()) retireLock();
    $('access-actions').hidden = !allowed();
    lockButton.hidden = !allowed() || !lockEnabled();
    lockButton.disabled = !!lockController || busy;
    const lockLabel = lockController ? '正在锁定…' : '立即锁定';
    if (lockButton.textContent !== lockLabel) lockButton.textContent = lockLabel;
    if (!allowed() && dialog.open) dialog.close();
    if ((!canUnlock() || !needsUnlock()) && unlockDialog.open) unlockDialog.close();
    for (const id of ['screen-lock-save', 'temporary-save']) $(id).disabled = busy || loading || !current || !allowed();
    const disabled = busy || loading || !current || !allowed();
    if (!loading) retry.hidden = !!current || busy || !dialog.open || !allowed();
    retry.setAttribute('aria-disabled', String(loading));
    for (const input of dialog.querySelectorAll('.access-form input, .access-form select')) input.disabled = disabled;
    $('screen-lock-password').disabled = disabled || !$('screen-lock-enabled').checked;
    $('screen-lock-password').required = $('screen-lock-enabled').checked && !!current && !current.screen.configured;
    const temporaryEnabled = $('temporary-enabled').checked;
    for (const id of ['temporary-username', 'temporary-password', 'temporary-duration']) $(id).disabled = disabled || !temporaryEnabled;
    $('temporary-username').required = temporaryEnabled;
    $('temporary-password').required = temporaryEnabled && !!current && (!current.temporary.enabled || $('temporary-username').value.trim() !== current.temporary.username);
    for (const [id, section, label] of [['screen-lock-save', 'screen', '保存屏幕锁'], ['temporary-save', 'temporary', '保存临时账号']]) $(id).textContent = busy && savingSection === section ? '正在保存…' : label;
    for (const form of dialog.querySelectorAll('.access-form')) form.setAttribute('aria-busy', String(loading || busy));
    if (!current) {
      $('temporary-current').textContent = '';
      for (const id of ['screen-lock-current', 'temporary-state']) {
        $(id).textContent = loading ? '正在读取' : '未读取';
        $(id).dataset.active = 'false';
      }
    }
    $('temporary-copy').disabled = busy || loading || !sharedCredential || !allowed();
    $('unlock-submit').disabled = !!unlockController || !canUnlock();
  }
  function render(value, saved = '') {
    const screen = value?.screen, temporary = value?.temporary;
    if (typeof screen?.enabled !== 'boolean' || typeof screen.configured !== 'boolean' || typeof temporary?.enabled !== 'boolean' || typeof temporary.active !== 'boolean' || typeof temporary.username !== 'string' || temporary.expires !== null && !Number.isSafeInteger(temporary.expires)) throw new Error('访问设置响应无效，请重新读取。');
    if (saved !== 'temporary' || current?.screen.enabled !== screen.enabled || current.screen.configured !== screen.configured) {
      $('screen-lock-enabled').checked = screen.enabled;
      $('screen-lock-password').value = '';
    }
    if (saved !== 'screen' || current?.temporary.username !== temporary.username || current.temporary.expires !== temporary.expires) {
      $('temporary-enabled').checked = temporary.enabled;
      $('temporary-username').value = temporary.username || 'visitor';
      $('temporary-password').value = '';
    }
    current = value;
    $('screen-lock-current').textContent = screen.enabled ? '已开启' : '未开启'; $('screen-lock-current').dataset.active = String(screen.enabled);
    $('screen-lock-password').placeholder = value.screen.configured ? '留空保留已配置密码；新密码 4–128 个字符' : '请设置 4–128 个字符的屏幕锁密码';
    $('temporary-state').textContent = temporary.enabled ? temporary.active ? '当前有效' : '已过期' : '未开启'; $('temporary-state').dataset.active = String(temporary.active);
    $('temporary-current').textContent = value.temporary.enabled ? `${value.temporary.active ? '当前有效' : '已过期'}，截止 ${new Date(value.temporary.expires).toLocaleString()}` : '当前未启用临时账号。';
  }
  function retireSettings() {
    controller?.abort(); controller = null; loading = busy = false; savingSection = '';
    closeConfirmation(); clearPasswords();
  }
  async function open() {
    if (!dialog.open && controller) retireSettings(); // close may still be queued
    if (!allowed() || busy || loading) return;
    current = null; loading = true; clearPasswords(); $('access-status').textContent = '正在读取…';
    if (!dialog.open) { retry.hidden = true; dialog.showModal(); }
    update();
    controller?.abort(); const request = new AbortController(); controller = request;
    try { const value = await api('/api/security', { signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]) }); if (allowed() && dialog.open && controller === request) { render(value); $('access-status').textContent = ''; } }
    catch (error) { if (controller === request && dialog.open) $('access-status').textContent = error.name === 'TimeoutError' ? '读取超时，请重新读取设置。' : error.message; }
    finally {
      if (controller === request) {
        const focusSettings = current && document.activeElement === retry;
        controller = null; loading = false; update();
        if (focusSettings && dialog.open) $('screen-lock-enabled').focus();
      }
    }
  }
  function resetUnlock() {
    unlockController?.abort(); unlockController = null;
    $('unlock-password').value = ''; update();
  }
  function unlock() {
    if (!canUnlock() || !needsUnlock() || unlockDialog.open) return;
    resetUnlock(); $('unlock-error').textContent = ''; unlockDialog.showModal(); $('unlock-password').focus({ preventScroll: true });
  }
  $('unlock-form').addEventListener('submit', async event => {
    event.preventDefault(); if (unlockController || !canUnlock() || !unlockDialog.open) return;
    const value = $('unlock-password').value; if (!value) return;
    $('unlock-password').value = '';
    const request = new AbortController(); unlockController = request; update();
    try { await claim(value, AbortSignal.any([request.signal, AbortSignal.timeout(15000)])); if (unlockController === request && unlockDialog.open) unlockDialog.close(); }
    catch (error) {
      if (!request.signal.aborted && unlockDialog.open) {
        $('unlock-error').textContent = error.message || '未能确认解锁结果，请重新输入密码';
        const focused = document.activeElement;
        if (!unlockDialog.contains(focused) || focused === unlockDialog || focused === $('unlock-submit')) {
          $('unlock-password').focus({ preventScroll: true });
        }
      }
    }
    finally { if (unlockController === request) { unlockController = null; update(); } }
  });
  for (const id of ['unlock-cancel', 'unlock-close']) $(id).addEventListener('click', () => unlockDialog.close());
  unlockDialog.addEventListener('close', () => { if (!unlockDialog.open) resetUnlock(); });
  $('access-settings-button').addEventListener('click', () => void open());
  retry.addEventListener('click', () => { if (dialog.open && !current) void open(); });
  $('access-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { if (!dialog.open) { retireSettings(); update(); } });
  lockButton.addEventListener('click', async () => {
    if (!allowed() || !lockEnabled() || busy || lockController) return;
    const request = new AbortController();
    lockController = request; update(); activity();
    try {
      const value = await api('/api/security/lock', { method: 'POST', body: {}, signal: AbortSignal.any([request.signal, AbortSignal.timeout(15000)]) });
      if (lockController === request) changed(value.access);
    } catch (error) {
      if (lockController === request && allowed()) {
        toast(error.outcome === 'rejected' ? error.message : '锁定结果未知，请查看连接状态确认。', true);
        if (error.outcome !== 'rejected') await recheck();
      }
    } finally { if (lockController === request) { lockController = null; update(); activity(); } }
  });
  function confirmUpdate(enabled) {
    $('access-confirm-title').textContent = enabled ? '更新临时访问？' : '停用临时账号？';
    $('access-confirm-accept').textContent = enabled ? '确认更新' : '确认停用';
    closeConfirmation(); confirmation.showModal(); $('access-confirm-cancel').focus({ preventScroll: true });
    return new Promise(resolve => { confirmResolve = resolve; });
  }
  $('access-confirm-cancel').addEventListener('click', closeConfirmation);
  confirmation.addEventListener('cancel', closeConfirmation);
  $('access-confirm-accept').addEventListener('click', () => { const resolve = confirmResolve; confirmResolve = null; confirmation.close(); resolve?.(true); });
  async function save(path, body, temporary = false) {
    if (busy || loading || !current || !allowed()) return;
    if (temporary && current?.temporary.enabled && !await confirmUpdate(body.enabled)) return;
    if (!allowed() || !dialog.open) return;
    busy = true; savingSection = temporary ? 'temporary' : 'screen'; $('access-status').textContent = temporary ? '正在保存临时账号…' : '正在保存屏幕锁…'; update(); const request = new AbortController(); controller = request;
    try {
      const value = await api(path, { method: 'POST', body, signal: AbortSignal.any([request.signal, AbortSignal.timeout(15000)]) });
      if (controller !== request || !dialog.open || !allowed()) return;
      clearSharing(); render(value, savingSection); changed(value.access);
      if (dialog.open) { $('access-status').textContent = temporary ? '临时账号设置已保存。' : '屏幕锁设置已保存。'; sharedCredential = temporary && body.enabled && body.password ? { username: value.temporary.username, password: body.password, expires: value.temporary.expires } : null; }
      if (needsUnlock()) { toast('屏幕锁已更新，请输入锁密码继续操作'); unlock(); }
    } catch (error) {
      if (!request.signal.aborted && dialog.open) {
        if (error.outcome !== 'rejected') { current = null; clearPasswords(); $('access-status').textContent = '保存结果未知，请重新读取设置核对。'; }
        else $('access-status').textContent = error.message;
      }
    }
    finally { if (controller === request) { busy = false; savingSection = ''; controller = null; update(); } }
  }
  $('screen-lock-form').addEventListener('submit', event => {
    event.preventDefault();
    const enabled = $('screen-lock-enabled').checked;
    void save('/api/security/screen-lock', enabled ? { enabled, password: $('screen-lock-password').value } : { enabled });
  });
  $('temporary-account-form').addEventListener('submit', event => {
    event.preventDefault();
    const enabled = $('temporary-enabled').checked;
    void save('/api/security/temporary-account', enabled ? {
      enabled, username: $('temporary-username').value.trim(), password: $('temporary-password').value, durationMs: Number($('temporary-duration').value),
    } : { enabled }, true);
  });
  $('screen-lock-enabled').addEventListener('input', update);
  for (const id of ['temporary-enabled', 'temporary-username', 'temporary-password', 'temporary-duration']) $(id).addEventListener('input', () => { clearSharing(); update(); });
  $('temporary-copy').addEventListener('click', async () => {
    if (!allowed() || !sharedCredential || busy || loading) return;
    const credential = sharedCredential, valid = () => allowed() && dialog.open && sharedCredential === credential && !busy && !loading;
    const text = `工作台：${entryURL('/').href}\n临时账号：${credential.username}\n密码：${credential.password}\n到期：${new Date(credential.expires).toLocaleString()}\n允许共享文件中转，以及查看管理员单独开放的助手 key。`;
    try { await navigator.clipboard.writeText(text); if (valid()) $('access-status').textContent = '临时访问信息已复制。'; }
    catch { if (valid()) { $('temporary-share').value = text; $('temporary-share').hidden = false; $('temporary-share').focus(); $('temporary-share').select(); $('access-status').textContent = '请长按或使用系统复制；也可以再次点击复制按钮。'; } }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (unlockDialog.open) unlockDialog.close(); if (dialog.open) dialog.close(); } });
  const close = () => { retireLock(); if (dialog.open) dialog.close(); if (unlockDialog.open) unlockDialog.close(); closeConfirmation(); clearPasswords(); };
  for (const modal of [dialog, unlockDialog, confirmation]) modal.addEventListener('toggle', activity);
  window.addEventListener('pagehide', close);
  return { update, unlock, close, get blocking() { return dialog.open || unlockDialog.open || confirmation.open || busy || !!lockController || !!unlockController; } };
}
