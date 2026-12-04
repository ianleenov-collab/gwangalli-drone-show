// Checks for the gust interaction: pure physics module, input candidates, and render contract.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createGust, GUST } from '../src/interaction/gust.js';
import { resolveTap, createGustControl } from '../src/interaction/tap-target.js';
import { createStageInput } from '../src/input/stage.js';
import { createClock } from '../src/time/clock.js';
import { createProgramSelection } from '../src/time/selection.js';
import { programs, programById } from '../src/show/programs.js';
import { evaluateShow, allocFrame } from '../src/show/evaluate.js';
import { createRig, allocCameraPose } from '../src/camera/rig.js';
import { createCamera } from '../src/scene/camera.js';
import { createDrones } from '../src/scene/drones.js';
import { createGustRing, RING } from '../src/scene/gust-ring.js';
import { show } from '../src/config/show.js';

let passed = 0, failed = 0;
function check(name, test) {
  try { test(); passed++; console.log('PASS ' + name); }
  catch (error) { failed++; console.error('FAIL ' + name + ': ' + error.message); }
}

const N = 1000, DT = GUST.step;
function scene() {
  const pos = new Float32Array(N * 3), br = new Float32Array(N).fill(1);
  for (let i = 0; i < N; i++) {                       // 25 x 40 grid, x -120..120, y 4..80
    pos[i * 3] = -120 + (i % 25) * 10; pos[i * 3 + 1] = 4 + Math.floor(i / 25) * 1.95; pos[i * 3 + 2] = (i % 7) * 3;
  }
  br[3] = 0; br[4] = 0;                                // unlit
  pos[3 * 5 + 1] = 1; br[5] = 1;                       // on the ground (y < 3 m)
  return { pos, br };
}
const FWD = [0, 0, -1];
const centerOf = (pos, i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
const tapAt = (gust, s, origin, nowMs = 0, normal = FWD) =>
  gust.tap({ origin, normal, basePositions: s.pos, baseBrightness: s.br, nowMs });
const maxAbs = (a, b) => { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };
const norm3 = (a, i) => Math.hypot(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]);

// ---- PHASE A: physics ----
check('determinism: same taps at same step numbers give identical state', () => {
  const s = scene(), run = () => {
    const g = createGust({ count: N });
    for (let k = 0; k < 240; k++) {
      if (k === 0) tapAt(g, s, [0, 40, 0], 0);
      if (k === 60) tapAt(g, s, [40, 30, 0], 500);
      g.step(DT);
    }
    return g;
  };
  const a = run(), b = run();
  assert.equal(maxAbs(a.offsets, b.offsets), 0);
  assert.equal(maxAbs(a.velocities, b.velocities), 0);
});

check('determinism: 30/60/120 Hz frame batching agree within tolerance', () => {
  const s = scene(), results = [];
  for (const hz of [120, 60, 30]) {
    const g = createGust({ count: N }), frame = 1 / hz;
    for (let f = 0; f < hz * 1; f++) {
      const t = f * frame;
      if (f === 0) tapAt(g, s, [0, 40, 0], 0);
      if (Math.abs(t - 0.5) < 1e-9) tapAt(g, s, [30, 40, 0], 500);
      g.step(frame);
    }
    results.push(g);
  }
  for (const g of results.slice(1)) {
    assert.ok(maxAbs(results[0].offsets, g.offsets) < 1e-3, 'offset ' + maxAbs(results[0].offsets, g.offsets));
    assert.ok(maxAbs(results[0].velocities, g.velocities) < 1e-2);
  }
});

check('convergence: single impulse settles by 1.5 s and stays settled', () => {
  const s = scene(), g = createGust({ count: N });
  tapAt(g, s, [0, 40, 0]);
  let peak = 0;
  for (let k = 0; k < 120 * 1.5; k++) { g.step(DT); for (let i = 0; i < N; i++) peak = Math.max(peak, norm3(g.offsets, i)); }
  assert.ok(peak > 6.5 && peak < 9.5, 'peak displacement ' + peak);
  for (let k = 0; k < 120 * 2; k++) {
    for (let i = 0; i < N; i++) assert.ok(norm3(g.offsets, i) < .1 && norm3(g.velocities, i) < .2, `drone ${i} step ${k}`);
    g.step(DT);
  }
  for (let k = 0; k < 120 * 3; k++) g.step(DT);
  assert.equal(g.active(), g.pulseCount > 0);
});

check('rest: below thresholds everything snaps to exactly zero and active() ends', () => {
  const s = scene(), g = createGust({ count: N });
  tapAt(g, s, [0, 40, 0]);
  for (let k = 0; k < 120 * 6; k++) g.step(DT);
  assert.equal(g.pulseCount, 0);
  assert.equal(g.active(), false);
  assert.ok(g.offsets.every(v => v === 0) && g.velocities.every(v => v === 0));
});

check('bounds: centre, edge R, 20 rapid taps stay finite, limited, outside R untouched', () => {
  const s = scene();
  for (const origin of [[0, 40, 0], [GUST.radius, 40, 0], [-120, 4, 0]]) {
    const g = createGust({ count: N });
    for (let t = 0; t < 20; t++) { tapAt(g, s, origin, t * 20); g.step(DT); }
    for (let k = 0; k < 120; k++) {
      g.step(DT);
      for (let i = 0; i < N * 3; i++) assert.ok(Number.isFinite(g.offsets[i]) && Number.isFinite(g.velocities[i]));
      for (let i = 0; i < N; i++) assert.ok(norm3(g.offsets, i) <= GUST.maxOffset + 1e-4 && norm3(g.velocities, i) <= GUST.maxSpeed + 1e-4);
    }
  }
  const g = createGust({ count: N }), o = [0, 40, 0];
  const r = tapAt(g, s, o);
  assert.ok(r.pushed > 0);
  for (let i = 0; i < N; i++) {
    const j = i * 3, dx = s.pos[j] - o[0], dy = s.pos[j + 1] - o[1];       // plane normal is z
    if (Math.hypot(dx, dy) >= GUST.radius) assert.equal(norm3(g.velocities, i), 0, 'drone ' + i);
  }
});

check('impulse: excluded drones, direction, falloff, peak speed', () => {
  const s = scene(), g = createGust({ count: N }), o = centerOf(s.pos, 12 + 25 * 0);
  tapAt(g, s, [s.pos[3 * 400], s.pos[3 * 400 + 1], s.pos[3 * 400 + 2]]);
  assert.equal(norm3(g.velocities, 3), 0); assert.equal(norm3(g.velocities, 4), 0);   // unlit
  assert.equal(norm3(g.velocities, 5), 0);                                           // ground
  let peak = 0;
  for (let i = 0; i < N; i++) peak = Math.max(peak, norm3(g.velocities, i));
  assert.ok(peak <= GUST.maxSpeed && peak > 90, 'peak speed ' + peak);
  // forward share <= 25% for every pushed drone
  for (let i = 0; i < N; i++) {
    const sp = norm3(g.velocities, i); if (!sp) continue;
    const r = Math.hypot(s.pos[i * 3] - s.pos[3 * 400], s.pos[i * 3 + 1] - s.pos[3 * 400 + 1]);
    assert.ok(Math.abs(g.velocities[i * 3 + 2]) <= GUST.forwardWeight * GUST.peakSpeed + 1e-4, 'forward speed of ' + i);
    if (r >= GUST.centerRamp) assert.ok(Math.abs(g.velocities[i * 3 + 2]) / sp <= .25 + 1e-6, 'forward share of ' + i);
  }
  // zero force and zero slope at R: a drone just inside R gets a negligible push
  const g2 = createGust({ count: N }), t = { ...s };
  tapAt(g2, t, [0, 40, 0]);
  for (let i = 0; i < N; i++) {
    const r = Math.hypot(s.pos[i * 3], s.pos[i * 3 + 1] - 40);
    if (r > GUST.radius * .95 && r < GUST.radius) assert.ok(norm3(g2.velocities, i) < 60 * .02, 'rim speed ' + norm3(g2.velocities, i));
  }
  void o;
});

check('reset clears offsets, velocities, pulses, accumulator, timestamp', () => {
  const s = scene(), g = createGust({ count: N });
  tapAt(g, s, [0, 40, 0]); g.advance(1000); g.advance(1010); g.step(.005);
  g.reset();
  assert.ok(g.offsets.every(v => v === 0) && g.velocities.every(v => v === 0));
  assert.equal(g.pulseCount, 0); assert.equal(g.accumulator, 0); assert.equal(g.active(), false);
  assert.equal(g.advance(99999), 0, 'first advance after reset only records the stamp');
  assert.equal(tapAt(g, s, [0, 40, 0], 0).pulse, true, 'pulse rate limit is cleared as well');
});

check('step: at most 8 steps per frame, extra backlog dropped', () => {
  const g = createGust({ count: N });
  assert.equal(g.step(1), 8); assert.equal(g.accumulator, 0);
  assert.equal(g.step(DT), 1); assert.equal(g.step(-1), 0); assert.equal(g.step(NaN), 0);
});

check('compose leaves base arrays unchanged and writes base + offset, base * gain', () => {
  const s = scene(), g = createGust({ count: N }), pos0 = s.pos.slice(), br0 = s.br.slice();
  const op = new Float32Array(N * 3), ob = new Float32Array(N);
  tapAt(g, s, [0, 40, 0]);
  for (let k = 0; k < 6; k++) g.step(DT);
  g.compose(s.pos, s.br, op, ob);
  assert.deepEqual(s.pos, pos0); assert.deepEqual(s.br, br0);
  for (let i = 0; i < N * 3; i++) assert.equal(op[i], Math.fround(s.pos[i] + g.offsets[i]));
  for (let i = 0; i < N; i++) { assert.ok(ob[i] >= s.br[i] - 1e-9 && ob[i] <= s.br[i] * GUST.pulseGain + 1e-6); }
  assert.equal(ob[3], 0); assert.equal(ob[4], 0, 'a dark drone is never lit');
});

check('pulse: rate limit 500 ms, impulse still applies, max 2 alive, max-combine', () => {
  const s = scene(), g = createGust({ count: N });
  assert.equal(tapAt(g, s, [0, 40, 0], 1000).pulse, true);
  const r = tapAt(g, s, [0, 40, 0], 1300);
  assert.equal(r.pulse, false); assert.ok(r.pushed > 0); assert.equal(g.pulseCount, 1);
  assert.equal(tapAt(g, s, [0, 40, 0], 1500).pulse, true);
  assert.equal(tapAt(g, s, [0, 40, 0], 2000).pulse, true);
  assert.equal(g.pulseCount, 2, 'oldest dropped at the limit');
  // two rings on top of each other: gain is the max, not the sum
  const h = createGust({ count: N }), base = scene(), op = new Float32Array(N * 3), ob = new Float32Array(N);
  tapAt(h, base, [0, 40, 0], 0); tapAt(h, base, [0, 40, 0], 600);
  for (let k = 0; k < 24; k++) h.step(DT);
  h.compose(base.pos, base.br, op, ob);
  for (let i = 0; i < N; i++) assert.ok(ob[i] <= GUST.pulseGain + 1e-6, 'gain ' + ob[i]);
  // the ring moves outward: a near drone peaks before a far one
  const k1 = createGust({ count: N }); tapAt(k1, base, [0, 40, 0], 0);
  const gainAt = (age, i) => { const q = createGust({ count: N }); tapAt(q, base, [0, 40, 0], 0); for (let k = 0; k < age * 120; k++) q.step(DT); q.compose(base.pos, base.br, op, ob); return ob[i]; };
  const near = 12 * 25 + 12, far = 12 * 25 + 22;    // ~0 m and ~100 m from the tap in x
  const distNear = Math.hypot(base.pos[near * 3], base.pos[near * 3 + 1] - 40), distFar = Math.hypot(base.pos[far * 3], base.pos[far * 3 + 1] - 40);
  assert.ok(distNear < distFar);
  assert.ok(gainAt(distNear / 90, near) > 1.4 && gainAt(distFar / 90, far) > 1.4);
  assert.ok(gainAt(distNear / 90 + .4, near) < 1.001, 'ring has passed');
});

check('reducedMotion: tap displaces at 0.6x, converges, no whitening, gain <= 1.25, live switch keeps motion', () => {
  const s = scene(), op = new Float32Array(N * 3), ob = new Float32Array(N);
  const peakOf = reduced => {
    const q = createGust({ count: N, reducedMotion: reduced }); tapAt(q, s, [0, 40, 0], 0);
    let peak = 0;
    for (let k = 0; k < 240; k++) { q.step(DT); q.compose(s.pos, s.br, op, ob); peak = Math.max(peak, maxAbs(op, s.pos)); }
    return { q, peak };
  };
  const full = peakOf(false), red = peakOf(true);
  assert.ok(red.peak > 1, 'reduced peak ' + red.peak);
  assert.ok(Math.abs(red.peak / full.peak - GUST.reducedImpulse) < .03, 'ratio ' + red.peak / full.peak);
  assert.equal(GUST.reducedImpulse, .6);
  const g = createGust({ count: N, reducedMotion: true });
  assert.ok(tapAt(g, s, [0, 40, 0]).pushed > 0);
  const colors = new Float32Array(N * 3).fill(.5), outColors = new Float32Array(N * 3), sc = new Float32Array(N).fill(1), outSc = new Float32Array(N);
  let top = 0, white = 0;
  for (let k = 0; k < 20; k++) {
    g.step(DT); g.compose(s.pos, s.br, op, ob, sc, outSc, colors, outColors);
    for (let i = 0; i < N; i++) top = Math.max(top, ob[i]);
    for (let a = 0; a < N * 3; a++) white = Math.max(white, outColors[a] - .5);
  }
  assert.ok(top > 1 && top <= GUST.pulseGainReduced + 1e-6, 'top gain ' + top);
  assert.equal(white, 0, 'no whitening');
  for (let k = 0; k < 600; k++) g.step(DT);
  assert.ok(g.offsets.every(v => v === 0) && g.velocities.every(v => v === 0), 'converged');
  // switching mid-gust: no reset, no jump; the motion decays on its own
  const h = createGust({ count: N }); tapAt(h, s, [0, 40, 0], 0); for (let k = 0; k < 10; k++) h.step(DT);
  const before = Float32Array.from(h.offsets); h.setReducedMotion(true);
  assert.equal(h.reducedMotion, true);
  assert.deepEqual(Array.from(h.offsets), Array.from(before));
  assert.ok(before.some(v => v !== 0));
  for (let k = 0; k < 600; k++) h.step(DT);
  assert.ok(h.offsets.every(v => v === 0), 'decays to rest');
});


// ---- PHASE B: input candidates ----
class Surface {
  constructor() { this.listeners = new Map(); this.style = {}; this.captures = new Set(); this.classes = new Set(); this.attributes = {}; this.textContent = ''; this.hidden = false;
    this.classList = { toggle: (k, on) => on ? this.classes.add(k) : this.classes.delete(k), add: k => this.classes.add(k), remove: k => this.classes.delete(k) }; }
  addEventListener(k, cb) { if (!this.listeners.has(k)) this.listeners.set(k, new Set()); this.listeners.get(k).add(cb); }
  removeEventListener(k, cb) { this.listeners.get(k)?.delete(cb); }
  setAttribute(k, v) { this.attributes[k] = v; }
  closest() { return null; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844 }; }
  setPointerCapture(id) { this.captures.add(id); }
  hasPointerCapture(id) { return this.captures.has(id); }
  releasePointerCapture(id) { this.captures.delete(id); this.emit('lostpointercapture', { pointerId: id }); }
  emit(k, extra = {}) {
    const e = { target: this, pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, clientX: 100, clientY: 200, deltaY: 0, deltaMode: 0,
      prevented: false, preventDefault() { this.prevented = true; }, ...extra };
    for (const cb of this.listeners.get(k) || []) cb(e); return e;
  }
}
function inputFixture(coarse = true) {
  const canvas = new Surface(), stage = new Surface(), button = new Surface(), hint = new Surface(), keyboard = new Surface();
  const taps = [], log = [], clockMs = { t: 0 };
  const rig = { rotate() {}, zoom: () => true, recommend: () => log.push('recommend') };
  const input = createStageInput({ canvas, stage, button, hint, keyboard, coarse, rig, observe: () => null, now: () => clockMs.t,
    onTap: e => { taps.push(e); log.push('tap'); } });
  return { canvas, stage, button, input, taps, log, clockMs };
}
const touch = (f, id, x, y, ms = 0) => { f.clockMs.t += ms; return f.canvas.emit('pointerdown', { pointerId: id, clientX: x, clientY: y }); };

check('input: a still mobile tap fires once; touch-action stays pan-y, no preventDefault, no capture', () => {
  const f = inputFixture(true);
  const d = touch(f, 1, 100, 200); f.clockMs.t += 120;
  const u = f.canvas.emit('pointerup', { pointerId: 1, clientX: 102, clientY: 201 });
  assert.equal(f.taps.length, 1); assert.deepEqual([f.taps[0].clientX, f.taps[0].clientY], [102, 201]);
  assert.equal(f.canvas.style.touchAction, 'pan-y'); assert.equal(d.prevented || u.prevented, false); assert.equal(f.canvas.captures.size, 0);
});
check('input: moving past 4 px and coming back is not a tap; 4 px exactly still is', () => {
  const f = inputFixture(true);
  touch(f, 1, 100, 200); f.canvas.emit('pointermove', { pointerId: 1, clientX: 106, clientY: 200 });
  f.canvas.emit('pointermove', { pointerId: 1, clientX: 100, clientY: 200 }); f.canvas.emit('pointerup', { pointerId: 1, clientX: 100, clientY: 200 });
  assert.equal(f.taps.length, 0);
  touch(f, 2, 100, 200); f.canvas.emit('pointermove', { pointerId: 2, clientX: 104, clientY: 196 }); f.canvas.emit('pointerup', { pointerId: 2, clientX: 104, clientY: 196 });
  assert.equal(f.taps.length, 1);
  touch(f, 3, 100, 200); f.canvas.emit('pointerup', { pointerId: 3, clientX: 100, clientY: 205 });   // moved only at release
  assert.equal(f.taps.length, 1);
});
check('input: pinch, pointercancel, capture loss, slow press and outside release do not fire', () => {
  let f = inputFixture(true);
  touch(f, 1, 100, 200); touch(f, 2, 140, 200); f.canvas.emit('pointerup', { pointerId: 2 }); f.canvas.emit('pointerup', { pointerId: 1 });
  assert.equal(f.taps.length, 0);
  touch(f, 1, 100, 200); f.canvas.emit('pointercancel', { pointerId: 1 }); f.canvas.emit('pointerup', { pointerId: 1 });
  assert.equal(f.taps.length, 0);
  touch(f, 1, 100, 200); f.canvas.emit('lostpointercapture', { pointerId: 1 }); f.canvas.emit('pointerup', { pointerId: 1 });
  assert.equal(f.taps.length, 0);
  touch(f, 1, 100, 200); f.clockMs.t += 400; f.canvas.emit('pointerup', { pointerId: 1 });
  assert.equal(f.taps.length, 0);
  touch(f, 1, 100, 200); f.canvas.emit('pointerup', { pointerId: 1, clientX: 100, clientY: 900, target: new Surface() });
  assert.equal(f.taps.length, 0);
  touch(f, 1, 100, 200); f.canvas.emit('pointerup', { pointerId: 1, isPrimary: false }); assert.equal(f.taps.length, 0);
  f = inputFixture(true); touch(f, 1, 100, 200); f.button.emit('click'); f.canvas.emit('pointerup', { pointerId: 1 });
  assert.equal(f.taps.length, 0, 'a mode change cancels the candidate');
  const m = inputFixture(false); m.canvas.emit('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 2 }); m.canvas.emit('pointerup', { pointerId: 1, pointerType: 'mouse', button: 2 });
  assert.equal(m.taps.length, 0);
  // a tap after a lost release still works
  touch(f, 9, 100, 200); f.clockMs.t += 5000; touch(f, 10, 100, 200); f.canvas.emit('pointerup', { pointerId: 10 }); assert.equal(f.taps.length, 1);
});
check('input: look-around mode allows a still tap, not after a drag or pinch', () => {
  const f = inputFixture(true); f.button.emit('click');
  assert.equal(f.input.lookMode, true);
  touch(f, 1, 100, 200); f.canvas.emit('pointerup', { pointerId: 1 }); assert.equal(f.taps.length, 1);
  touch(f, 1, 100, 200); f.canvas.emit('pointermove', { pointerId: 1, clientX: 130, clientY: 200 }); f.canvas.emit('pointermove', { pointerId: 1, clientX: 100, clientY: 200 });
  f.canvas.emit('pointerup', { pointerId: 1 }); assert.equal(f.taps.length, 1);
  touch(f, 1, 100, 200); touch(f, 2, 160, 200); f.canvas.emit('pointerup', { pointerId: 2 }); f.canvas.emit('pointerup', { pointerId: 1 });
  assert.equal(f.taps.length, 1);
});
check('input: double click = two taps (resolved before dblclick) + one recommend', () => {
  const f = inputFixture(false);
  for (let k = 0; k < 2; k++) { f.canvas.emit('pointerdown', { pointerType: 'mouse', clientX: 50, clientY: 60 }); f.clockMs.t += 60; f.canvas.emit('pointerup', { pointerType: 'mouse', clientX: 50, clientY: 60 }); f.canvas.emit('click'); }
  f.canvas.emit('dblclick');
  assert.deepEqual(f.log, ['tap', 'tap', 'recommend']);
});

// ---- PHASE B: tap plane, render contract, resets ----
const countdown = programById('countdown');
function liveScene(sec = 26, aspect = 390 / 844) {
  const frame = evaluateShow(countdown, sec, allocFrame()), rig = createRig({ reducedMotion: true }), pose = allocCameraPose(), cam = createCamera();
  rig.update(frame, aspect, pose); cam.apply(pose, aspect);
  return { frame, cam, rect: { left: 0, top: 0, width: 390, height: 844 } };
}
check('tap plane: centre tap finds a plane through the formation; dark frame, sky and far taps are ignored', () => {
  const { frame, cam, rect } = liveScene(), n = show.counts.drones;
  const hit = resolveTap({ camera: cam.camera, rect, clientX: 195, clientY: 422, positions: frame.positions, brightness: frame.brightness, count: n, center: countdown.camera.center });
  assert.ok(hit, 'centre tap'); const len = Math.hypot(...hit.normal); assert.ok(Math.abs(len - 1) < 1e-6);
  const dark = new Float32Array(n);
  assert.equal(resolveTap({ camera: cam.camera, rect, clientX: 195, clientY: 422, positions: frame.positions, brightness: dark, count: n, center: countdown.camera.center }), null);
  assert.equal(resolveTap({ camera: cam.camera, rect: { ...rect, width: 0 }, clientX: 195, clientY: 422, positions: frame.positions, brightness: frame.brightness, count: n, center: countdown.camera.center }), null);
  const sky = resolveTap({ camera: cam.camera, rect, clientX: 5, clientY: 3, positions: frame.positions, brightness: frame.brightness, count: n, center: countdown.camera.center });
  assert.equal(sky, null, 'top corner of the sky');
});
check('tap plane: gust control pushes only lit drones, never edits the frame, freezes the plane', () => {
  const { frame, cam, rect } = liveScene(), n = show.counts.drones, gust = createGust({ count: n });
  const pos0 = frame.positions.slice(), br0 = frame.brightness.slice();
  const canvas = { getBoundingClientRect: () => rect }; let calls = 0;
  const ctl = createGustControl({ gust, canvas, camera: cam.camera, getFrame: () => frame, now: () => 1000, onChange: () => calls++ });
  assert.equal(ctl.tapCenter(), true); assert.equal(calls, 1); assert.ok(gust.active());
  assert.deepEqual(frame.positions, pos0); assert.deepEqual(frame.brightness, br0);
  for (let i = 0; i < n; i++) if (!(br0[i] > GUST.minBrightness)) assert.equal(norm3(gust.velocities, i), 0);
  assert.equal(ctl.tapAt(1e9, 1e9), false, 'a tap far off the formation is ignored');
});
check('render contract: base frame unchanged by compose; main and reflection share the final geometry', () => {
  const { frame, cam, rect } = liveScene(), n = show.counts.drones, gust = createGust({ count: n });
  const scene = new THREE.Scene(), drones = createDrones(scene, {});
  const ctl = createGustControl({ gust, canvas: { getBoundingClientRect: () => rect }, camera: cam.camera, getFrame: () => frame, now: () => 0 });
  ctl.tapCenter(); for (let k = 0; k < 12; k++) gust.step(DT);
  const before = { p: frame.positions.slice(), b: frame.brightness.slice(), c: frame.colors.slice() };
  const render = { positions: new Float32Array(3 * n), brightness: new Float32Array(n) };
  gust.compose(frame.positions, frame.brightness, render.positions, render.brightness);
  drones.update(frame, 4000, cam.camera, render);
  assert.deepEqual(frame.positions, before.p); assert.deepEqual(frame.brightness, before.b); assert.deepEqual(frame.colors, before.c);
  const [main, mirror] = scene.children, A = main.geometry.attributes;
  assert.equal(main.geometry, mirror.geometry, 'reflection shares the displaced geometry');
  assert.deepEqual(Array.from(A.position.array), Array.from(render.positions));
  assert.deepEqual(Array.from(A.aBrightness.array), Array.from(render.brightness));
  assert.ok(maxAbs(A.position.array, before.p) > .1, 'drones are displaced');
  drones.update(frame, 4000, cam.camera);                     // without a render frame: unchanged behaviour
  assert.deepEqual(Array.from(A.position.array), Array.from(before.p));
});
check('resets: seek, next/prev, replay from end and program switch reset; playback ticks do not', () => {
  let t = 0, frameCb = null; const visibility = { hidden: false, addEventListener() {}, removeEventListener() {} };
  const clock = createClock({ program: countdown, now: () => t, requestFrame: cb => { frameCb = cb; return 1; }, cancelFrame() {}, visibility });
  let jumps = 0; clock.onJump(() => jumps++);
  clock.play(); for (let k = 0; k < 5; k++) { t += 16; frameCb(t); }
  assert.equal(jumps, 0, 'ticks and natural cue progression are not jumps');
  clock.seek(10); assert.equal(jumps, 1); clock.next(); assert.equal(jumps, 2); clock.prev(); assert.equal(jumps, 3);
  clock.seek(clock.program.durationSec); assert.equal(jumps, 4); clock.play(); assert.equal(jumps, 5, 'replay from the end');
  const other = programs.find(p => p !== clock.program);
  if (other) {
    const gust = createGust({ count: show.counts.drones }), rig = createRig({ reducedMotion: true });
    const selection = createProgramSelection({ programs, clock, rig }); selection.onProgramChange(() => gust.reset());
    const s = scene(); tapAt(gust, s, [0, 40, 0]); assert.ok(gust.active());
    assert.equal(selection.selectProgram(other.id), true); assert.equal(gust.active(), false);
    assert.ok(jumps >= 6);
  }
});
check('paused render contract: gust.active() keeps rendering until it settles, then stops', () => {
  const s = scene(), gust = createGust({ count: N });
  tapAt(gust, s, [0, 40, 0], 0);
  let frames = 0, t = 0;
  while (gust.active() && frames < 2000) { t += 16.7; gust.advance(t); frames++; }   // the main loop: invalidate while active()
  assert.ok(frames > 20 && frames < 400, 'frames ' + frames); assert.equal(gust.active(), false);
  assert.equal(gust.advance(t + 99999), 0, 'idle time is never integrated');
  tapAt(gust, s, [0, 40, 0], 777777); assert.equal(gust.advance(777777 + 17), 2, 'a tap after a long idle starts from its own time');
});

check('pulse look: size boost and whitening at the ring, none outside it; reduced motion limits them', () => {
  const s = scene(), sc = new Float32Array(N).fill(1), col = new Float32Array(N * 3).fill(.5);
  const op = new Float32Array(N * 3), ob = new Float32Array(N), os = new Float32Array(N), oc = new Float32Array(N * 3);
  for (const reduced of [false, true]) {
    const g = createGust({ count: N, reducedMotion: reduced }); tapAt(g, s, [0, 40, 0], 0);
    for (let k = 0; k < 24; k++) g.step(DT);
    const sc0 = sc.slice(), col0 = col.slice();
    g.compose(s.pos, s.br, op, ob, sc, os, col, oc);
    assert.deepEqual(sc, sc0); assert.deepEqual(col, col0);
    let maxS = 1, maxC = .5, maxB = 0;
    for (let i = 0; i < N; i++) { maxS = Math.max(maxS, os[i]); maxB = Math.max(maxB, ob[i]); for (let a = 0; a < 3; a++) maxC = Math.max(maxC, oc[i * 3 + a]); assert.ok(os[i] >= 1 && oc[i * 3] >= .5 && oc[i * 3] <= 1); }
    if (reduced) assert.ok(maxS > 1 && maxS <= 1 + GUST.pulseSizeReduced + 1e-6 && maxB <= GUST.pulseGainReduced + 1e-6 && maxC === .5);
    else { assert.ok(maxS > 1.5 && maxS <= 1 + GUST.pulseSize + 1e-6); assert.ok(maxC > .55 && maxC <= .5 + .5 * GUST.pulseWhite + 1e-6); assert.ok(maxB > 1.5 && maxB <= GUST.pulseGain + 1e-6); }
  }
});

// ---- PHASE D: gust reach outline and haptics (no renderer or device needed) ----
check('gust ring: expands with deceleration from 0.15R to R, expires at 700 ms', () => {
  const world = new THREE.Scene(), ring = createGustRing(world);
  assert.equal(ring.active(), false); assert.equal(ring.update(0), false);
  ring.spawn({ origin: [10, 20, 30], normal: FWD, nowMs: 1000 });
  const mesh = world.children.find(m => m.visible), radius = () => mesh.material.uniforms.uRadius.value;
  assert.equal(ring.active(), true); assert.deepEqual(mesh.position.toArray(), [10, 20, 30]);
  const start = radius(); assert.ok(Math.abs(start - .15 * GUST.radius) < 1e-9);
  ring.update(1200); const r1 = radius();
  ring.update(1400); const r2 = radius();
  ring.update(1600); const r3 = radius();
  assert.ok(start < r1 && r1 < r2 && r2 < r3);
  assert.ok(r1 - start > r2 - r1 && r2 - r1 > r3 - r2, 'growth slows down');
  assert.equal(ring.update(1699), true); assert.ok(Math.abs(radius() - GUST.radius) < 1e-5);
  assert.equal(ring.update(1700), false); assert.equal(ring.active(), false);
  assert.equal(radius(), GUST.radius); assert.equal(mesh.visible, false);
});

check('gust ring: opacity rises monotonically for 80 ms, stays <= RING.maxOpacity, then fades', () => {
  const world = new THREE.Scene(), ring = createGustRing(world);
  ring.spawn({ origin: [0, 40, 0], normal: FWD, nowMs: 0 });
  const material = world.children[0].material;
  assert.equal(material.opacity, 0);
  let previous = 0;
  for (let ms = 0; ms <= 80; ms++) {
    ring.update(ms); assert.ok(material.opacity >= previous);
    assert.ok(material.opacity <= RING.maxOpacity + 1e-6);
    previous = material.opacity;
  }
  assert.ok(previous > 0, 'visible after the gentle rise');
  for (let ms = 81; ms <= 700; ms++) {
    ring.update(ms);
    assert.ok(material.opacity >= 0 && material.opacity <= RING.maxOpacity + 1e-6);
    assert.ok(material.opacity <= previous, 'fades after the rise');
    assert.equal(material.opacity, material.uniforms.uOpacity.value);
    previous = material.opacity;
  }
  assert.equal(material.opacity, 0);
});

check('gust ring: reduced motion stays at R and expires at 500 ms', () => {
  const world = new THREE.Scene(), ring = createGustRing(world, { reducedMotion: true });
  ring.spawn({ origin: [0, 40, 0], normal: FWD, nowMs: 100 });
  const mesh = world.children[0];
  for (let ms = 100; ms < 600; ms += 10) {
    assert.equal(ring.update(ms), true);
    assert.equal(mesh.material.uniforms.uRadius.value, GUST.radius);
    assert.ok(mesh.material.opacity >= 0 && mesh.material.opacity <= RING.maxOpacity + 1e-6);
  }
  assert.equal(ring.update(600), false); assert.equal(ring.active(), false);
  assert.equal(mesh.visible, false); assert.equal(mesh.material.opacity, 0);
});

check('gust ring: 340 ms spawns keep at most three rings without replacing live rings', () => {
  const world = new THREE.Scene(), ring = createGustRing(world);
  const meshes = world.children.slice(), geometries = meshes.map(m => m.geometry), materials = meshes.map(m => m.material);
  const buffers = meshes.map(m => m.geometry.attributes.position.array);
  assert.equal(meshes.length, 3); assert.equal(RING.minGapMs, 340);
  const births = new Map();
  for (let ms = 0; ms <= 3400; ms++) {
    ring.update(ms);
    if (ms % 340 === 0) {
      assert.equal(ring.spawn({ origin: [ms, 40, 0], normal: FWD, nowMs: ms }), true);
      const fresh = meshes.find(m => m.visible && m.position.x === ms);
      assert.ok(fresh); births.set(ms, fresh);
    }
    let expected = 0;
    for (const [bornMs, mesh] of births) {
      if (ms - bornMs >= 700) continue;
      expected++;
      assert.equal(mesh.visible, true, 'live ring stays visible until its lifetime ends');
      assert.equal(mesh.position.x, bornMs, 'live ring is never replaced');
    }
    assert.equal(meshes.filter(m => m.visible).length, expected);
    assert.ok(expected <= 3);
  }
  assert.deepEqual(world.children, meshes);
  for (let i = 0; i < 3; i++) {
    assert.equal(meshes[i].geometry, geometries[i]); assert.equal(meshes[i].material, materials[i]);
    assert.equal(meshes[i].geometry.attributes.position.array, buffers[i]);
  }
  assert.equal(ring.update(4100), false);
  // Expired slots are reusable even when render updates have been skipped.
  for (let i = 0; i < 4; i++) {
    assert.equal(ring.spawn({ origin: [i, 40, 0], normal: FWD, nowMs: 5000 + i * 340 }), true);
    assert.ok(meshes.filter(m => m.visible).length <= 3);
  }
});

check('gust ring: rejected rapid spawns preserve rings and timing; reset clears the gap', () => {
  const world = new THREE.Scene(), ring = createGustRing(world);
  const spawn = ms => ring.spawn({ origin: [ms, 40, 0], normal: FWD, nowMs: ms });
  const snapshot = () => world.children.map(m => ({ visible: m.visible, position: m.position.toArray(),
    radius: m.material.uniforms.uRadius.value, opacity: m.material.opacity }));
  assert.equal(spawn(1000), true);
  ring.update(1100); const before = snapshot();
  assert.equal(spawn(1339), false); assert.deepEqual(snapshot(), before);
  assert.equal(world.children.filter(m => m.visible).length, 1);
  assert.equal(spawn(1340), true, 'gap is measured from the last accepted spawn');
  ring.reset();
  assert.equal(spawn(1340), true, 'reset permits an immediate spawn');
  assert.equal(world.children.filter(m => m.visible).length, 1);
});

check('gust ring: local z follows the frozen normal, including the opposite direction', () => {
  const world = new THREE.Scene(), ring = createGustRing(world);
  for (const normal of [[0, 0, 1], FWD, [0, 1, 0], [1 / 3, 2 / 3, 2 / 3]]) {
    ring.reset();
    const origin = [1, 20, 3]; ring.spawn({ origin, normal, nowMs: 0 });
    const mesh = world.children.find(m => m.visible);
    const z = new THREE.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion);
    const n = new THREE.Vector3().fromArray(normal);
    assert.ok(z.dot(n) > 1 - 1e-9);
    const x = new THREE.Vector3(1, 0, 0).applyQuaternion(mesh.quaternion);
    const y = new THREE.Vector3(0, 1, 0).applyQuaternion(mesh.quaternion);
    assert.ok(Math.abs(x.dot(n)) < 1e-9 && Math.abs(y.dot(n)) < 1e-9);
    origin[0] = 999; normal[0] += 10; // caller's arrays are not retained
    ring.update(100); assert.equal(mesh.position.x, 1);
    assert.ok(new THREE.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion).distanceTo(z) < 1e-9);
    normal[0] -= 10;
  }
});

check('gust ring: subtle blue-white additive band uses the requested render settings', () => {
  const world = new THREE.Scene(); createGustRing(world);
  assert.ok(Object.isFrozen(RING)); assert.equal(RING.width, 1.5);
  assert.equal(RING.maxOpacity, .3);
  for (const mesh of world.children) {
    const material = mesh.material, color = material.uniforms.uColor.value;
    assert.equal(material.blending, THREE.AdditiveBlending); assert.equal(material.depthWrite, false);
    assert.equal(material.fog, false); assert.equal(material.transparent, true);
    assert.equal(mesh.frustumCulled, false); assert.equal(mesh.renderOrder, 3);
    assert.ok(mesh.geometry.parameters.thetaSegments <= 96);
    assert.equal(material.uniforms.uWidth.value, 1.5);
    assert.ok(color.b >= color.g && color.g > color.r && color.r > .5);
    assert.ok(material.fragmentShader.includes('smoothstep'), 'soft alpha at both band edges');
  }
});

check('gust ring: reset hides all meshes; motion switches affect only future rings', () => {
  const world = new THREE.Scene(), ring = createGustRing(world);
  const radius = mesh => mesh.material.uniforms.uRadius.value;
  const normalRadius = age => RING.radius * (RING.startRadiusRatio +
    (1 - RING.startRadiusRatio) * (1 - (1 - age / 700) ** 3));
  assert.equal(ring.spawn({ origin: [0, 40, 0], normal: FWD, nowMs: 0 }), true);
  const normal = world.children.find(m => m.visible);
  ring.update(200); const before = radius(normal);
  ring.setReducedMotion(true); ring.update(200);
  assert.equal(radius(normal), before, 'switch does not jump the live ring');
  assert.equal(ring.spawn({ origin: [1, 40, 0], normal: FWD, nowMs: 340 }), true);
  const reduced = world.children.find(m => m.visible && m !== normal);
  assert.equal(radius(reduced), RING.radius);
  ring.setReducedMotion(false);
  for (const ms of [400, 500, 600, 699]) {
    ring.update(ms);
    assert.equal(normal.visible, true);
    assert.ok(Math.abs(radius(normal) - normalRadius(ms)) < 1e-9);
    assert.equal(radius(reduced), RING.radius); assert.equal(reduced.visible, true);
  }
  ring.update(700); assert.equal(normal.visible, false); assert.equal(reduced.visible, true);
  ring.update(839); assert.equal(reduced.visible, true); assert.equal(radius(reduced), RING.radius);
  assert.equal(ring.update(840), false); assert.equal(reduced.visible, false);
  assert.equal(ring.spawn({ origin: [2, 40, 0], normal: FWD, nowMs: 840 }), true);
  assert.ok(radius(world.children.find(m => m.visible)) < RING.radius);
  ring.reset(); assert.equal(ring.active(), false); assert.equal(ring.update(840), false);
  for (const mesh of world.children) {
    assert.equal(mesh.visible, false); assert.equal(mesh.material.opacity, 0);
    assert.equal(mesh.material.uniforms.uOpacity.value, 0);
  }
});

check('gust control: successful tap emits one frozen onGust payload and one 12 ms vibration', () => {
  const { frame, cam, rect } = liveScene(), gust = createGust({ count: show.counts.drones });
  const events = [], vibrations = []; let changes = 0, nowCalls = 0;
  const world = new THREE.Scene(), ring = createGustRing(world);
  const ctl = createGustControl({ gust, camera: cam.camera, canvas: { getBoundingClientRect: () => rect },
    getFrame: () => frame, now: () => { nowCalls++; return 1234; }, onChange: () => changes++,
    onGust: t => { events.push(t); ring.spawn(t); }, vibrate: ms => vibrations.push(ms) });
  assert.equal(ctl.tapAt(195, 422), true);
  assert.equal(events.length, 1); assert.deepEqual(vibrations, [12]);
  assert.equal(nowCalls, 1); assert.equal(changes, 1); assert.equal(events[0].nowMs, 1234);
  assert.ok(events[0].pushed > 0); assert.ok(Math.abs(Math.hypot(...events[0].normal) - 1) < 1e-9);
  const expected = resolveTap({ camera: cam.camera, rect, clientX: 195, clientY: 422,
    positions: frame.positions, brightness: frame.brightness, count: gust.count, center: frame.program.camera.center });
  assert.deepEqual(events[0].origin, expected.origin); assert.deepEqual(events[0].normal, expected.normal);
  assert.equal(ring.active(), true, 'the documented onGust => ring.spawn connection works');
});

check('gust control: ignored targets and missing frames emit no gust, vibration or change', () => {
  const { frame, cam, rect } = liveScene(); let taps = 0, events = 0, vibrations = 0, changes = 0;
  let current = frame;
  const ctl = createGustControl({ gust: { count: show.counts.drones, tap() { taps++; return { pushed: 1 }; } },
    camera: cam.camera, canvas: { getBoundingClientRect: () => rect }, getFrame: () => current,
    onGust: () => events++, vibrate: () => vibrations++, onChange: () => changes++ });
  assert.equal(ctl.tapAt(1e9, 1e9), false); assert.equal(ctl.tapAt(5, 3), false);
  current = null; assert.equal(ctl.tapCenter(), false);
  assert.deepEqual([taps, events, vibrations, changes], [0, 0, 0, 0]);
});

check('gust control: pushed zero still emits onGust but never vibrates', () => {
  const { frame, cam, rect } = liveScene(); const events = [], vibrations = [];
  const ctl = createGustControl({ gust: { count: show.counts.drones, tap: () => ({ pushed: 0, pulse: false }) },
    camera: cam.camera, canvas: { getBoundingClientRect: () => rect }, getFrame: () => frame,
    onGust: t => events.push(t), vibrate: ms => vibrations.push(ms) });
  assert.equal(ctl.tapCenter(), true); assert.equal(events.length, 1); assert.equal(events[0].pushed, 0);
  assert.deepEqual(vibrations, []);
});

check('gust control: a throwing vibration does not interrupt tap success or onChange', () => {
  const { frame, cam, rect } = liveScene(); let changes = 0, events = 0, vibrations = 0;
  const ctl = createGustControl({ gust: createGust({ count: show.counts.drones }), camera: cam.camera,
    canvas: { getBoundingClientRect: () => rect }, getFrame: () => frame, onChange: () => changes++,
    onGust: () => events++, vibrate: () => { vibrations++; throw new Error('unsupported'); } });
  assert.equal(ctl.tapAt(195, 422), true); assert.deepEqual([events, vibrations, changes], [1, 1, 1]);
});

check('gust control: default vibration supports native navigator and missing vibration API', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const { frame, cam, rect } = liveScene(), vibrations = [];
  function run() {
    const ctl = createGustControl({ gust: createGust({ count: show.counts.drones }), camera: cam.camera,
      canvas: { getBoundingClientRect: () => rect }, getFrame: () => frame });
    assert.equal(ctl.tapCenter(), true);
  }
  try {
    const native = { vibrate(ms) { assert.equal(this, native); vibrations.push(ms); } };
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: native }); run();
    assert.deepEqual(vibrations, [12]);
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} }); run();
    delete globalThis.navigator; run();
    assert.deepEqual(vibrations, [12]);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor);
    else delete globalThis.navigator;
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
