import { createTraceReporter, connectionProgress } from '/connection-trace.js';
import { nodeURL } from '/node-scope.js';
import { rtcIceServers } from '/rtc-ice.js';
import RFB, { releaseCapture } from '/novnc-bundle.js';
import { desktopTransport, canTryDirect } from '/rtc-transport.js';
import { createDesktopPointer } from './desktop-pointer.js';
import { createFrameHold } from './frame-hold.js';
import { routePolicy, STABLE_ROUTE } from '/transport-policy.js';
import { createStreamClient } from './stream-client.js';
import { afterFirstFrame } from './first-frame.js';
import { createFramebufferGate } from '/framebuffer-gate.js';
import { createPanelBridge } from '/control.js';
import { rtcHints } from '/rtc-hints.js';
import { createRTCRecheck, nodeOnline, setNodeReachable } from '/rtc-recheck.js';
import { createDesktopInput } from '/desktop-input.js';
import { createDesktopTouchInput } from '/desktop-touch-input.js';

const status = document.getElementById('status');
const viewer = new URLSearchParams(location.search).get('viewer');
const frame = new URLSearchParams(location.search).get('frame');
let networkDebug = new URLSearchParams(location.search).get('networkDebug') === '1';
const reportTrace = createTraceReporter(frame, { enabled: () => networkDebug });
const trace = (type, detail = {}) => {
  const progress = connectionProgress(type, detail);
  if (progress) parent.postMessage({ type: 'codex-connection-progress', frame, ...progress }, location.origin);
  reportTrace(type, detail);
};
const viewport = document.getElementById('viewport');
const frameHold = createFrameHold(viewport), fastConnect = new URLSearchParams(location.search).get('fast') === '1', routes = routePolicy();
const streamEnabled = new URLSearchParams(location.search).get('stream') === '1';
let streamClient, streamPaused = false, streamCsrf = '', rtcConfig;
const remoteKeys = new Map();
let lastMouse = { x: 0, y: 0, buttons: 0 }, releaseMouse = false;
const screen = document.getElementById('screen');
const panLayer = document.getElementById('pan-layer');
const preferences = { standby: false, zoom: 'fit', pan: false, blocked: true, revision: -1, pointerMode: 'touch', scrollTarget: 'viewport' };
const legacyRecheck = createRTCRecheck({
  trace,
  allowed: () => viewing && !stopping && !preferences.standby && !switching && !probeController,
  idle: idleForSwitch,
  current: () => transport && ({ rttMs: transport.health.rttMs }),
  open: async signal => {
    let candidate;
    candidate = await desktopTransport(viewer, () => { if (transport === candidate) reportControl(); }, { probe: true, signal, trace, bootstrap: () => rtcConfig && ({ ...rtcConfig, csrf: streamCsrf }) });
    return candidate;
  },
  replace: async (candidate, signal, commit) => {
    const previous = rfb, version = connectionEpoch; let adopted = false;
    try {
      if (!await prepareSwitch(signal) || rfb !== previous || connectionEpoch !== version || stopping || document.hidden || !nodeOnline() || pressedKeys.size || pressedPointers.size || pointerControls.busy || desktopInput.composing || desktopInput.busy || performance.now() - lastInteraction < 800 || signal.aborted) return;
      switching = true; switchingFrom = previous; stopHealth(); frameHold.capture(canvas);
      // Activation can retire the old viewer before its reply reaches us.
      // Soft lifecycle hints must retain this bounded, already-dispatched RPC.
      if (!commit()) return;
      await candidate.control.request('activate', {});
      if (rfb !== previous || connectionEpoch !== version || stopping || signal.aborted) return;
      attachViewer(candidate); adopted = true; return { retained: true, state: 'selected' };
    } finally { if (!adopted) recoverSwitch(previous, version); }
  },
});
let rfb, retry, stopping = false, resizeReady = false, frameReadiness, frameGate;
let transport, directFailed = false, connectionEpoch = 0, transportName = '';
let viewing = false, connecting = false, switching = false, switchingFrom, probeTimer, probeController, probeDelay = 15000, switchSequence = 0, switchApproval;
let healthTimer, healthGeneration = 0, healthNetworkCheck = false, viewAnchor, restoringView = false;
let networkDetails = null, directIssue = '', statsPending = false;
const pressedKeys = new Set(), pressedPointers = new Set();
let lastInteraction = -Infinity, idleTimer;
let canvas, layoutFrame = 0, reportFrame = 0, lastReport = '', drag = null, scrollGesture = null;
let desktopText, desktopFocusFrame = 0, touchControls;
const desktopInput = createDesktopInput({ screen, field: document.getElementById('desktop-input'), status: document.getElementById('desktop-input-status'),
  current: () => canvas, allowed: () => viewing && !switching && !streamPaused && !frameGate?.blocked && !preferences.standby && !preferences.pan && !preferences.blocked && !preferences.busy && !stopping,
  paste: (text, id, edit) => new Promise(resolve => {
    desktopText = { id, resolve, timer: setTimeout(() => {
      if (desktopText?.id !== id) return;
      desktopText = undefined; resolve({ outcome: 'unknown' });
    }, 8500) };
    parent.postMessage({ type: 'codex-desktop-text', frame, id, text, ...(edit || {}) }, location.origin);
  }), changed: value => { parent.postMessage({ type: 'codex-desktop-input-state', frame, ...value }, location.origin); touchControls?.update(); reportView(); } });
touchControls = createDesktopTouchInput({ input: desktopInput, field: document.getElementById('desktop-input'), root: document.getElementById('desktop-touch-input'),
  allowed: () => !!canvas && viewing && preferences.desktopIme !== false && !switching && !streamPaused && !frameGate?.blocked && !preferences.standby && !preferences.pan && !preferences.blocked && !preferences.busy && !stopping,
  // Dispatch on the current iframe synchronously so opening the parent's long
  // text field also retains the touch gesture required to show its keyboard.
  action: action => window.frameElement?.dispatchEvent(new CustomEvent('codex-desktop-touch-action', { bubbles: true, detail: { frame, action } })) });
const pointerControls = createDesktopPointer({ viewport, screen, cursor: document.getElementById('touch-cursor'), controls: document.getElementById('pointer-controls'),
  changed: () => { lastInteraction = performance.now(); reportView(); clearTimeout(idleTimer); idleTimer = setTimeout(reportView, 850); },
  chooseScroll: scrollTarget => parent.postMessage({ type: 'codex-pointer-options', frame, scrollTarget }, location.origin) });
function announce(state) {
  parent.postMessage({ type: 'codex-desktop', state, frame, transport: transportName }, location.origin);
}
function reportNetwork() {
  const rttMs = viewing && !streamPaused && !document.hidden && nodeOnline() ? streamClient ? streamClient.socket.rttMs : transport?.health.rttMs ?? null : null;
  parent.postMessage({ type: 'codex-transport', frame, details: networkDetails, rttMs, issue: directIssue }, location.origin);
}
function directFailure(reason) { directIssue = reason; reportNetwork(); }
async function refreshNetwork() {
  const current = transport;
  if (!current || !viewing || statsPending || stopping) return;
  statsPending = true;
  try {
    const details = await current.stats();
    if (transport === current && viewing && !stopping) { networkDetails = details; reportNetwork(); }
  } catch {} finally { statsPending = false; }
}
function reportControl() {
  parent.postMessage({ type: 'codex-control-state', frame, ready: transportName === 'direct' && transport?.control.ready === true }, location.origin);
  panelBridge.report();
  scheduleProbe();
}
const panelBridge = createPanelBridge({ frame, current: () => streamClient?.socket, connected: () => viewing && streamClient?.socket.readyState === 1,
  canOpen: () => !preferences.standby && !preferences.blocked && !switching && !streamPaused && !pressedKeys.size && !pressedPointers.size && !pointerControls.busy && !desktopInput.composing && !desktopInput.busy });
window.addEventListener('message', event => {
  const value = event.data;
  if (event.origin !== location.origin || event.source !== parent || value?.frame !== frame || !Number.isSafeInteger(value.id) || value.id < 1) return;
  if (value.type === 'codex-control-cancel') { transport?.control.close(); return; }
  if (value.type !== 'codex-control-request') return;
  const current = transport;
  const request = current?.control.ready && !preferences.blocked
    ? current.control.request(value.action, value.body)
    : Promise.reject(Object.assign(new Error('直连暂不可用，本次操作未发送'), { outcome: 'rejected' }));
  void request.then(result => {
    parent.postMessage({ type: 'codex-control-result', frame, id: value.id, ok: true, value: result }, location.origin);
  }, error => {
    parent.postMessage({ type: 'codex-control-result', frame, id: value.id, ok: false,
      error: { message: error.message, outcome: error.outcome || 'unknown', status: error.status } }, location.origin);
  });
});
function reportView() {
  cancelAnimationFrame(reportFrame);
  reportFrame = requestAnimationFrame(() => {
    if (!canvas?.width) return;
    const scale = canvas.getBoundingClientRect().width / canvas.width;
    if (!Number.isFinite(scale) || scale <= 0) return;
    const report = { type: 'codex-desktop-view', frame, revision: preferences.revision, scale: Math.round(scale * 10000) / 10000, width: canvas.width, height: canvas.height,
      frameReady: !frameGate?.blocked, resizeReady: resizeReady && !frameGate?.blocked, idle: !pressedKeys.size && !pressedPointers.size && !pointerControls.busy && !desktopInput.composing && !desktopInput.busy && !desktopInput.touch && performance.now() - lastInteraction >= 800 };
    const signature = JSON.stringify(report);
    if (signature === lastReport) return;
    lastReport = signature;
    parent.postMessage(report, location.origin);
  });
}
const canvasObserver = new ResizeObserver(reportView);
function rememberView() {
  if (!viewing || restoringView || !canvas?.width || !canvas?.height) return;
  const scale = canvas.getBoundingClientRect().width / canvas.width;
  if (scale > 0 && Number.isFinite(scale)) viewAnchor = { zoom: preferences.zoom, x: viewport.scrollLeft / scale, y: viewport.scrollTop / scale };
}
viewport.addEventListener('scroll', rememberView);
function releaseRemoteInput(mouseDown) {
  for (const [code, keysym] of [...remoteKeys]) rfb.sendKey(keysym, code, false);
  remoteKeys.clear();
  if (mouseDown && canvas) {
    canvas.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, view: window, button: 0, buttons: 0, clientX: lastMouse.x, clientY: lastMouse.y }));
    releaseCapture();
  }
}
function applyView() {
  cancelAnimationFrame(layoutFrame);
  const nextCanvas = screen.querySelector('canvas');
  if (nextCanvas !== canvas) {
    desktopInput.cancel();
    canvasObserver.disconnect();
    canvas = nextCanvas;
    if (canvas) canvasObserver.observe(canvas);
  }
  const rect = canvas?.getBoundingClientRect();
  const center = {
    x: rect?.width ? (viewport.clientWidth / 2 - rect.left) / rect.width : 0.5,
    y: rect?.height ? (viewport.clientHeight / 2 - rect.top) / rect.height : 0.5,
  };
  const widthFit = preferences.zoom === 'width' && canvas?.width && canvas?.height;
  const manual = typeof preferences.zoom === 'number' && canvas?.width && canvas?.height;
  const scrollTop = viewport.scrollTop;
  screen.style.width = widthFit ? `${viewport.clientWidth}px` : manual ? `${Math.round(canvas.width * preferences.zoom)}px` : '100%';
  screen.style.height = widthFit ? `${Math.ceil(canvas.height * viewport.clientWidth / canvas.width)}px` : manual ? `${Math.round(canvas.height * preferences.zoom)}px` : '100%';
  // Release a synthetic drag on its original stream before viewOnly changes.
  pointerControls.update(canvas, viewing && !streamPaused && !frameGate?.blocked, preferences);
  if (rfb) {
    // Resize the local container through public APIs; remote pixels and input coordinates stay intact.
    rfb.scaleViewport = true;
    rfb.focusOnClick = preferences.desktopIme === false || matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
    const viewOnly = preferences.pan || preferences.blocked || streamPaused || frameGate?.blocked;
    // noVNC suppresses releases once viewOnly is set. Release on the current
    // writer first, except during a stream outage (handled on resume).
    if (viewing && !rfb.viewOnly && viewOnly && !streamPaused) releaseRemoteInput(lastMouse.buttons);
    rfb.viewOnly = viewOnly;
  }
  if (!preferences.pan && !preferences.blocked) stopDrag();
  panLayer.hidden = !preferences.pan && !preferences.blocked;
  desktopInput.update(preferences.desktopIme !== false);
  touchControls.update();
  layoutFrame = requestAnimationFrame(() => {
    if (!viewing || !canvas?.width || !canvas?.height) return;
    if (restoringView && viewAnchor?.zoom === preferences.zoom && (manual || widthFit)) {
      const scale = widthFit ? viewport.clientWidth / canvas.width : preferences.zoom;
      viewport.scrollLeft = widthFit ? 0 : viewAnchor.x * scale;
      viewport.scrollTop = viewAnchor.y * scale;
    } else if (manual) {
      viewport.scrollLeft = Math.max(0, Math.min(1, center.x)) * canvas.width * preferences.zoom - viewport.clientWidth / 2;
      viewport.scrollTop = Math.max(0, Math.min(1, center.y)) * canvas.height * preferences.zoom - viewport.clientHeight / 2;
    } else if (widthFit) {
      viewport.scrollLeft = 0;
      viewport.scrollTop = scrollTop;
    } else {
      viewport.scrollLeft = 0;
      viewport.scrollTop = 0;
    }
    restoringView = false;
    rememberView();
    reportView();
  });
}
const screenObserver = new MutationObserver(applyView);
screenObserver.observe(screen, { childList: true, subtree: true, attributes: true, attributeFilter: ['width', 'height'] });
const viewportObserver = new ResizeObserver(applyView);
viewportObserver.observe(viewport);
window.addEventListener('message', event => {
  const value = event.data;
  if (event.origin !== location.origin || event.source !== parent || value?.frame !== frame) return;
  if (value.type === 'codex-network-debug') { networkDebug = value.enabled === true; return; }
  if (value.type === 'codex-desktop-focus') {
    if (document.hidden || parent.document.activeElement !== window.frameElement) return;
    if (!desktopInput.focus() && viewing && !preferences.blocked && !preferences.pan && !preferences.busy) {
      rfb?.focus({ preventScroll: true });
      cancelAnimationFrame(desktopFocusFrame);
      desktopFocusFrame = requestAnimationFrame(() => {
        // Firefox can finish the previous layout after focusing its canvas.
        // Restore only this explicitly requested focus, while the frame still
        // owns focus; never pull it back from another panel or browser tab.
        if (viewing && !preferences.blocked && !preferences.pan && !preferences.busy && !desktopInput.composing && !desktopInput.busy && !document.hidden && document.hasFocus() && !document.activeElement?.matches('input,textarea,select,[contenteditable="true"]') && parent.document.activeElement === window.frameElement) rfb?.focus({ preventScroll: true });
      });
    }
    return;
  }
  if (value.type === 'codex-desktop-text-result') {
    if (!desktopText || value.id !== desktopText.id || !['success', 'rejected', 'unknown'].includes(value.outcome)) return;
    const request = desktopText; desktopText = undefined; clearTimeout(request.timer); request.resolve({ outcome: value.outcome, focus: value.focus }); return;
  }
  if (value.type === 'codex-direct-probe') { networkChanged(); return; }
  if (value.type === 'codex-direct-recheck' && Number.isSafeInteger(value.id) && value.id > 0) {
    const report = state => parent.postMessage({ type: 'codex-direct-recheck-state', frame, id: value.id, ...state }, location.origin);
    if (preferences.standby || preferences.blocked || !viewing) report({ state: 'unavailable' });
    else void (streamClient ? streamClient.recheck(report) : legacyRecheck.run(report).finally(() => scheduleProbe()));
    return;
  }
  if (value.type !== 'codex-desktop-options') return;
  networkDebug = value.networkDebug === true;
  if (value.rtc && typeof value.rtc.webrtc === 'boolean' && typeof value.rtc.rtcStunUrl === 'string' && value.rtc.rtcStunUrl.length <= 256) {
    try { rtcConfig = { webrtc: value.rtc.webrtc, rtcTrickle: value.rtc.rtcTrickle === 1 ? 1 : 0, rtcAnswerTrickle: value.rtc.rtcAnswerTrickle === 1 ? 1 : 0, rtcStunUrl: value.rtc.rtcStunUrl, rtcIceServers: rtcIceServers(value.rtc), rtcIceExpiresAt: value.rtc.rtcIceExpiresAt, hints: rtcHints(value.rtc.hints) }; } catch {}
  }
  if (!(['fit', 'width'].includes(value.zoom) || (Number.isFinite(value.zoom) && value.zoom >= 0.1 && value.zoom <= 2)) || typeof value.pan !== 'boolean' || typeof value.blocked !== 'boolean') return;
  if (value.revision !== undefined && (!Number.isSafeInteger(value.revision) || value.revision < 0)) return;
  const reachabilityChanged = setNodeReachable(value.reachableDespiteOffline);
  const wasStandby = preferences.standby; preferences.standby = value.standby === true;
  if (preferences.standby && !wasStandby && rfb) {
    pressedKeys.clear(); pressedPointers.clear();
  }
  preferences.zoom = value.zoom;
  preferences.pan = value.pan;
  if (['touch', 'trackpad'].includes(value.pointerMode)) preferences.pointerMode = value.pointerMode;
  preferences.pointerAccel = value.pointerAccel === true;
  if (['viewport', 'remote'].includes(value.scrollTarget)) preferences.scrollTarget = value.scrollTarget;
  // Let an already held key/pointer release on the old stream. A handoff is
  // refused below if native input raced with the parent's idle confirmation.
  preferences.blocked = preferences.standby || (value.handoff === true && (pressedKeys.size || pressedPointers.size || pointerControls.busy || desktopInput.composing || desktopInput.busy) ? false : value.blocked);
  preferences.busy = value.busy === true;
  preferences.desktopIme = value.desktopIme !== false;
  preferences.revision = value.revision ?? 0;
  if (streamEnabled && typeof value.csrf === 'string' && value.csrf.length <= 256 && value.csrf && !streamCsrf) { streamCsrf = value.csrf; void connect(); }
  frameGate?.setStandby(preferences.standby, { busy: preferences.busy });
  if (wasStandby !== preferences.standby) { lastReport = ''; reportControl(); reportNetwork(); }
  applyView();
  if (reachabilityChanged) networkChanged();
});

// Intercept scrolling gestures before the pinned noVNC 1.7 gesture handler turns
// them into remote drags. Taps and native mouse/keyboard input remain with noVNC.
for (const name of ['gesturestart', 'gesturemove', 'gestureend']) screen.addEventListener(name, event => {
  if (!['drag', 'twodrag'].includes(event.detail?.type)) return;
  if (!scrollGesture && (preferences.scrollTarget !== 'viewport' || preferences.pan || preferences.blocked)) return;
  event.stopImmediatePropagation();
  const y = event.detail.type === 'twodrag' ? event.detail.magnitudeY : event.detail.clientY;
  if (name === 'gesturestart') scrollGesture = { y, instance: rfb };
  if (name === 'gesturemove' && scrollGesture) {
    if (scrollGesture.instance === rfb && preferences.scrollTarget === 'viewport' && !preferences.pan && !preferences.blocked) viewport.scrollTop += scrollGesture.y - y;
    scrollGesture.y = y;
  }
  if (name === 'gestureend') scrollGesture = null;
}, true);
function scrollViewport(event) {
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
  viewport.scrollLeft += event.deltaX * unit;
  viewport.scrollTop += event.deltaY * unit;
}
viewport.addEventListener('wheel', event => {
  if (preferences.scrollTarget !== 'viewport' || preferences.pan || preferences.blocked) return;
  event.stopImmediatePropagation();
  // Keep browser zoom available without sending a wheel event to noVNC.
  if (!event.ctrlKey) scrollViewport(event);
}, { capture: true, passive: false });

// A separate input layer blocks taps, wheel events and keys before noVNC can send them.
function stopDrag(event) {
  if (event && drag && event.pointerId !== drag.id) return;
  const id = drag?.id;
  drag = null;
  panLayer.classList.remove('dragging');
  if (id !== undefined && panLayer.hasPointerCapture(id)) panLayer.releasePointerCapture(id);
}
panLayer.addEventListener('pointerdown', event => {
  event.preventDefault();
  if (drag || (event.pointerType === 'mouse' && event.button !== 0)) return;
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  panLayer.setPointerCapture(event.pointerId);
  panLayer.focus({ preventScroll: true });
  panLayer.classList.add('dragging');
});
panLayer.addEventListener('pointermove', event => {
  if (!drag || drag.id !== event.pointerId) return;
  event.preventDefault();
  viewport.scrollLeft += drag.x - event.clientX;
  viewport.scrollTop += drag.y - event.clientY;
  drag.x = event.clientX;
  drag.y = event.clientY;
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) panLayer.addEventListener(name, stopDrag);
for (const name of ['click', 'contextmenu']) panLayer.addEventListener(name, event => event.preventDefault());
panLayer.addEventListener('wheel', event => {
  if (!event.ctrlKey) scrollViewport(event);
}, { passive: false });
panLayer.addEventListener('keydown', event => {
  const steps = { ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60], PageUp: [0, -viewport.clientHeight], PageDown: [0, viewport.clientHeight] };
  if (!steps[event.key]) return;
  event.preventDefault();
  viewport.scrollLeft += steps[event.key][0];
  viewport.scrollTop += steps[event.key][1];
});
function needsProbe() {
  return !legacyRecheck.running && !streamClient && !stopping && viewing && !switching && canTryDirect() && (!transport || !transport.control.ready);
}
function stopHealth() {
  healthGeneration++;
  healthNetworkCheck = false;
  clearTimeout(healthTimer); healthTimer = undefined;
  transport?.health.cancel();
}
function monitorDirect(delay = 3000) {
  stopHealth();
  if (streamClient) return;
  if (stopping || !viewing || !transport || document.hidden || !nodeOnline()) return;
  const current = transport, generation = healthGeneration;
  const tick = async () => {
    healthTimer = undefined;
    if (generation !== healthGeneration || current !== transport || !viewing || stopping || document.hidden || !nodeOnline()) return;
    try {
      await current.health.ping();
      if (generation === healthGeneration && current === transport) {
        healthNetworkCheck = false;
        void refreshNetwork(); healthTimer = setTimeout(tick, 3000);
      }
    } catch {
      if (generation !== healthGeneration || current !== transport || stopping || document.hidden || !nodeOnline()) return;
      // Cancel uncertain input in the parent before replacing the stream. Never replay it.
      rememberView(); stopHealth();
      directFailure('heartbeat'); networkDetails = null;
      directFailed = true; viewing = false; connecting = false;
      probeController?.abort(); clearTimeout(probeTimer); probeTimer = null;
      if (switching) finishSwitch();
      pressedKeys.clear(); pressedPointers.clear();
      announce('disconnected');
      clearTimeout(retry);
      void connect();
    }
  };
  healthTimer = setTimeout(tick, delay);
}
function idleForSwitch(streamHandoff = false) {
  // A seamless path handoff retains the same RFB parser and output offset. Its
  // initial or resumed frame may arrive on the faster path; input and resizing
  // still wait for the framebuffer gate. Legacy renderer replacement stays gated.
  const frameSettled = !frameGate?.blocked || streamHandoff && viewing && !preferences.standby;
  return frameSettled && !preferences.blocked && !preferences.busy && !pressedKeys.size && !pressedPointers.size && !pointerControls.busy && !desktopInput.composing && !desktopInput.busy && !desktopInput.touch && performance.now() - lastInteraction >= 800;
}
function scheduleProbe(delay = probeDelay) {
  if (probeTimer || probeController || !needsProbe() || document.hidden || !nodeOnline()) return;
  probeTimer = setTimeout(() => { probeTimer = null; void probeDirect(); }, fastConnect ? Math.max(delay, routes.remaining()) : delay);
}
function finishSwitch() {
  switching = false; switchingFrom = undefined;
  parent.postMessage({ type: 'codex-direct-finished', frame }, location.origin);
}
function recoverSwitch(previous, version) {
  if (rfb !== previous || connectionEpoch !== version || stopping) return;
  finishSwitch();
  if (!viewing) {
    // The old disconnect was suppressed while activate was pending. A lost
    // confirmation must enter normal recovery instead of leaving a dead view.
    announce('disconnected'); clearTimeout(retry); retry = setTimeout(connect, 0);
  } else { frameHold.clear(); monitorDirect(250); }
}
function prepareSwitch(signal) {
  return new Promise(resolve => {
    const id = ++switchSequence;
    const finish = allowed => {
      clearTimeout(timer); signal.removeEventListener('abort', abort);
      if (switchApproval?.id === id) switchApproval = undefined;
      resolve(allowed);
    };
    const abort = () => finish(false);
    const timer = setTimeout(abort, 2000);
    switchApproval = { id, finish };
    signal.addEventListener('abort', abort, { once: true });
    parent.postMessage({ type: 'codex-direct-prepare', frame, id }, location.origin);
  });
}
window.addEventListener('message', event => {
  const value = event.data;
  if (switchApproval && event.origin === location.origin && event.source === parent && value?.type === 'codex-direct-approved' && value.frame === frame && value.id === switchApproval.id) switchApproval.finish(value.allowed === true);
});
function waitStable(signal) {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(new Error('探测已取消')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, fastConnect ? STABLE_ROUTE : 500);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}
async function probeDirect() {
  if (!needsProbe() || document.hidden || !nodeOnline()) return;
  if (!idleForSwitch()) { scheduleProbe(5000); return; }
  const controller = probeController = new AbortController(), epoch = connectionEpoch, previous = rfb;
  let candidate, prepared = false, requested = false, promoted = false;
  try {
    candidate = await desktopTransport(viewer, () => { if (transport === candidate) reportControl(); }, { probe: true, trace, signal: controller.signal, bootstrap: () => rtcConfig && ({ ...rtcConfig, csrf: streamCsrf }),
      failed: reason => { if (epoch === connectionEpoch && !controller.signal.aborted) directFailure(reason); } });
    if (!candidate) throw new Error('直连未就绪');
    await candidate.start();
    await candidate.control.request('ping', {});
    await waitStable(controller.signal);
    await candidate.control.request('ping', {});
    if (!needsProbe() || epoch !== connectionEpoch || !idleForSwitch() || controller.signal.aborted) return;
    requested = true;
    prepared = await prepareSwitch(controller.signal);
    if (!prepared || epoch !== connectionEpoch || stopping || controller.signal.aborted) return;
    if (pressedKeys.size || pressedPointers.size || pointerControls.busy || performance.now() - lastInteraction < 800) return;
    switching = true; switchingFrom = rfb; stopHealth();
    frameHold.capture(canvas);
    await candidate.control.request('activate', {});
    if (epoch !== connectionEpoch || stopping || controller.signal.aborted) return;
    attachViewer(candidate);
    promoted = true; probeDelay = 15000; routes.changed();
  } catch {
    probeDelay = Math.min(60000, probeDelay * 2);
  } finally {
    if (!promoted) candidate?.close();
    probeController = null;
    if (requested && !promoted) recoverSwitch(previous, epoch);
    scheduleProbe();
  }
}
function attachViewer(direct, channel) {
  desktopInput.cancel();
  frameReadiness?.(); frameReadiness = undefined;
  frameGate?.close(); frameGate = undefined;
  pointerControls.update(canvas, false, preferences);
  rememberView(); stopHealth();
  restoringView = !!viewAnchor;
  viewing = false; connecting = true;
  scrollGesture = null;
  const previous = rfb, previousTransport = transport;
  transport = direct;
  networkDetails = null;
  transportName = direct ? 'direct' : 'relay';
  const url = nodeURL(new URL('/desktop/websockify', location.origin));
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('viewer', viewer);
  const instance = rfb = new RFB(screen, channel || (direct ? direct.video() : url.href), { shared: false });
  resizeReady = false;
  frameGate = createFramebufferGate(instance, RFB.messages, {
    changed: () => {
      if (rfb !== instance || stopping) return;
      lastReport = ''; applyView();
      if (viewing) { status.hidden = !frameGate?.blocked || preferences.standby; status.textContent = '正在恢复画面…'; }
    },
    failed: () => { if (rfb === instance && !stopping) instance.disconnect(); },
  });
  frameGate.setStandby(preferences.standby, { busy: preferences.busy });
  const firstFrameAt = performance.now();
  frameReadiness = afterFirstFrame(instance, () => {
    if (rfb !== instance || stopping) return;
    parent.postMessage({ type: 'codex-view-first-frame', frame }, location.origin);
    resizeReady = true; trace('first-frame', { path: streamClient?.socket.direct || direct ? 'direct' : 'relay', durationMs: Math.round(performance.now() - firstFrameAt) }); reportView();
  });
  // Held input belongs to this RFB instance, including legacy viewers.
  remoteKeys.clear(); lastMouse.buttons = 0; releaseMouse = false;
  const sendKey = instance.sendKey.bind(instance);
  instance.sendKey = (keysym, code, down) => {
    if (rfb === instance && viewing && !instance.viewOnly && down !== undefined) {
      if (down && remoteKeys.size < 64) remoteKeys.set(code, keysym); else if (!down) remoteKeys.delete(code);
    }
    sendKey(keysym, code, down);
  };
  if (previousTransport !== direct) previousTransport?.close();
  previous?.disconnect();
  instance.scaleViewport = true;
  instance.resizeSession = false;
  instance.viewOnly = preferences.pan || preferences.blocked || frameGate.blocked;
  instance.qualityLevel = 6;
  instance.compressionLevel = 2;
  instance.addEventListener('connect', () => {
    if (rfb !== instance || stopping) return;
    connecting = false; viewing = true; status.hidden = !frameGate.blocked || preferences.standby; status.textContent = '正在加载桌面画面…'; lastReport = ''; applyView(); announce('connected'); reportControl();
    if (direct) directIssue = '';
    reportNetwork(); void refreshNetwork();
    clearTimeout(idleTimer); idleTimer = setTimeout(reportView, 850);
    if (switching) finishSwitch();
    frameHold.painted(screen.querySelector('canvas'));
    scheduleProbe(fastConnect && !direct ? 0 : probeDelay);
    monitorDirect();
  });
  instance.addEventListener('disconnect', () => {
    if (rfb !== instance || stopping) return;
    frameReadiness?.(); frameReadiness = undefined;
    frameGate?.close(); frameGate = undefined;
    stopHealth(); viewing = false; connecting = false;
    desktopInput.update();
    pointerControls.update(canvas, false, preferences);
    if (switching && switchingFrom === instance) return;
    if (switching) finishSwitch();
    if (direct) { directFailed = true; routes.changed(); }
    if (direct && !directIssue) directIssue = 'connection';
    networkDetails = null; reportNetwork();
    if (channel && streamClient?.socket === channel) { streamClient.close(); streamClient = undefined; streamPaused = false; }
    direct?.close();
    probeController?.abort(); clearTimeout(probeTimer); probeTimer = null;
    status.hidden = false;
    status.textContent = '连接已断开，正在等待恢复。桌面任务继续运行。';
    announce('disconnected');
    clearTimeout(retry); retry = setTimeout(connect, direct ? 0 : 2500);
  });
  direct?.viewerReady();
  return instance;
}
async function connect() {
  if (stopping || connecting || document.hidden || !nodeOnline() || !/^[a-f0-9-]{16,64}$/.test(viewer || '')) return;
  if (streamEnabled && !streamCsrf) return;
  clearTimeout(retry); retry = undefined;
  rememberView(); stopHealth(); connecting = true;
  const epoch = ++connectionEpoch;
  transportName = ''; viewing = false;
  announce('connecting');
  status.hidden = false; status.textContent = '正在连接独立桌面…';
  if (streamEnabled) {
    streamClient?.close();
    streamClient = createStreamClient({ viewer, trace, standby: new URLSearchParams(location.search).get('standby') === '1', csrf: streamCsrf, bootstrap: () => rtcConfig && ({ ...rtcConfig, csrf: streamCsrf }), idle: () => idleForSwitch(true),
      waitReason: () => preferences.standby ? 'standby' : desktopInput.touch ? 'keyboard-open' : frameGate?.blocked ? 'frame-loading' : desktopInput.composing ? 'composition' : pressedKeys.size || pressedPointers.size ? 'keys-held' : preferences.blocked || preferences.busy ? 'ui-busy' : 'input-active',
      settled: () => !pressedKeys.size && !pressedPointers.size && !pointerControls.busy && performance.now() - lastInteraction >= 800,
      prepare: prepareSwitch,
      paused: value => {
        streamPaused = value;
        if (value) { releaseMouse ||= !!lastMouse.buttons; if (rfb) rfb.viewOnly = true; }
        pointerControls.update(canvas, viewing && !value, preferences);
        // A failed path may swallow key-up. Release only held state after the
        // new writer is acknowledged; never replay a key press or clipboard.
        if (!value && rfb && streamClient?.socket.readyState === 1) {
          rfb.viewOnly = false;
          releaseRemoteInput(releaseMouse);
          releaseMouse = false;
        }
        if (rfb) rfb.viewOnly = value || preferences.pan || preferences.blocked || frameGate?.blocked;
        desktopInput.update();
        parent.postMessage({ type: 'codex-stream-state', frame, paused: value }, location.origin);
        panelBridge.report();
      },
      changed: () => {
        transport = streamClient?.transport; transportName = streamClient?.socket.direct ? 'direct' : 'relay'; networkDetails = null;
        if (streamClient?.socket.direct) directIssue = '';
        if (viewing) { announce('connected'); reportControl(); reportNetwork(); void refreshNetwork(); }
      }, measured: () => { reportNetwork(); void refreshNetwork(); }, issue: directFailure });
    attachViewer(null, streamClient.socket); streamClient.start(); return;
  }
  frameHold.capture(canvas);
  const direct = fastConnect || directFailed ? null : await desktopTransport(viewer, reportControl, { trace, failed: directFailure, bootstrap: () => rtcConfig && ({ ...rtcConfig, csrf: streamCsrf }) });
  if (stopping || connectionEpoch !== epoch) { direct?.close(); return; }
  const instance = attachViewer(direct);
  // RFB handlers are attached before negotiation can deliver video bytes.
  if (direct) void direct.start().catch(() => instance.disconnect());
}
for (const name of ['keydown', 'keyup', 'pointerdown', 'pointerup', 'pointercancel']) window.addEventListener(name, event => {
  lastInteraction = performance.now();
  if (name === 'keydown' && pressedKeys.size < 64) pressedKeys.add(event.code || event.key);
  if (name === 'keyup') pressedKeys.delete(event.code || event.key);
  if (name === 'pointerdown' && pressedPointers.size < 8) pressedPointers.add(event.pointerId);
  if (name === 'pointerup' || name === 'pointercancel') pressedPointers.delete(event.pointerId);
  reportView(); clearTimeout(idleTimer); idleTimer = setTimeout(reportView, 850);
}, true);
for (const name of ['mousedown', 'mouseup', 'mousemove']) window.addEventListener(name, event => {
  if (event.target === canvas) lastMouse = { x: event.clientX, y: event.clientY, buttons: event.buttons };
}, true);
window.addEventListener('blur', () => { pressedKeys.clear(); pressedPointers.clear(); lastInteraction = performance.now(); reportView(); clearTimeout(idleTimer); idleTimer = setTimeout(reportView, 850); });
function networkChanged() {
  if (streamClient) { streamClient.wake(); return; }
  if (document.hidden || !nodeOnline()) { legacyRecheck.cancel(); stopHealth(); if (!switching) probeController?.abort(); clearTimeout(probeTimer); probeTimer = null; return; }
  // Activation may already have retired the old viewer. Its pending reply
  // owns adoption or recovery, including a wake between disconnect and reply.
  if (switching) return;
  // NetworkInformation also emits RTT/downlink estimate changes. Once a fresh
  // network check is running, further events must not keep canceling its deadline.
  if (viewing && transport && !healthNetworkCheck) { monitorDirect(250); healthNetworkCheck = true; }
  if (!viewing && !connecting) { clearTimeout(retry); retry = setTimeout(connect, 0); }
  probeDelay = 15000; clearTimeout(probeTimer); probeTimer = null; scheduleProbe(1000);
}
window.addEventListener('online', networkChanged);
window.addEventListener('offline', networkChanged);
document.addEventListener('visibilitychange', networkChanged);
navigator.connection?.addEventListener('change', networkChanged);
window.addEventListener('pagehide', () => {
  stopping = true;
  legacyRecheck.cancel({ force: true });
  cancelAnimationFrame(desktopFocusFrame);
  desktopInput.cancel();
  if (desktopText) { clearTimeout(desktopText.timer); desktopText.resolve({ outcome: 'unknown' }); desktopText = undefined; }
  frameReadiness?.(); frameReadiness = undefined;
  frameGate?.close(); frameGate = undefined;
  frameHold.clear();
  streamClient?.close();
  pointerControls.update(canvas, false, preferences);
  stopHealth();
  scrollGesture = null;
  clearTimeout(idleTimer);
  connectionEpoch++;
  probeController?.abort(); clearTimeout(probeTimer); switchApproval?.finish(false);
  transport?.close();
  stopDrag();
  clearTimeout(retry);
  cancelAnimationFrame(layoutFrame);
  cancelAnimationFrame(reportFrame);
  screenObserver.disconnect();
  canvasObserver.disconnect();
  viewportObserver.disconnect();
  rfb?.disconnect();
});
announce('ready');
connect();
