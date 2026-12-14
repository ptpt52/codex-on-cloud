import { traceDescription, connectionProgress, TRACE_REASONS } from './connection-trace.js';
import { rtcRouteKind, rtcDirectKind } from './rtc-stats.js';

export function createConnectionTraceUI({ $, connectionTrace, views, service, state, enabled, toast }) {
  function recordConnection(type, detail, mode, standby = false, view = mode === 'service' ? undefined : views.active.epoch) {
    if (mode === 'service') { const progress = connectionProgress(type, detail); if (progress) serviceProgress = progress; }
    if (!state().loggedIn || !connectionTrace.enabled) return;
    if (connectionTrace.add({ ...detail, type }, { mode, standby, view }) && $('connection-dialog').open) traceRenderFrame ??= requestAnimationFrame(() => { traceRenderFrame = undefined; renderConnectionTrace(); });
  }
  let connectionTraceTimer, traceDownloadURL, traceDownloadTimer, traceRenderFrame, traceExportGeneration = 0;
  let serviceProgress = {};
  function connectionLogCurrent() {
    const serviceLink = service();
    const route = value => rtcRouteKind(value) === 'relay' ? 'turn' : rtcRouteKind(value) === 'direct' ? rtcDirectKind(value) : 'unknown';
    return { online: navigator.onLine, visible: !document.hidden,
      platform: /iPad|iPhone|iPod/.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1 ? 'ios' : /Android/.test(navigator.userAgent) ? 'android' : 'other',
      revision: document.querySelector('meta[name="ui-revision"]')?.content,
      views: [views.active, views.standby].filter(entry => entry?.mode).map(entry => ({ mode: entry.mode, standby: entry === views.standby, state: entry.state, path: entry.transport === 'terminal' ? 'relay' : entry.transport,
        moduleReady: entry.moduleReady, firstFrame: entry.firstFrame, probe: entry.probe, probeReason: entry.probeReason,
        route: entry.transport === 'direct' ? route(entry.network) : ['relay', 'terminal'].includes(entry.transport) ? 'wss' : 'unknown',
        reason: connectionTrace.latest(entry.mode, entry.epoch)?.reason || entry.issue })).concat({ mode: 'service', state: serviceLink.ready ? 'connected' : serviceLink.running ? 'connecting' : 'idle', path: serviceLink.ready ? 'direct' : 'relay', route: serviceLink.ready ? route(serviceLink.state.route) : 'https', reason: serviceLink.state.issue, ...(serviceLink.running ? serviceProgress : {}) }) };
  }
  function renderConnectionTrace() {
    const list = $('connection-trace-list');
    if (!list || !$('connection-dialog').open) return;
    $('connection-debug-toggle').checked = enabled();
    for (const id of ['copy-connection-trace', 'download-connection-trace', 'clear-connection-trace']) $(id).disabled = !connectionTrace.enabled;
    const names = { desktop: '桌面', terminal: '网页终端', service: '文件与映射服务' };
    $('connection-trace-current').textContent = connectionLogCurrent().views.map(view => {
      const entry = view.mode === views.active.mode && !view.standby ? views.active : view.standby ? views.standby : null;
      const latest = connectionTrace.latest(view.mode, entry?.epoch);
      const preparation = entry ? ` · ${view.moduleReady ? '模块已加载' : '模块加载中'} · ${view.firstFrame ? '首帧已接收' : '等待首帧'}` : '';
      const probe = ({ probing: '开始探测', gathering: '收集地址', queued: '等待协商名额', signaling: '交换连接信息', connecting: '建立通道', ready: '通道就绪', retrying: '等待重试', stopped: '自动探测已停止' })[view.probe];
      return `${names[view.mode]}${view.standby ? '（待命）' : ''}：${({ connected: '已连接', connecting: '连接中', reconnecting: '恢复中', idle: '未启动' })[view.state] || '等待连接'} · ${view.path === 'direct' ? 'WebRTC' : view.path === 'relay' ? '中转' : '路径待确认'}${preparation}${probe ? `\n  WebRTC：${probe}${TRACE_REASONS[view.probeReason] ? ' · ' + TRACE_REASONS[view.probeReason] : ''}` : ''}${latest ? '\n  ' + traceDescription(latest) : ''}`;
    }).join('\n');
    const capture = connectionTrace.stats;
    $('connection-trace-retention').textContent = !connectionTrace.enabled ? '调试日志已关闭，不采集过程记录。开启后立即生效，无需重新连接；关闭会清空本标签页当前节点的记录。' : `正在记录，已保留 ${capture.retained} 条${capture.droppedEvents ? `，已淘汰 ${capture.droppedEvents} 条` : ''}${capture.suppressedEvents ? `，已合并 ${capture.suppressedEvents} 次重复` : ''}。本标签页每节点最多 200 条、64 KiB、24 小时，最多 4 个节点；刷新后可查看。${connectionTrace.persisted ? '' : '浏览器存储不可用，当前仅保留内存记录。'}不记录终端文字、凭据或 IP。`;
    if (!$('connection-trace').open && connectionTrace.enabled) return;
    list.replaceChildren();
    for (const event of connectionTrace.snapshot().reverse()) {
      const item = document.createElement('li');
      const time = new Date(event.time).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 });
      item.textContent = `${time} · ${names[event.mode]}${event.standby ? '（待命）' : ''}${event.path ? event.path === 'direct' ? ' · 直连' : ' · 中转' : ''} · ${traceDescription(event)}`;
      item.dataset.level = ['probe-stopped', 'request-failed', 'heartbeat-timeout'].includes(event.type) ? 'error' : event.type === 'probe-waiting' || event.type === 'retry' ? 'wait' : 'normal';
      list.append(item);
    }
  }
  function clearConnectionTrace() {
    connectionTrace.clear();
    clearTraceExports();
    renderConnectionTrace();
  }
  function clearCopy() {
    traceExportGeneration++;
    if ($('connection-trace-copy')) { $('connection-trace-copy').value = ''; $('connection-trace-copy').hidden = true; }
  }
  function clearTraceExports() {
    clearCopy();
    clearTimeout(traceDownloadTimer); if (traceDownloadURL) URL.revokeObjectURL(traceDownloadURL); traceDownloadURL = undefined;
  }
  function sync() {
    $('network-debug').checked = enabled();
    clearInterval(connectionTraceTimer); connectionTraceTimer = undefined;
    if ($('connection-dialog').open && connectionTrace.enabled) connectionTraceTimer = setInterval(() => { if (!document.hidden) renderConnectionTrace(); }, 1000);
    renderConnectionTrace();
  }
  $('connection-dialog').addEventListener('toggle', sync);
  $('connection-dialog').addEventListener('beforetoggle', clearCopy);
  $('connection-dialog').addEventListener('close', () => { if (!$('connection-dialog').open) clearCopy(); });
  $('connection-trace').addEventListener('toggle', renderConnectionTrace);
  $('clear-connection-trace')?.addEventListener('click', clearConnectionTrace);
  $('copy-connection-trace')?.addEventListener('click', async () => {
    if (!state().loggedIn || !connectionTrace.enabled) return;
    clearCopy();
    const text = connectionTrace.text(connectionLogCurrent()), generation = state().generation, capture = traceExportGeneration;
    try { await navigator.clipboard.writeText(text); if (generation === state().generation && capture === traceExportGeneration && state().loggedIn && connectionTrace.enabled && $('connection-dialog').open) toast('网络日志已复制，可直接粘贴分析'); }
    catch {
      if (generation !== state().generation || capture !== traceExportGeneration || !state().loggedIn || !connectionTrace.enabled || !$('connection-dialog').open) return;
      const field = $('connection-trace-copy'); field.value = text; field.hidden = false; field.focus(); field.select();
      toast('诊断已选中，可长按或按 Ctrl/Cmd+C 复制。');
    }
  });
  $('download-connection-trace').addEventListener('click', () => {
    if (!state().loggedIn || !connectionTrace.enabled || traceDownloadURL) return;
    const link = document.createElement('a');
    traceDownloadURL = URL.createObjectURL(new Blob([connectionTrace.text(connectionLogCurrent())], { type: 'application/json' }));
    link.href = traceDownloadURL; link.download = `codex-network-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    document.body.append(link); link.click(); link.remove();
    traceDownloadTimer = setTimeout(() => { URL.revokeObjectURL(traceDownloadURL); traceDownloadURL = undefined; }, 1000);
  });
  window.addEventListener('pagehide', () => { connectionTrace.flush(); clearInterval(connectionTraceTimer); cancelAnimationFrame(traceRenderFrame); traceRenderFrame = undefined; clearTraceExports(); });
  return { record: recordConnection, render: renderConnectionTrace, clear: clearConnectionTrace, sync, clearExports: clearTraceExports };
}
