import { pathPreferred, ROUTE_COOLDOWN } from './transport-policy.js';
import { rtcRouteKind } from './rtc-stats.js';

const failureReasons = Object.freeze({ rpc_timeout: 'rpc-timeout', heartbeat_timeout: 'heartbeat', local_http_timeout: 'local-http-timeout', local_http_error: 'local-http-error', peer_closed: 'peer-closed', channel_error: 'channel-error', control_protocol: 'control-protocol', control_send: 'control-send' });
const candidateReasons = ['unsupported', 'disabled', 'auth', 'target', 'busy', 'native-busy', 'queue-timeout', 'negotiation-timeout', 'negotiation', 'connection', 'signaling', 'signaling-timeout', 'gathering-timeout', 'ice-timeout', 'channel-timeout', 'timeout', 'protocol', 'signal-failed'];

// Android can keep reporting offline on a usable LAN or VPN. Only a fresh
// authenticated node status may override that hint. Keep it in this document,
// never in storage, and invalidate it before existing network handlers run.
let reachableDespiteOffline = false;
export function nodeOnline() { return navigator.onLine || reachableDespiteOffline; }
export function setNodeReachable(reachable) {
  const before = nodeOnline();
  reachableDespiteOffline = reachable === true && !navigator.onLine;
  return before !== nodeOnline();
}
if (globalThis.window?.addEventListener) {
  for (const type of ['offline', 'online', 'pagehide']) {
    window.addEventListener(type, () => { reachableDespiteOffline = false; }, true);
  }
}

// Network Information can report changing bandwidth on the same interface.
// Coalesce those hints, ignore short visibility pulses, and leave failed-path
// retries to the existing route policy.
export function createRTCNetworkRefresh({ allowed, refresh, now = () => performance.now() }) {
  let timer, hiddenAt, offline = false, trigger, lastRefresh = -Infinity;
  function cancel() { clearTimeout(timer); timer = trigger = undefined; }
  function wake(event) {
    const time = now(), online = nodeOnline();
    const resumed = !document.hidden && hiddenAt !== undefined && time - hiddenAt >= 10000;
    if (document.hidden) hiddenAt ??= time; else hiddenAt = undefined;
    const reconnected = offline && online;
    offline = !online;
    if (resumed || reconnected) trigger = 'restored';
    else if (event?.type === 'change') trigger ??= 'change';
    if (document.hidden || !online) {
      // A switch while hidden may precede a short foreground resume.
      clearTimeout(timer); timer = undefined; return;
    }
    if (!trigger || timer !== undefined) return;
    if (time - lastRefresh < ROUTE_COOLDOWN || !allowed()) { trigger = undefined; return; }
    timer = setTimeout(() => {
      const reason = trigger;
      timer = trigger = undefined;
      if (document.hidden || !nodeOnline() || !allowed()) return;
      lastRefresh = now();
      void refresh(reason);
    }, 500);
  }
  return { wake, cancel };
}

// One explicit probe, no queue. Candidate admission is bounded to 26 seconds.
// Service promotion and legacy viewer activation can commit to their bounded
// RPC: soft lifecycle cancellation then waits for adoption; explicit shutdown
// still aborts the peer.
export function createRTCRecheck({ open, current, allowed, idle, verify, replace, trace = () => {}, probeStatus = () => null }) {
  let pending, committing = false;
  return { get running() { return !!pending; }, cancel({ force = false } = {}) { if (!committing || force) pending?.abort(); }, async run(report = () => {}, { automatic } = {}) {
    if (pending) { report({ state: 'busy' }); return; }
    if (!allowed() || document.hidden || !nodeOnline()) { report({ state: 'unavailable' }); return; }
    const controller = pending = new AbortController(), timer = setTimeout(() => controller.abort(), 26000);
    let candidate, retained = false, step = 'candidate', result = 'failed', reason, outcome, status;
    let candidateClosed = false;
    const closeCandidate = () => { if (candidate && !retained && !candidateClosed) { candidateClosed = true; try { candidate.close(); } catch {} } };
    const cancelled = () => Object.assign(Error('直连重测已取消'), { name: 'AbortError' });
    let rejectAbort;
    const aborted = new Promise((_, reject) => { rejectAbort = reject; }); void aborted.catch(() => {});
    const abort = () => { try { closeCandidate(); } finally { rejectAbort(cancelled()); } };
    controller.signal.addEventListener('abort', abort, { once: true });
    const wait = async run => {
      if (controller.signal.aborted) throw cancelled();
      const value = await Promise.race([Promise.resolve().then(() => { if (controller.signal.aborted) throw cancelled(); return run(); }), aborted]);
      if (controller.signal.aborted) throw cancelled();
      return value;
    };
    const startedAt = performance.now();
    const log = type => { try { trace(type, { path: 'direct', step, durationMs: Math.max(0, Math.round(performance.now() - startedAt)), ...(automatic ? { automatic: true } : {}),
      ...(type === 'recheck-ended' ? { result, reason, outcome, status, ...probeStatus() } : {}) }); } catch { /* Diagnostics never control adoption. */ } };
    try {
      log('recheck-start');
      report({ state: 'probing' });
      await wait(async () => {
        const opened = await open(controller.signal);
        if (controller.signal.aborted) { opened?.close(); throw cancelled(); }
        candidate = opened;
      });
      if (!candidate) throw Error('candidate unavailable');
      step = 'connect';
      await wait(() => candidate.start());
      step = 'health';
      for (let n = 0; n < 3; n++) await wait(() => candidate.health.ping());
      if (verify) await wait(() => verify(candidate, controller.signal));
      step = 'stats';
      const route = rtcRouteKind(await wait(() => candidate.stats())), previous = await wait(() => current(!!automatic));
      if (controller.signal.aborted || !allowed() || document.hidden || !nodeOnline()) throw Error('cancelled');
      const unverifiedAgainstDirect = automatic && previous?.routeKind === 'direct' && route !== 'direct';
      const candidateMs = candidate.health.rttMs, currentMs = previous?.rttMs;
      const gain = Number.isFinite(candidateMs) && Number.isFinite(currentMs) && currentMs - candidateMs >= Math.max(15, currentMs * .2);
      const insufficientGain = automatic === 'change' && previous?.routeKind === 'direct' && !gain;
      if (unverifiedAgainstDirect || insufficientGain || previous && Number.isFinite(previous.rttMs) &&
          !pathPreferred({ candidateMs, currentMs, candidate: 'direct', turn: route !== 'direct' })) {
        result = 'kept'; reason = 'quality'; outcome = 'confirmed'; report({ state: result, reason }); return;
      }
      step = 'idle';
      report({ state: 'waiting' });
      while (!idle()) {
        if (controller.signal.aborted || !allowed() || document.hidden || !nodeOnline()) throw Error('cancelled');
        await wait(() => new Promise(resolve => setTimeout(resolve, 100)));
      }
      if (controller.signal.aborted || !allowed() || document.hidden || !nodeOnline()) throw Error('cancelled');
      step = 'switch'; log('recheck-switch');
      report({ state: 'switching' });
      const commit = () => {
        if (controller.signal.aborted || pending !== controller) return false;
        committing = true; step = 'commit'; clearTimeout(timer); return true;
      };
      // Adoption may already have dispatched an activation. Keep its slot until
      // the replacement's own bounded commit and cleanup have completed.
      const replacement = await replace(candidate, controller.signal, commit);
      retained = replacement?.retained === true;
      if (controller.signal.aborted) throw cancelled();
      result = replacement?.state || 'deferred'; outcome = retained ? 'confirmed' : undefined;
      // The replacement's state describes this probe, not future peer health.
      report({ state: result });
    } catch (error) {
      result = controller.signal.aborted ? 'cancelled' : 'failed';
      reason = controller.signal.aborted ? 'aborted' : Object.hasOwn(failureReasons, error?.code) ? failureReasons[error.code] :
        candidateReasons.includes(error?.reason) ? error.reason : Number.isInteger(error?.status) ? 'http-status' : 'connection';
      status = error?.status;
      outcome = ['unknown', 'rejected', 'canceled'].includes(error?.outcome) ? error.outcome : ['switch', 'commit'].includes(step) ? 'unknown' : controller.signal.aborted ? 'canceled' : 'rejected';
      report({ state: result });
    }
    finally { clearTimeout(timer); controller.signal.removeEventListener('abort', abort); closeCandidate(); if (pending === controller) { pending = undefined; committing = false; } log('recheck-ended'); }
  } };
}
