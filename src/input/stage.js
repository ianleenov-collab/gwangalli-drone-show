// Canvas gestures and their lifecycle. Injectable surfaces support event regression checks.
import { copy } from '../config/copy.js';
export function createStageInput({
  canvas, stage, button, hint, rig, onChange = () => {}, onTap = null, now = () => performance.now(),
  coarse = window.matchMedia('(pointer: coarse)').matches,
  keyboard = window, section = stage, observe = typeof IntersectionObserver !== 'undefined'
    ? cb => new IntersectionObserver(cb, { threshold: 0 }) : null,
}) {
  const pointers = new Map(), listeners = [];
  let lookMode = false;
  // Tap candidates, one per pointer, kept apart from the drag state. They only observe; nothing is captured.
  const TAP_MOVE = 4, TAP_MS = 350, candidates = new Map();
  let started = false, originX = 0, originY = 0;
  const on = (target, name, cb, options) => {
    target.addEventListener(name, cb, options); listeners.push(() => target.removeEventListener(name, cb, options));
  };
  function setMode(value) {
    lookMode = value; candidates.clear();   // a mode change cancels pending taps
    canvas.style.touchAction = stage.style.touchAction = value ? 'none' : 'pan-y';
    stage.classList.toggle('look-mode', value);
    button.textContent = value ? '끝' : '둘러보기';
    button.setAttribute('aria-pressed', String(value)); onChange();
  }
  function release() {
    candidates.clear();
    const ids = [...pointers.keys()]; pointers.clear(); started = false;
    for (const id of ids) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    stage.classList.remove('dragging'); setMode(false);
  }
  const distance = () => {
    const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y);
  };
  setMode(false); hint.textContent = coarse ? copy.look.hintTouch : copy.look.hint; hint.hidden = false;
  on(button, 'click', () => lookMode ? release() : setMode(true));
  const startsOnCanvas = e => e.target === canvas && !e.target.closest('button, input, a, [data-panel], [role="group"]') &&
    (e.pointerType !== 'mouse' || e.button === 0) && e.isPrimary !== false;
  on(canvas, 'pointerdown', e => {
    if (onTap) {
      for (const [id, c] of candidates) if (now() - c.t > 2000) candidates.delete(id);   // lost release: never block later taps
      if (candidates.size) for (const c of candidates.values()) c.everMultiTouch = true;   // a second finger ends every tap
      else if (startsOnCanvas(e)) candidates.set(e.pointerId, { x: e.clientX, y: e.clientY, t: now(), everMoved: false, everMultiTouch: false });
    }
    if ((coarse && !lookMode) || (e.pointerType === 'mouse' && e.button !== 0) ||
        e.target !== canvas || e.target.closest('button, input, a, [data-panel], [role="group"]') || pointers.size >= 2) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    started = false; originX = e.clientX; originY = e.clientY;
    canvas.setPointerCapture(e.pointerId); stage.classList.add('dragging');
  });
  on(canvas, 'pointermove', e => {
    const c = candidates.get(e.pointerId);
    if (c && Math.max(Math.abs(e.clientX - c.x), Math.abs(e.clientY - c.y)) > TAP_MOVE) c.everMoved = true;   // never undone
    const p = pointers.get(e.pointerId); if (!p) return;
    const previousDistance = pointers.size === 2 ? distance() : 0;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (pointers.size === 2) {
      const nextDistance = distance();
      if (previousDistance > 0 && nextDistance > 0) rig.zoom(Math.log(previousDistance / nextDistance));
    } else if (dx || dy) {
      if (!started) {
        const totalX = e.clientX - originX, totalY = e.clientY - originY;
        if (Math.max(Math.abs(totalX), Math.abs(totalY)) <= 4) return;
        started = true;
        // Consume the dead zone once per gesture, then both axes rotate together.
        const shrink = v => v - Math.sign(v) * Math.min(4, Math.abs(v));
        rig.rotate(shrink(totalX), shrink(totalY));
      } else rig.rotate(dx, dy);
    }
    onChange();
  });
  // Fires on pointerup only (never click), so a double click is two taps plus the dblclick recommend.
  function finishTap(e) {
    const c = candidates.get(e.pointerId);
    if (!c) return;
    candidates.delete(e.pointerId);
    const moved = c.everMoved || Math.max(Math.abs(e.clientX - c.x), Math.abs(e.clientY - c.y)) > TAP_MOVE;
    if (moved || c.everMultiTouch || candidates.size || e.isPrimary === false || now() - c.t > TAP_MS) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const r = canvas.getBoundingClientRect();     // released inside the canvas; the event target is not trusted
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
    onTap({ clientX: e.clientX, clientY: e.clientY });
  }
  on(canvas, 'pointerup', finishTap);
  for (const name of ['pointercancel', 'lostpointercapture']) on(canvas, name, e => candidates.delete(e.pointerId));
  function end(e) {
    if (!pointers.delete(e.pointerId)) return;
    started = false;
    const remaining = pointers.values().next().value;
    if (remaining) { originX = remaining.x; originY = remaining.y; }
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    if (!pointers.size) stage.classList.remove('dragging');
  }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) on(canvas, name, end);
  on(canvas, 'wheel', e => {
    if (coarse || e.ctrlKey || e.metaKey || e.target !== canvas) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1;
    if (rig.zoom(e.deltaY * unit * .001)) { e.preventDefault(); onChange(); }
  }, { passive: false });
  on(canvas, 'dblclick', e => {
    if (e.target !== canvas) return;
    rig.recommend(); onChange();
  });
  on(keyboard, 'keydown', e => { if (e.key === 'Escape') release(); });
  on(canvas, 'webglcontextlost', release);
  const observer = observe?.(entries => { if (entries.some(entry => !entry.isIntersecting)) release(); });
  observer?.observe(section);
  return {
    release, get lookMode() { return lookMode; }, get pointerCount() { return pointers.size; },
    dispose() { release(); observer?.disconnect(); for (const off of listeners) off(); },
  };
}
