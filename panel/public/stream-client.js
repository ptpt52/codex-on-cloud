import { desktopTransport, canTryDirect } from '/rtc-transport.js';
import { controlDecoder, sendControl } from '/control.js';
import { routePolicy, STABLE_ROUTE, directRetry, createPathQuality, createInteractionObserver, pathPreferred, HEARTBEAT_CONGESTION_GRACE, heartbeatProgress } from '/transport-policy.js';
import { rtcRouteKind } from '/rtc-stats.js';
import { TERMINAL_IDS } from '/terminal-slots.js';
import { createRoundTrip, createHeartbeatPolicy } from '/health.js';
import { nodeURL } from '/node-scope.js';
import { createRTCNetworkRefresh, createRTCRecheck } from '/rtc-recheck.js';

const CHUNK = 12 * 1024, integer = n => Number.isSafeInteger(n) && n >= 0 && n <= 2 ** 40;
const encode = bytes => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
const decode = text => Uint8Array.from(atob(text), char => char.charCodeAt(0));

async function streamChannelOpen(channel, signal) {
  const ready = () => channel.readyState === 'open' && !signal.aborted;
  if (channel.readyState !== 'connecting' || signal.aborted) return ready();
  return new Promise(resolve => {
    const listeners = new AbortController();
    const finish = event => { clearTimeout(timer); listeners.abort(); resolve((!event || event.type === 'open') && ready()); };
    const timer = setTimeout(finish, 3000);
    for (const event of ['open', 'closing', 'close', 'error']) channel.addEventListener(event, finish, { signal: listeners.signal });
    signal.addEventListener('abort', finish, { signal: listeners.signal });
  });
}

// One browser-visible channel. Network paths may change; the consumer and its
// parser stay attached. Only downstream bytes can be replayed, never inputs.
export function createStreamClient({ viewer, csrf, terminal, standby = false, bootstrap, idle = () => true, waitReason = () => 'input-active', settled = idle, targetIdle = settled, canSwitchTarget = targetIdle, prepare = async () => true, paused = () => {}, changed = () => {}, measured = () => {}, issue = () => {}, trace = () => {} }) {
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
  const frame = new URLSearchParams(location.search).get('frame');
  const socket = new EventTarget(), peers = new Map(), routes = routePolicy(), inputSizes = new Map();
  let active, ended = false, opened = false, out = 0, epoch = 0, sent = 0, inputAck = 0, inputBytes = 0, isPaused = false, claiming = false, transitioning = false, prepareSequence = 0;
  let relayTimer, directTimer, directDue = 0, promotionTimer, recoveryTimer, directController, relayDelay = 250, probeDelay = 15000, terminalText = '';
  let heldOutput = [], heldBytes = 0, draining = false, activationController, committingPeer;
  let directExpedited = false, directHalted = false, directAttempts = 0, pauseTerminal = false;
  let directStopReason = '', lastWaitReason = '', lastWaitAt = -Infinity;
  const inputProgress = () => ({ pendingInputs: inputSizes.size, queuedBytes: inputBytes,
    inputAgeMs: Math.max(0, Math.round(performance.now() - (inputSizes.values().next().value?.at ?? performance.now()))) });
  function waiting(reason, detail = {}) {
    const now = performance.now(), key = `${detail.path || 'direct'}:${reason}`;
    if (key !== lastWaitReason || now - lastWaitAt >= 15000) { lastWaitReason = key; lastWaitAt = now; trace('probe-waiting', { path: 'direct', reason, ...detail }); }
  }
  let lastPath = '';
  let attachmentState = 'attaching';
  let textDecoder = new TextDecoder('utf-8', { fatal: true }), panelSequence = 0, targetSequence = 0, targetPending;
  const panelRequests = new Map();
  const failure = (message, status = 409) => Object.assign(new Error(message), { status, outcome: 'rejected' });
  const creating = () => [...panelRequests.values()].some(p => ['create-terminal', 'open-terminal'].includes(p.action));
  const panelFailure = (action, message, status = 409, outcome) => Object.assign(failure(message, status), { outcome: outcome || (['create-terminal', 'open-terminal'].includes(action) ? 'unknown' : 'rejected') });
  const switchBusy = message => Object.assign(failure(message), { code: 'terminal_switch_busy' });
  function finishPanel(id, error, value) {
    const pending = panelRequests.get(id); if (!pending) return;
    panelRequests.delete(id); clearTimeout(pending.timer); pending.signal?.removeEventListener('abort', pending.abort);
    error ? pending.reject(error) : pending.resolve(value);
  }
  function finishTarget(error, value) {
    if (!targetPending) return;
    const pending = targetPending; targetPending = undefined; clearTimeout(pending.timer); pending.signal?.removeEventListener('abort', pending.abort);
    claiming = false; heldOutput = []; heldBytes = 0;
    if (!ended) { pause(false); scheduleDirect(); } error ? pending.reject(error) : pending.resolve(value);
  }
  function cancelTarget(error) {
    const held = heldOutput;
    finishTarget(error);
    for (const [peer, value] of held) receive(peer, value);
  }
  async function prepareTarget(pending) {
    // One admitted selection, at most 1.5 seconds, no network switch sent yet.
    // Hold old output within the existing byte/count limits so continuous
    // rendering and its acknowledgments cannot keep the terminal busy forever.
    const deadline = performance.now() + 1500, { peer, signal } = pending;
    while (targetPending === pending && !pending.sent) {
      if (ended || active !== peer || peer.gone || !peer.writable() || document.hidden || !navigator.onLine || signal?.aborted || !canSwitchTarget()) {
        cancelTarget(switchBusy('当前操作或连接已变化，切换未发送；准备好后请再点目标终端')); return;
      }
      if (performance.now() >= deadline) {
        cancelTarget(switchBusy('终端仍在处理，切换未发送；稍后请再点目标终端')); return;
      }
      if (targetIdle() && inputAck === sent) {
        pending.sent = true; claiming = true;
        pending.timer = setTimeout(pending.abort, 8000);
        try { send(peer, { type: 'switch-terminal', id: pending.id, epoch, input: sent, target: pending.target }); }
        catch { close('target-unknown'); }
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
  function emit(type, data) {
    const event = ['message', 'target', 'attachment', 'input-rejected'].includes(type) ? new MessageEvent(type, { data }) : new Event(type);
    socket[`on${type}`]?.(event); socket.dispatchEvent(event);
  }
  function pause(value) {
    value ||= active?.heartbeatPaused === true;
    const terminalSwitch = value && !!targetPending;
    if (value !== isPaused || terminalSwitch !== pauseTerminal) { isPaused = value; pauseTerminal = terminalSwitch; paused(value, { terminalSwitch }); }
  }
  function send(peer, value) {
    if (!peer || peer.gone || !peer.writable() || peer.buffered() > 256 * 1024) throw new Error('path unavailable'); peer.send(value);
  }
  function close(reason = '') {
    if (ended) return;
    const uncertainTarget = targetPending?.sent === true;
    if (uncertainTarget) reason = 'target-unknown';
    socket.lastError = reason; trace('session-ended', { reason: reason || 'closed', queuedBytes: inputBytes });
    // Keep only a classification bit beside each outstanding sequence. A
    // resize/health ACK gap is not a user action, but unconfirmed typing must
    // remain visible after any session retirement, including resume expiry.
    const uncertainInput = terminal && [...inputSizes.values()].some(value => value.userInput);
    const notice = ['input-unknown', 'input-pressure', 'target-unknown'].includes(reason) ? reason : uncertainInput ? 'input-unknown' : '';
    if (notice) parent.postMessage({ type: 'codex-stream-reset', frame: new URLSearchParams(location.search).get('frame'), reason: notice, eventId: id, path: active?.kind || lastPath }, location.origin);
    for (const peer of peers.values()) { try { if (peer.ready) send(peer, { type: 'end' }); } catch {} }
    ended = true; activationController?.abort(); networkRefresh.cancel(); recheck.cancel(); directController?.abort();
    for (const [id, pending] of panelRequests) finishPanel(id, panelFailure(pending.action, '连接已关闭，操作结果请核对终端列表'));
    finishTarget(uncertainTarget ? failure('终端切换结果未知，请重新选择') : switchBusy('连接已关闭，切换未发送；恢复后请再点目标终端'));
    for (const timer of [relayTimer, directTimer, promotionTimer, recoveryTimer]) clearTimeout(timer);
    for (const peer of peers.values()) { peer.gone = true; clearTimeout(peer.timer); clearTimeout(peer.deadline); clearTimeout(peer.startTimer); clearTimeout(peer.syncTimer); peer.wait?.reject(new Error('closed')); peer.prepareWait?.reject(new Error('closed')); peer.close(); }
    peers.clear(); active = undefined; inputSizes.clear(); terminalText = ''; pause(false);
    for (const name of ['online', 'offline']) window.removeEventListener(name, wake);
    navigator.connection?.removeEventListener('change', wake); document.removeEventListener('visibilitychange', wake);
    emit('close');
  }
  function healthy(peer) { return peer?.ready && !peer.syncing && !peer.gone && !peer.health.suspect && peer.writable() && performance.now() - peer.healthyAt <= 10000; }
  function lost(peer, reason = 'closed') {
    if (!peer || peer.gone || ended) return;
    for (const [id, pending] of panelRequests) if (pending.peer === peer) finishPanel(id, panelFailure(pending.action, '连接已中断，操作结果请核对终端列表'));
    if (targetPending?.peer === peer) {
      if (targetPending.sent) { close('target-unknown'); return; }
      // The old target remains authoritative; normal route recovery resumes
      // it, without retrying this selection or classifying it as committed.
      finishTarget(switchBusy('连接正在恢复，切换未发送；恢复后请再点目标终端'));
    }
    trace('path-lost', { path: peer.kind, reason, queuedBytes: inputBytes + peer.buffered() });
    peer.gone = true; clearTimeout(peer.timer); clearTimeout(peer.deadline); clearTimeout(peer.startTimer); clearTimeout(peer.syncTimer); peer.wait?.reject(new Error('path lost')); peer.prepareWait?.reject(new Error('path lost'));
    if (peers.get(peer.kind) === peer) peers.delete(peer.kind); peer.close();
    if (active === peer) {
      active = undefined; claiming = false; pause(true); changed();
      if (peer.kind === 'direct') { routes.changed(); issue(reason === 'heartbeat' ? 'heartbeat' : 'connection'); }
      recoveryTimer ??= setTimeout(() => close('resume-timeout'), 12000);
      const backup = [...peers.values()].find(other => other !== peer && healthy(other)) || [...peers.values()].find(other => other !== peer && other.ready);
      if (healthy(backup)) void activate(backup);
      else { if (backup?.ready) heartbeat(backup, 0); ensureRelay(); }
    }
    if (peer.kind === 'relay') ensureRelay(); else scheduleDirect();
  }
  function ping(peer) {
    if (peer.gone || ended || !peer.ready || peer.ping) return;
    const nonce = ++peer.nonce; peer.ping = nonce;
    const timeout = peer.health.suspect ? peer.health.confirmationMs : peer.health.timeoutMs;
    let deferred = false;
    const expire = () => {
      if (ended || peer.gone || peer.ping !== nonce) return;
      // Only fresh, validated progress on this path admits one extra window.
      // Repeated network events or a static send queue cannot extend it.
      if (!deferred && heartbeatProgress(peer.sentAt, peer.progressAt)) {
        deferred = true; trace('heartbeat-delayed', { path: peer.kind, waitMs: HEARTBEAT_CONGESTION_GRACE });
        peer.deadline = setTimeout(expire, HEARTBEAT_CONGESTION_GRACE); return;
      }
      trace('heartbeat-timeout', { path: peer.kind, durationMs: timeout, queuedBytes: peer.buffered() });
      peer.latency.clear(); if (peer === active) measured();
      const alternate = [...peers.values()].some(other => other !== peer && healthy(other));
      peer.ping = 0; peer.transport?.health.cancel();
      if (peer.health.miss() === 1 && !alternate && peer.writable()) {
        if (peer === active) { peer.heartbeatPaused = true; pause(true); if (peer.kind === 'direct') issue('heartbeat-suspect'); }
        ping(peer);
      } else lost(peer, 'heartbeat');
    };
    peer.deadline = setTimeout(expire, timeout);
    peer.sentAt = performance.now();
    if (peer.kind === 'direct' && peer.transport?.health) {
      void peer.transport.health.ping({ timeoutMs: timeout + HEARTBEAT_CONGESTION_GRACE }).then(() => {
        if (!ended && !peer.gone && peer.ping === nonce) receive(peer, { type: 'pong', id: nonce });
      }).catch(error => {
        if (ended || peer.gone || peer.ping !== nonce) return;
        if (error.code === 'heartbeat_timeout') { clearTimeout(peer.deadline); expire(); }
        else lost(peer);
      });
    } else { try { send(peer, { type: 'ping', id: nonce }); } catch { lost(peer); } }
  }
  function heartbeat(peer, delay = 3000) {
    const due = performance.now() + delay;
    if (peer.timer && peer.due <= due) return;
    clearTimeout(peer.timer);
    peer.timer = undefined; peer.due = due;
    if (!document.hidden && navigator.onLine && !peer.gone && !ended && !peer.ping) peer.timer = setTimeout(() => { peer.timer = undefined; ping(peer); }, delay);
  }
  function awaitTargetSync(peer) {
    clearTimeout(peer.syncTimer);
    peer.syncing = true;
    peer.syncTimer = setTimeout(() => lost(peer, 'target-sync-timeout'), 3000);
  }
  function finishTargetSync(peer) {
    const value = peer.syncTarget;
    if (!value || value.epoch !== epoch || value.target.terminalId !== terminal.terminalId || value.target.terminalToken !== terminal.terminalToken) return;
    // The active path must confirm the selection first. A backup's message
    // never commits a user operation or advances the global writer epoch.
    try { send(peer, { type: 'target-synced', epoch }); }
    catch { lost(peer, 'target-sync'); return; }
    clearTimeout(peer.syncTimer); peer.syncing = false; peer.syncTarget = undefined; peer.epoch = epoch;
    heartbeat(peer, 0);
    if (!active && !claiming) void activate(peer);
  }
  function receive(peer, value) {
    if (ended || peer.gone) return;
    try {
      if (!value || typeof value !== 'object') throw new Error();
      if (value.type === 'welcome') {
        if (value.id !== id || !integer(value.epoch)) throw new Error();
        // A path's initial greeting can be in flight while the other path
        // becomes active. Only an already verified writer admits that stale
        // greeting; preparation and activation still fence epoch/input/output.
        const delayedGreeting = !peer.ready && active !== peer && healthy(active);
        if (opened && value.epoch === 0 && (out || sent) && !delayedGreeting) return close('session-expired');
        // A standby's delayed welcome cannot advance the active writer or an
        // in-flight target switch. Only activation commits that boundary.
        if (!active || peer === active && !targetPending) epoch = Math.max(epoch, value.epoch);
        peer.epoch = value.epoch; peer.handoff = value.handoff === 1; peer.panel = value.panel === 1;
        peer.terminalCreate = value.terminalCreate === 1;
        peer.terminalOpen = value.terminalOpen === 1;
        peer.terminalSwitch = value.terminalSwitch === 1 && (peer.kind === 'direct' || value.terminalSwitchRelay === 1);
        peer.terminalAttachment = !!terminal && value.terminalAttachment === 1;
        peer.targetSync = !!terminal && value.terminalTargetSync === 1;
        if (!peer.ready) trace(peer.kind === 'relay' ? 'relay-ready' : 'direct-ready', { path: peer.kind, durationMs: Math.round(performance.now() - peer.startedAt) });
        peer.ready = true; peer.healthyAt = performance.now(); clearTimeout(peer.startTimer); heartbeat(peer, 0);
        if (peer.prepareWait || peer.wait?.handoff !== undefined) { peer.prepareWait?.reject(new Error('busy')); peer.wait?.reject(new Error('busy')); return; }
        if (peer.wait && claiming) { send(peer, { type: 'activate', epoch: value.epoch, out, input: sent }); return; }
        peer.welcome?.(); if (!active && !claiming) void activate(peer); return;
      }
      if (value.type === 'pong') {
        if (!integer(value.id) || !peer.ping || value.id !== peer.ping) return;
        const wasHeartbeatPaused = peer.heartbeatPaused; peer.heartbeatPaused = false;
        peer.latency.set(performance.now() - peer.sentAt); peer.health.sample(performance.now() - peer.sentAt);
        peer.quality.sample(performance.now() - peer.sentAt);
        if (!peer.loggedHeartbeatAt || performance.now() - peer.loggedHeartbeatAt >= 15000) {
          peer.loggedHeartbeatAt = performance.now(); trace('heartbeat-ok', { path: peer.kind, rttMs: Math.round(performance.now() - peer.sentAt), ...inputProgress() });
        }
        peer.healthyAt = performance.now();
        clearTimeout(peer.deadline); peer.ping = 0; heartbeat(peer, peer.quality.warming ? 250 : 3000);
        if (peer.networkProbePending) { peer.networkProbePending = false; peer.networkProbe = true; directExpedited = false; if (active !== peer) void promote(peer); }
        if (peer === active) {
          peer.interaction.sample(performance.now() - peer.sentAt, peer.buffered(), true);
          if (wasHeartbeatPaused && !transitioning && !targetPending && !claiming) { pause(false); if (peer.kind === 'direct') issue(''); }
          measured();
        } else if (!active && !claiming) void activate(peer);
        else void promote(peer);
        return;
      }
      if (value.type === 'reset') return close(value.reason || 'session-reset');
      if (value.type === 'target-sync') {
        if (!terminal || !peer.targetSync || !integer(value.epoch) || !TERMINAL_IDS.includes(value.target?.terminalId) || !/^%\d{1,10}:\d{1,10}$/.test(value.target?.terminalToken)) throw new Error();
        if (value.epoch < epoch || peer === active) return;
        if (value.epoch > epoch && (!targetPending?.sent || value.target.terminalId !== targetPending.target.terminalId || value.target.terminalToken !== targetPending.target.terminalToken)) throw new Error();
        awaitTargetSync(peer); peer.syncTarget = { epoch: value.epoch, target: { terminalId: value.target.terminalId, terminalToken: value.target.terminalToken } };
        finishTargetSync(peer); return;
      }
      if (value.type === 'attachment') {
        if (peer !== active || value.epoch !== epoch) return;
        if (!terminal || !peer.terminalAttachment || !['idle', 'attaching', 'ready', 'exited', 'failed'].includes(value.status?.state) || !['', 'target-exited', 'helper-failed', 'helper-timeout'].includes(value.status?.reason) || value.target?.terminalId !== terminal.terminalId || value.target?.terminalToken !== terminal.terminalToken) throw new Error();
        attachmentState = value.status.state; emit('attachment', value.status); changed(); return;
      }
      if (value.type === 'panel-result') {
        const pending = panelRequests.get(value.id);
        if (!pending || pending.peer !== peer || pending.epoch !== value.epoch || peer !== active || value.epoch !== epoch) return;
        peer.progressAt = performance.now(); finishPanel(value.id, value.ok === true ? null : panelFailure(pending.action, value.error?.message || '连接操作失败', value.error?.status, value.error?.outcome), value.value); return;
      }
      if (value.type === 'switched') {
        const pending = targetPending;
        if (!pending || pending.peer !== peer || pending.id !== value.id || !integer(value.epoch) || value.epoch <= epoch || !integer(value.out) || value.out < out || value.input !== sent || value.target?.terminalId !== pending.target.terminalId || value.target?.terminalToken !== pending.target.terminalToken) throw new Error();
        epoch = value.epoch; out = value.out; inputAck = sent; peer.epoch = epoch;
        inputSizes.clear(); inputBytes = 0; terminalText = ''; textDecoder = new TextDecoder('utf-8', { fatal: true }); Object.assign(terminal, value.target);
        for (const id of [...panelRequests.keys()]) finishPanel(id, failure('终端查看目标已变化'));
        directHalted = false; directAttempts = 0; probeDelay = 15000;
        attachmentState = 'attaching';
        emit('target', value.target); finishTarget(null, value.target);
        for (const other of [...peers.values()]) if (other !== peer) {
          if (!peer.targetSync || !other.targetSync || !other.ready) lost(other);
          else { awaitTargetSync(other); finishTargetSync(other); }
        }
        changed(); ensureRelay(); return;
      }
      if (value.type === 'switch-result' && targetPending?.peer === peer && targetPending.id === value.id && value.epoch === epoch && value.ok === false) {
        cancelTarget(failure(value.error?.message || '终端暂不可切换', value.error?.status)); return;
      }
      if (value.type === 'held' && peer === active && value.epoch === epoch) { peer.holdWait?.(); peer.holdWait = undefined; return; }
      if (value.type === 'prepared') {
        const pending = peer.prepareWait;
        if (!pending || pending.id !== value.id) return;
        if (value.epoch !== epoch || value.input !== sent) throw new Error();
        pending.resolve(); return;
      }
      if (value.type === 'wait') { if (value.prepare !== undefined) { if (peer.prepareWait?.id === value.prepare) peer.prepareWait.reject(new Error('busy')); } else { peer.wait?.reject(new Error('busy')); peer.wait = undefined; } return; }
      if (value.type === 'active') {
        if (!peer.wait || !integer(value.epoch) || !integer(value.out) || value.out > out || value.input !== sent) throw new Error();
        trace('path-active', { path: peer.kind, queuedBytes: inputBytes });
        epoch = value.epoch; active = peer; lastPath = peer.kind; peer.epoch = epoch; inputAck = value.input; inputSizes.clear(); inputBytes = 0;
        // A committed switch may finish after backgrounding. Keep its result,
        // but require a fresh foreground echo before admitting more input.
        if (document.hidden || !navigator.onLine) peer.heartbeatPaused = true;
        heldOutput = []; heldBytes = 0;
        clearTimeout(recoveryTimer); recoveryTimer = undefined;
        const waiter = peer.wait; peer.wait = undefined; claiming = false;
        if (!opened) { opened = true; emit('open'); }
        changed(); waiter.resolve(); return;
      }
      if (value.type === 'input-ack' || value.type === 'input-rejected') {
        if (peer !== active || value.epoch !== epoch || !integer(value.id) || value.id > sent) return;
        if (value.id > inputAck) peer.progressAt = performance.now(); inputAck = Math.max(inputAck, value.id);
        let oldest;
        for (const [n, record] of inputSizes) if (n <= inputAck) {
          if (!terminal || record.userInput) oldest ??= record.at;
          peer.quality.acknowledge(performance.now() - record.at); inputBytes -= record.size; inputSizes.delete(n);
        }
        if (oldest !== undefined) peer.interaction.sample(performance.now() - oldest, peer.buffered());
        if (value.type === 'input-rejected') emit('input-rejected', { id: value.id });
        return;
      }
      if (value.type !== 'chunk' || peer !== active || value.epoch !== epoch) return;
      if (claiming || targetPending || draining) {
        if (typeof value.data !== 'string' || value.data.length > 16384 || (heldBytes += value.data.length) > 1400 * 1024 || heldOutput.length >= 1024) throw new Error();
        heldOutput.push([peer, value]); return;
      }
      if (!integer(value.at) || typeof value.data !== 'string' || value.data.length > 16384) throw new Error();
      const bytes = decode(value.data); if (!bytes.length || bytes.length > CHUNK) throw new Error();
      if (value.at + bytes.length <= out) { send(peer, { type: 'ack', epoch, at: out }); return; }
      if (value.at !== out) throw new Error();
      peer.progressAt = performance.now();
      out += bytes.length;
      if (terminal) {
        terminalText += textDecoder.decode(bytes, { stream: true }); if (terminalText.length > 128 * 1024) throw new Error();
        let newline;
        while ((newline = terminalText.indexOf('\n')) >= 0) { const line = terminalText.slice(0, newline); terminalText = terminalText.slice(newline + 1); emit('message', line); }
      } else emit('message', bytes.buffer);
      send(peer, { type: 'ack', epoch, at: out });
    } catch { lost(peer); }
  }
  async function activate(peer, planned = false, allowed = () => true) {
    if (ended || peer.gone || !peer.ready || active === peer || document.hidden || !navigator.onLine || !allowed()) return false;
    if (targetPending || claiming || transitioning || creating() || peer.syncing || peer.health.suspect) {
      waiting(targetPending || peer.syncing ? 'target-switch' : peer.health.suspect ? 'heartbeat-suspect' : 'handoff-busy', { path: peer.kind, ...inputProgress() }); return false;
    }
    transitioning = true;
    const controller = activationController = new AbortController(), signal = controller.signal;
    let approved = false, heldPeer, handoff, committing = false; const wasOpened = opened, previous = active;
    const eligible = () => !signal.aborted && !ended && !peer.gone && peer.writable() && active === previous && !document.hidden && navigator.onLine && allowed();
    try {
      if (planned) {
        if (!idle()) { waiting(waitReason(), { path: peer.kind }); return false; }
        if (peer.networkProbePending || routes.remaining() && !peer.networkProbe) return false;
        approved = await prepare(signal); if (!approved || !eligible()) { waiting('handoff-refused', { path: peer.kind }); return false; }
      }
      // A busy output stream keeps producing consumption ACKs. Admit an idle
      // user's switch before waiting for zero in-flight records, then hold
      // output within the existing window while those records drain once.
      draining = planned && !!active;
      pause(true);
      // Drain releases before freezing the output offset. The new candidate
      // can then fence the old writer without waiting for the old network.
      const budget = planned ? Math.max(3000, Math.min(8000, (active?.latency.value || 0) * 2 + 1000)) : 1500;
      const deadline = performance.now() + budget;
      if (planned && inputAck !== sent) waiting('input-unconfirmed', { path: peer.kind, budgetMs: Math.round(budget), ...inputProgress() });
      while (eligible() && active && (inputAck !== sent || (planned && !settled())) && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
      draining = false;
      if (!eligible()) return false;
      if (planned && (inputAck !== sent || !settled())) {
        waiting(inputAck !== sent ? 'input-unconfirmed' : 'output-draining', { path: peer.kind, ...inputProgress() }); return false;
      }
      claiming = true;
      if (planned && active) {
        if (peer.handoff) {
          if (prepareSequence >= 2 ** 40) throw new Error('handoff limit');
          handoff = ++prepareSequence;
          await new Promise((resolve, reject) => {
            const abort = () => finish(new Error('cancelled'));
            const finish = error => { clearTimeout(timer); signal.removeEventListener('abort', abort); peer.prepareWait = undefined; error ? reject(error) : resolve(); };
            const timer = setTimeout(() => finish(new Error('prepare timeout')), 2500);
            peer.prepareWait = { id: handoff, resolve: () => finish(), reject: finish };
            signal.addEventListener('abort', abort, { once: true });
            try { send(peer, { type: 'prepare', id: handoff, epoch, out, input: sent }); } catch (error) { finish(error); }
          });
        } else {
          heldPeer = active;
          await new Promise((resolve, reject) => {
            const abort = () => finish(new Error('cancelled'));
            const finish = error => { clearTimeout(timer); signal.removeEventListener('abort', abort); heldPeer.holdWait = undefined; error ? reject(error) : resolve(); };
            const timer = setTimeout(() => finish(new Error('hold timeout')), 2000);
            heldPeer.holdWait = () => finish(); signal.addEventListener('abort', abort, { once: true });
            send(heldPeer, { type: 'hold', epoch });
          });
        }
      }
      if (!eligible()) return false;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { peer.wait = undefined; reject(new Error('activation timeout')); }, 2500);
        peer.wait = { handoff, resolve: () => { clearTimeout(timer); resolve(); }, reject: error => { clearTimeout(timer); reject(error); } };
        // From dispatch onwards the server may have retired the old writer.
        // Lifecycle hints must let the bounded activation confirmation settle.
        if (activationController === controller) activationController = undefined;
        committingPeer = peer;
        try { send(peer, { type: 'activate', epoch, out, input: sent, ...(handoff === undefined ? {} : { handoff }) }); committing = true; }
        catch (error) { peer.wait.reject(error); peer.wait = undefined; }
      });
      peer.networkProbe = false;
      if (peer.kind === 'direct') directExpedited = false;
      if (wasOpened) routes.changed(); relayDelay = 250; return true;
    } catch (error) {
      if (!(signal.aborted && !committing) && error.message !== 'busy') { lost(peer); if (committing && active === previous) { active = undefined; pause(true); } }
      return false;
    }
    finally {
      if (activationController === controller) activationController = undefined;
      if (committingPeer === peer) committingPeer = undefined;
      controller.abort();
      draining = false; claiming = false; transitioning = false;
      if (handoff !== undefined && active !== peer && !peer.gone) { try { send(peer, { type: 'cancel-prepare', epoch, id: handoff }); } catch { lost(peer); } }
      if (heldPeer && active === heldPeer && !heldPeer.gone) { try { send(heldPeer, { type: 'unhold', epoch }); } catch { lost(heldPeer); } }
      const held = heldOutput; heldOutput = []; heldBytes = 0;
      if (active) for (const [from, value] of held) receive(from, value);
      if (active) pause(false);
      if (!active && !ended) { ensureRelay(); promotionTimer = setTimeout(() => { const relay = peers.get('relay'); if (relay?.ready) void activate(relay); }, 250); }
      if (approved) parent.postMessage({ type: 'codex-direct-finished', frame: new URLSearchParams(location.search).get('frame') }, location.origin);
    }
  }
  function peerFor(kind, send, close, buffered, deferred = false, writable = () => true) {
    const peer = { kind, startedAt: performance.now(), progressAt: -Infinity, send, close, buffered, writable, ready: false, gone: false, epoch: 0, nonce: 0, ping: 0, latency: createRoundTrip(), health: createHeartbeatPolicy(), quality: createPathQuality(), qualityWins: 0, qualityVote: 0 };
    peer.interaction = createInteractionObserver(() => {
      if (!document.hidden && navigator.onLine && !isPaused && !claiming && !targetPending)
        parent.postMessage({ type: 'codex-file-pressure', frame }, location.origin);
    });
    if (!deferred) peer.startTimer = setTimeout(() => lost(peer), 12000); peers.set(kind, peer); return peer;
  }
  function ensureRelay() {
    if (ended || peers.has('relay') || relayTimer || document.hidden || !navigator.onLine) return;
    relayTimer = setTimeout(() => {
      relayTimer = undefined;
      if (ended || peers.has('relay') || document.hidden || !navigator.onLine) return;
      const url = new URL('/session/connect', location.href); url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      for (const [key, value] of Object.entries({ viewer, streamId: id, mode: terminal ? 'terminal' : 'desktop', ...(standby ? { standby: '1' } : {}), ...(terminal || {}) })) url.searchParams.set(key, value);
      trace('relay-start', { path: 'relay' });
      const ws = new WebSocket(nodeURL(url)), peer = peerFor('relay', value => ws.send(JSON.stringify(value)), () => ws.close(), () => ws.bufferedAmount, false, () => ws.readyState === WebSocket.OPEN);
      ws.addEventListener('open', () => { trace('relay-open', { path: 'relay', durationMs: Math.round(performance.now() - peer.startedAt) }); if (!ended && !peer.gone) ws.send(JSON.stringify({ type: 'auth', csrf })); });
      ws.addEventListener('message', event => { try { if (typeof event.data !== 'string' || event.data.length > 24576) throw new Error(); receive(peer, JSON.parse(event.data)); } catch { lost(peer); } });
      ws.addEventListener('close', () => lost(peer)); ws.addEventListener('error', () => lost(peer));
      relayDelay = Math.min(4000, relayDelay * 2);
    }, opened ? relayDelay : 0);
  }
  function scheduleDirect(delay = probeDelay) {
    if (ended || recheck.running || directHalted || targetPending || directController || peers.has('direct') || !canTryDirect() || document.hidden || !navigator.onLine || active?.kind === 'direct') return;
    const wait = directExpedited ? Math.max(Math.min(delay, 1000), routes.networkWait()) : Math.max(delay, routes.remaining()), due = performance.now() + wait;
    if (directTimer && directDue <= due) return;
    clearTimeout(directTimer); directDue = due;
    trace('retry', { path: 'direct', waitMs: Math.round(wait) });
    directTimer = setTimeout(() => { directTimer = undefined; void connectDirect(); }, wait);
  }
  async function promote(peer) {
    if (ended || targetPending || peer.gone || peer.syncing || peer.health.suspect || peer.promoting || active === peer || document.hidden || !navigator.onLine) return;
    peer.promoting = true;
    try {
      const previous = active;
      if (previous) {
        peer.quality.buffered(peer.buffered()); previous.quality.buffered(previous.buffered());
        for (const path of [peer, previous]) {
          const metrics = path.quality.metrics;
          if (metrics.penaltyMs >= 50 && !path.pressureReported) { path.pressureReported = true; trace('path-quality', { path: path.kind, ...metrics }); }
          else if (metrics.penaltyMs < 25) path.pressureReported = false;
        }
        const direct = peer.kind === 'direct' ? peer : previous;
        if (direct.transport && (!direct.routeAt || performance.now() - direct.routeAt > 3000)) {
          direct.routeKind = rtcRouteKind(await direct.transport.stats()); direct.routeAt = performance.now();
        }
        if (active !== previous || ended || targetPending || creating() || peer.gone) return;
        const preferred = healthy(peer) && pathPreferred({ candidateMs: peer.quality.scoreMs, currentMs: previous.quality.scoreMs, candidate: peer.kind, turn: direct.routeKind !== 'direct' });
        if (peer.qualityVote !== peer.quality.version) { peer.qualityVote = peer.quality.version; peer.qualityWins = preferred ? Math.min(2, peer.qualityWins + 1) : 0; }
        if (!preferred || peer.qualityWins < 2) {
          waiting(peer.quality.rttMs === null || previous.quality.rttMs === null || preferred ? 'quality-warming' : 'quality', {
            path: peer.kind,
            ...(peer.quality.scoreMs === null ? {} : { candidateMs: Math.round(peer.quality.scoreMs) }), ...(previous.quality.scoreMs === null ? {} : { currentMs: Math.round(previous.quality.scoreMs) }),
          });
          if (!preferred && peer.kind === 'direct' && peer.quality.rttMs !== null && previous.quality.rttMs !== null && !peer.qualityReported) { peer.qualityReported = true; issue('quality'); }
          return;
        }
        if (peer.qualityReported) { peer.qualityReported = false; issue(''); }
      }
      if (!active || (idle() && !peer.networkProbePending && (!routes.remaining() || peer.networkProbe))) {
        if (await activate(peer, !!active)) {
          peer.qualityWins = 0;
          if (peer.kind === 'relay') issue('quality');
        }
      } else if (!idle()) waiting(waitReason(), { path: peer.kind });
      else if (peer.networkProbePending) waiting('quality-warming', { path: peer.kind });
      else waiting('cooldown', { path: peer.kind, waitMs: Math.ceil(routes.remaining()) });
    } catch {} finally {
      peer.promoting = false;
      if (!ended && !peer.gone && active !== peer) { clearTimeout(promotionTimer); promotionTimer = setTimeout(() => void promote(peer), Math.max(1000, peer.networkProbe ? 0 : routes.remaining())); }
    }
  }
  async function connectDirect(prepared) {
    if (ended || directHalted || targetPending || directController || peers.has('direct') || document.hidden || !navigator.onLine || !canTryDirect()) return;
    lastWaitReason = ''; trace('direct-start', { path: 'direct', attempt: directAttempts + 1 });
    const expedited = directExpedited; directExpedited = false;
    if (expedited) routes.networkProbeStarted();
    const controller = directController = new AbortController(); let transport, peer, failureReason = 'negotiation';
    try {
      transport = prepared?.transport || await desktopTransport(viewer, live => { if (!live && peer) lost(peer); }, { probe: true, signal: controller.signal, terminal, streamId: id, standby, bootstrap, failed: reason => { failureReason = reason; issue(reason); }, trace });
      if (!transport) throw new Error();
      const channel = transport.video(); channel.binaryType = 'arraybuffer';
      peer = peerFor('direct', value => sendControl(channel, value), () => transport.close(), () => channel.bufferedAmount, true, () => channel.readyState === 'open'); peer.transport = transport;
      if (prepared) prepared.peer = peer;
      peer.networkProbe = expedited;
      const decoder = controlDecoder(value => receive(peer, value), () => lost(peer));
      channel.addEventListener('message', event => { if (!peer.gone) decoder.push(event.data); }); channel.addEventListener('close', () => lost(peer)); channel.addEventListener('error', () => lost(peer));
      if (!prepared) await transport.start(); await transport.control.request('ping', {});
      if (active) await new Promise((resolve, reject) => { const timer = setTimeout(resolve, STABLE_ROUTE); controller.signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('cancelled')); }, { once: true }); });
      if (ended || peer.gone || controller.signal.aborted) throw new Error();
      await transport.control.request('ping', {}); await transport.control.request('activate', {});
      await new Promise((resolve, reject) => { peer.welcome = resolve; transport.viewerReady(); const timer = setTimeout(() => reject(new Error('no standby')), 3000); peer.welcome = () => { clearTimeout(timer); resolve(); }; });
      peer.networkProbe ||= directExpedited; directExpedited = false;
      directAttempts = 0; probeDelay = 15000; void promote(peer);
      return peer;
    } catch (error) {
      if (peer) lost(peer); else transport?.close();
      if (!controller.signal.aborted) {
        const retry = directRetry(error?.reason || failureReason, directAttempts++);
        directHalted = retry.stop; probeDelay = retry.delay;
        directStopReason = retry.stop ? error?.reason || failureReason : '';
        if (retry.stop) trace('probe-stopped', { path: 'direct', reason: directStopReason, attempt: directAttempts });
      }
    }
    finally { if (directController === controller) directController = undefined; scheduleDirect(); }
  }
  let preparedProbe;
  const recheck = createRTCRecheck({
    trace,
    probeStatus: () => ended ? null : ({ probe: directHalted ? 'stopped' : healthy(peers.get('direct')) ? 'ready' : directController ? 'probing' : 'retrying', probeReason: directHalted ? directStopReason : '' }),
    allowed: () => !ended && !!active?.ready && !targetPending && !directController,
    idle: () => idle() && settled() && inputAck === sent && !creating() && !targetPending && !transitioning && !claiming && healthy(peers.get('relay')),
    current: async automatic => {
      const peer = active;
      if (!peer || automatic && !healthy(peer)) return;
      const routeKind = automatic && peer.transport ? rtcRouteKind(await peer.transport.stats()) : undefined;
      if (peer === active) return { rttMs: peer.quality.rttMs ?? socket.rttMs, routeKind };
    },
    open: async signal => {
      clearTimeout(directTimer); directTimer = undefined; ensureRelay();
      const prepared = preparedProbe = { target: terminal && { ...terminal } };
      prepared.transport = await desktopTransport(viewer, live => { if (!live && prepared.peer) lost(prepared.peer); }, { probe: true, signal, terminal: prepared.target, streamId: id, standby, bootstrap, trace });
      return prepared.transport;
    },
    verify: async (transport, signal) => {
      // Opening the data channel does not attach the upstream. Only the
      // later activation and renderer-ready byte can replace the old writer.
      const channel = transport.video();
      if (!await streamChannelOpen(channel, signal)) throw Object.assign(Error('候选数据通道未就绪'), { reason: 'channel-timeout' });
      await transport.control.request('ping', {});
    },
    replace: async (transport, signal) => {
      const relay = peers.get('relay'), previous = peers.get('direct'), prepared = preparedProbe;
      const eligible = () => !signal.aborted && !transport.closed && transport.channel?.readyState === 'open' && !targetPending && healthy(relay) &&
        (!terminal || prepared.target.terminalId === terminal.terminalId && prepared.target.terminalToken === terminal.terminalToken);
      if (!eligible()) return;
      relay.networkProbe = true; relay.networkProbePending = false;
      if (active !== relay && !await activate(relay, true, eligible)) return;
      if (active !== relay) return;
      if (!eligible()) {
        if (healthy(previous)) { previous.networkProbe = true; void promote(previous); }
        return;
      }
      if (previous) lost(previous);
      directHalted = false; directExpedited = true;
      const peer = await connectDirect(prepared);
      // The lifetime callback belongs to the candidate adopted by this call.
      if (prepared) prepared.peer = peer;
      return peer && !peer.gone ? { retained: true, state: active === peer ? 'selected' : 'verified' } : undefined;
    },
  });
  const networkRefresh = createRTCNetworkRefresh({
    // Recovery can already promote the prepared peer while the relay is active.
    // Start a refresh only for a direct path that has completed its handoff.
    allowed: () => !ended && !recheck.running && !directController && !directHalted && canTryDirect() &&
      active?.kind === 'direct' && active.ready && !targetPending && waitReason() !== 'standby',
    refresh: async reason => { await recheck.run(undefined, { automatic: reason }); scheduleDirect(); },
  });
  function wake(event) {
    if (ended) return;
    networkRefresh.wake(event);
    trace('network-change', { reason: document.hidden ? 'hidden' : !navigator.onLine ? 'offline' : event?.type === 'visibilitychange' ? 'visible' : event?.type === 'online' ? 'online' : 'changed' });
    if (document.hidden || !navigator.onLine) {
      activationController?.abort();
      if (committingPeer) committingPeer.heartbeatPaused = true;
      recheck.cancel();
      directExpedited = false;
      if (targetPending && !targetPending.sent) cancelTarget(switchBusy('页面已隐藏或离线，切换未发送；返回后请再点目标终端'));
      clearTimeout(directTimer); directTimer = undefined;
      clearTimeout(relayTimer); relayTimer = undefined;
      for (const peer of peers.values()) { clearTimeout(peer.timer); peer.timer = undefined; clearTimeout(peer.deadline); peer.ping = 0; peer.progressAt = -Infinity; peer.transport?.health.cancel(); peer.latency.clear(); peer.quality.clear(); peer.health.cancel(); }
      measured();
      // The browser's connectivity hint can describe its default route while
      // an established LAN/VPN peer still works. Suspend admission until a
      // fresh foreground echo; native close/ICE events still retire dead paths.
      if (!navigator.onLine && active) { active.heartbeatPaused = true; pause(true); }
      return;
    }
    for (const peer of peers.values()) if (peer.ready && !peer.ping) heartbeat(peer, 250);
    if (directHalted) trace('probe-stopped', { path: 'direct', reason: directStopReason });
    if (active?.kind !== 'direct') {
      directExpedited = true;
      const candidate = peers.get('direct'); if (candidate?.ready) candidate.networkProbePending = true;
    }
    ensureRelay(); scheduleDirect(1000); const direct = peers.get('direct'); if (direct?.ready) void promote(direct);
  }
  Object.assign(socket, { binaryType: 'arraybuffer', protocol: '', onopen: null, onclose: null, onmessage: null, onerror: null, session: true,
    close: () => close(), reconnect: () => lost(active), stats: async () => active?.transport?.stats() || null,
    panelRequest(action, body = {}, signal) {
      const peer = active;
      if (ended || !peer?.ready || signal?.aborted) return Promise.reject(failure('会话通道未就绪'));
      if (!peer.writable()) { lost(peer); return Promise.reject(failure('连接正在关闭，本次操作未发送')); }
      if (action === 'switch-terminal') {
        if (!terminal || !peer.terminalSwitch || targetPending || creating() || transitioning || claiming || !canSwitchTarget() || targetSequence >= 2147483647) return Promise.reject(switchBusy('终端仍有操作进行中，切换未发送；完成后请再点目标终端'));
        const target = { terminalId: body.terminalId, terminalToken: body.terminalToken };
        if (!TERMINAL_IDS.includes(target.terminalId) || typeof target.terminalToken !== 'string' || !/^%\d{1,10}:\d{1,10}$/.test(target.terminalToken)) return Promise.reject(failure('终端目标无效', 400));
        return new Promise((resolve, reject) => {
          const id = ++targetSequence, abort = () => {
            if (targetPending?.id !== id) return;
            if (targetPending.sent) close('target-unknown');
            else cancelTarget(switchBusy('切换已取消且未发送；需要时请再点目标终端'));
          };
          const pending = targetPending = { id, target, peer, resolve, reject, signal, abort, sent: false };
          signal?.addEventListener('abort', abort, { once: true }); pause(true);
          if (peer.kind === 'relay') {
            // Retire only probes still admitted for the old pane. A ready
            // backup synchronizes the confirmed target on its existing path.
            clearTimeout(directTimer); directTimer = undefined; clearTimeout(promotionTimer);
            directExpedited = false;
            const candidate = peers.get('direct');
            if (!peer.targetSync || !candidate?.ready || !candidate.targetSync) { directController?.abort(); if (candidate) lost(candidate); }
          }
          void prepareTarget(pending);
        });
      }
      const mutation = ['create-terminal', 'open-terminal'].includes(action);
      const capable = action === 'create-terminal' ? terminal && peer.terminalCreate : !terminal && peer.terminalOpen;
      if ((mutation ? !capable || creating() || targetPending || transitioning || claiming : peer.kind !== 'direct' || !peer.panel || !['state', 'terminals'].includes(action)) || [...panelRequests.values()].some(p => p.action === action) || panelSequence >= 2147483647) return Promise.reject(failure('连接操作正在处理或不受支持，本次未发送', 429));
      if (mutation && new TextEncoder().encode(JSON.stringify(body)).length > 1024) return Promise.reject(failure('终端操作参数超过 1 KiB，本次未发送', 413));
      return new Promise((resolve, reject) => {
        const id = ++panelSequence, abort = () => finishPanel(id, panelFailure(action, '连接请求已取消，操作结果请核对终端列表'));
        panelRequests.set(id, { action, peer, epoch, resolve, reject, signal, abort, timer: setTimeout(() => finishPanel(id, panelFailure(action, '连接请求超时，操作结果请核对终端列表', 504)), mutation ? 6500 : 5000) }); signal?.addEventListener('abort', abort, { once: true });
        try { send(peer, { type: 'panel', id, epoch, action, ...(mutation ? { body } : {}) }); } catch { finishPanel(id, panelFailure(action, '连接请求未完成')); }
      });
    },
    send(data) {
      const peer = active;
      if (!peer || claiming || ended || !opened) throw new Error('session paused');
      // CLOSING can be observable before the close event (notably WebKit).
      // No bytes were admitted: don't advance the sequence or fabricate an
      // unknown input on resume. Actual send failures remain unreplayed.
      if (!peer.writable()) { lost(peer); throw failure('连接正在关闭，本次操作未发送'); }
      const value = terminal ? JSON.parse(data) : null;
      if (terminal && peer.terminalAttachment && attachmentState !== 'ready') {
        if (['ack', 'health'].includes(value.type)) return;
        throw failure('当前没有就绪的终端，本次输入未发送');
      }
      const bytes = terminal ? new TextEncoder().encode(data + '\n') : new Uint8Array(data.buffer || data, data.byteOffset || 0, data.byteLength);
      if (!bytes.length || bytes.length > 128 * 1024 || inputSizes.size >= 64 || inputBytes + bytes.length > 128 * 1024) { close('input-pressure'); throw new Error('input pressure'); }
      const userInput = !!terminal && (value.type === 'input' || value.type === 'control' && ['paste', 'key', 'edit'].includes(value.action));
      const id = ++sent, parts = Math.ceil(bytes.length / CHUNK); inputSizes.set(id, { size: bytes.length, at: performance.now(), userInput }); inputBytes += bytes.length;
      try { for (let part = 0; part < parts; part++) send(peer, { type: 'input', epoch, id, part, parts, data: encode(bytes.subarray(part * CHUNK, (part + 1) * CHUNK)) }); }
      catch { lost(peer); }
    },
  });
  Object.defineProperties(socket, { readyState: { enumerable: true, get: () => ended ? 3 : opened ? 1 : 0 }, direct: { enumerable: true, get: () => active?.kind === 'direct' }, rttMs: { get: () => !ended && active?.ready && !active.gone ? active.latency.value : null }, terminalAttachment: { get: () => !!terminal && active?.terminalAttachment === true }, attachmentState: { get: () => attachmentState }, panelReady: { get: () => !ended && active?.kind === 'direct' && active.panel === true }, terminalOpen: { get: () => !terminal && !ended && active?.ready === true && active.terminalOpen === true }, terminalCreate: { get: () => !!terminal && !ended && active?.ready === true && active.terminalCreate === true }, terminalSwitch: { get: () => !!terminal && !ended && active?.ready === true && active.terminalSwitch === true }, bufferedAmount: { enumerable: true, get: () => inputBytes + (active?.buffered() || 0) } });
  for (const name of ['online', 'offline']) window.addEventListener(name, wake);
  navigator.connection?.addEventListener('change', wake); document.addEventListener('visibilitychange', wake);
  return { socket, start() { ensureRelay(); scheduleDirect(0); }, close, wake, async recheck(report) { await recheck.run(report); scheduleDirect(); },
    get paused() { return isPaused; }, get transport() { return active?.transport || null; }, get idle() { return inputAck === sent; } };
}
