import { nodeOnline } from '/rtc-recheck.js';
import { releaseCapture } from '/novnc-bundle.js';

// Speed in CSS pixels/ms keeps the response similar across touch sampling
// rates. Leave fine motion and held-button selection at the original scale.
function trackpadGain(distance, elapsed, width) {
  if (distance <= 2 || elapsed < 0 || elapsed > 100) return 1;
  const speed = distance / Math.max(8, elapsed);
  const fast = Math.min(1, Math.max(0, (speed - 0.25) / 0.95));
  return 1 + Math.min(0.6, width / 2000) * fast * fast;
}

// Relative touch input is translated into ordinary canvas mouse events. noVNC
// retains its normal RFB encoder and transport; no second input queue is used.
export function createDesktopPointer({ viewport, screen, cursor, controls, changed, chooseScroll }) {
  const $ = id => document.getElementById(id);
  const left = $('pointer-left');
  let hold, handledTouch = false;
  let canvas, ready = false, options = { pointerMode: 'touch', scrollTarget: 'viewport', pan: false, blocked: true };
  let position, geometry = '', gesture = null, dragging = false, shown = false;
  const available = () => ready && canvas?.isConnected && !options.pan && !options.blocked && !document.hidden && nodeOnline();
  // A geometry snapshot is valid for one synchronous gesture step only.
  function measure() {
    const rect = canvas?.getBoundingClientRect();
    return { rect, factor: canvas?.width ? rect.width / canvas.width : 0 };
  }
  const clamp = (value, maximum) => Math.max(0, Math.min(maximum - 1, value));
  function locate(reveal = false, { rect, factor } = measure(), bounds) {
    if (!factor) return false;
    if (!position || reveal) {
      bounds ||= viewport.getBoundingClientRect();
      const middleX = clamp((bounds.left + bounds.width / 2 - rect.left) / factor, canvas.width);
      const middleY = clamp((bounds.top + bounds.height / 2 - rect.top) / factor, canvas.height);
      if (!position) position = { x: middleX, y: middleY };
      else {
        const x = rect.left + position.x * factor, y = rect.top + position.y * factor;
        if (x < bounds.left || x >= bounds.right) position.x = middleX;
        if (y < bounds.top || y >= bounds.bottom) position.y = middleY;
      }
    }
    return true;
  }
  function renderCursor(layout, bounds) {
    cursor.hidden = !available() || options.pointerMode !== 'trackpad' || !shown || !position;
    if (cursor.hidden) return;
    layout ||= measure();
    if (!dragging) locate(true, layout, bounds);
    const { rect, factor } = layout;
    cursor.style.transform = `translate(${rect.left + position.x * factor}px, ${rect.top + position.y * factor}px) translate(-50%, -50%)`;
  }
  function render() {
    controls.hidden = !available();
    const trackpad = options.pointerMode === 'trackpad';
    for (const id of ['pointer-left', 'pointer-right', 'pointer-drag']) $(id).hidden = !trackpad;
    $('pointer-drag').setAttribute('aria-pressed', String(dragging));
    $('pointer-drag').textContent = dragging ? '结束拖动' : '拖动';
    $('pointer-scroll').textContent = options.scrollTarget === 'remote' ? '滚动程序' : '滚动画面';
    $('pointer-scroll').setAttribute('aria-label', options.scrollTarget === 'remote' ? '滚动目标：远程程序，点击切换到整张桌面画面' : '滚动目标：整张桌面画面，点击切换到远程程序');
    renderCursor();
  }
  function mouse(type, buttons = 0, button = 0, layout = measure()) {
    if (!canvas?.isConnected || !locate(false, layout)) return;
    const { rect, factor } = layout;
    canvas.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, buttons, button,
      clientX: rect.left + position.x * factor, clientY: rect.top + position.y * factor }));
    // Our touch sequence owns capture. noVNC's mouse proxy must not obscure
    // touch controls while a synthetic drag is held.
    if (type === 'mousedown' || type === 'mouseup') releaseCapture();
  }
  function reset(keepCursor = false) {
    const wasBusy = dragging || !!gesture;
    const captured = hold;
    hold = undefined;
    if (dragging) mouse('mouseup');
    dragging = false; gesture = null; shown = keepCursor === true;
    if (captured) {
      left.removeAttribute('data-held');
      if (left.hasPointerCapture(captured.id)) left.releasePointerCapture(captured.id);
    }
    render();
    // A connection handoff briefly blocks input. Merely hiding an idle cursor
    // must not turn that handoff into a new user interaction and veto itself.
    if (wasBusy) changed();
  }
  function click(button = 0) {
    if (!available()) return;
    if (dragging) { reset(); return; }
    if (!locate(true)) return;
    shown = true;
    mouse('mousedown', button === 2 ? 2 : 1, button);
    mouse('mouseup', 0, button);
    renderCursor();
  }
  function wheel(dx, dy) {
    if (options.scrollTarget === 'viewport') {
      viewport.scrollLeft += dx; viewport.scrollTop += dy;
    } else if (available()) {
      const layout = measure();
      if (!locate(false, layout)) return;
      const { rect, factor } = layout;
      canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: dx, deltaY: dy,
        clientX: rect.left + position.x * factor, clientY: rect.top + position.y * factor }));
    }
  }
  function move(dx, dy, elapsed) {
    const layout = measure(), { rect, factor } = layout;
    if (!factor) return;
    const gain = options.pointerAccel && !dragging ? trackpadGain(Math.hypot(dx, dy), elapsed, rect.width) : 1;
    position.x = clamp(position.x + dx * gain / factor, canvas.width);
    position.y = clamp(position.y + dy * gain / factor, canvas.height);
    const bounds = viewport.getBoundingClientRect();
    const x = rect.left + position.x * factor, y = rect.top + position.y * factor;
    const scrollX = x - Math.max(bounds.left + 24, Math.min(bounds.right - 24, x));
    const scrollY = y - Math.max(bounds.top + 24, Math.min(bounds.bottom - 68, y));
    if (scrollX) viewport.scrollLeft += scrollX;
    if (scrollY) viewport.scrollTop += scrollY;
    // The browser can clamp scrolling. Use the actual new canvas origin.
    const current = scrollX || scrollY ? measure() : layout;
    mouse('mousemove', dragging ? 1 : 0, 0, current);
    renderCursor(current, bounds);
  }
  const center = touches => ({ x: [...touches].reduce((sum, touch) => sum + touch.clientX, 0) / touches.length,
    y: [...touches].reduce((sum, touch) => sum + touch.clientY, 0) / touches.length });
  for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) viewport.addEventListener(type, event => {
    if (options.pointerMode !== 'trackpad' && !gesture) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (hold || !available() || type === 'touchcancel' || event.touches.length > 2) { reset(); return; }
    const count = event.touches.length;
    if (type === 'touchstart') {
      if (!locate()) return;
      const point = center(event.touches);
      if (!gesture) gesture = { start: performance.now(), lastAt: event.timeStamp, max: count, count, last: point, distance: 0, cancelled: false };
      else { gesture.max = Math.max(gesture.max, count); gesture.count = count; gesture.last = point; }
      canvas.focus({ preventScroll: true }); shown = true; renderCursor(); changed();
    } else if (type === 'touchmove' && gesture && count && !gesture.cancelled) {
      const point = center(event.touches), dx = point.x - gesture.last.x, dy = point.y - gesture.last.y;
      const elapsed = event.timeStamp - gesture.lastAt;
      gesture.distance += Math.hypot(dx, dy); gesture.last = point; gesture.lastAt = event.timeStamp;
      if (gesture.max === 2 && count === 2) {
        if (dragging) reset(); else wheel(-dx, -dy);
      } else if (gesture.max === 1) move(dx, dy, elapsed);
    } else if (type === 'touchend' && gesture) {
      if (count) { gesture.cancelled = true; return; }
      const finished = gesture; gesture = null;
      if (!dragging && finished.distance < 8 && performance.now() - finished.start < 500) click(finished.max === 2 ? 2 : 0);
      changed();
    }
  }, { capture: true, passive: false });
  // Capture touch on the button, not on the canvas. Mouse and keyboard
  // activation retain normal click behaviour. Ignore the compatibility click
  // after a touch, including one delivered after a cancellation or handoff.
  left.addEventListener('pointerdown', event => {
    handledTouch = event.pointerType === 'touch';
    if (!handledTouch) return;
    event.preventDefault();
    if (!event.isPrimary || hold || gesture || !available() || options.pointerMode !== 'trackpad') return;
    if (dragging) { reset(); return; }
    if (!locate(true)) return;
    try { left.setPointerCapture(event.pointerId); } catch { return; }
    hold = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    left.dataset.held = 'true';
    dragging = shown = true;
    mouse('mousedown', 1); render(); changed();
  });
  function slide(event) {
    if (!hold || event.pointerId !== hold.id) return;
    if (!available()) { reset(); return; }
    const dx = event.clientX - hold.x, dy = event.clientY - hold.y;
    if (!hold.moved && Math.hypot(dx, dy) < 3 || !dx && !dy) return;
    hold.moved = true; hold.x = event.clientX; hold.y = event.clientY;
    move(dx, dy);
  }
  left.addEventListener('pointermove', slide);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) left.addEventListener(type, event => {
    if (!hold || hold.id !== event.pointerId) return;
    if (type === 'pointerup') slide(event);
    if (hold) reset(type === 'pointerup');
  });
  left.addEventListener('contextmenu', event => { if (handledTouch) event.preventDefault(); });
  left.addEventListener('click', event => { if (!event.detail || !handledTouch) click(); });
  $('pointer-right').addEventListener('click', () => click(2));
  $('pointer-drag').addEventListener('click', () => {
    if (!available()) return;
    if (dragging) reset();
    else if (locate(true)) { dragging = true; shown = true; mouse('mousedown', 1); render(); changed(); }
  });
  $('pointer-scroll').addEventListener('click', () => {
    reset(); chooseScroll(options.scrollTarget === 'viewport' ? 'remote' : 'viewport');
  });
  viewport.addEventListener('scroll', () => renderCursor());
  screen.addEventListener('mousemove', event => { if (event.isTrusted && shown) { shown = false; renderCursor(); } }, true);
  window.addEventListener('blur', reset);
  window.addEventListener('pagehide', reset);
  document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); });
  window.addEventListener('offline', reset);
  return {
    reset,
    update(nextCanvas, nextReady, nextOptions) {
      const nextGeometry = `${nextCanvas?.width}:${nextCanvas?.height}`;
      if (canvas !== nextCanvas || geometry !== nextGeometry || ready !== nextReady || ['pointerMode', 'scrollTarget', 'pan', 'blocked'].some(key => options[key] !== nextOptions[key])) reset();
      if (canvas !== nextCanvas || geometry !== nextGeometry) position = undefined;
      geometry = nextGeometry;
      canvas = nextCanvas; ready = nextReady; options = { ...nextOptions };
      render();
    },
    get busy() { return !!gesture || dragging; },
  };
}
