// Checks for the drone light changes: D1 reflection streaks and D2 motion trails.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as THREE from 'three';
import { createTrailTracker, createTrails } from '../src/scene/trails.js';
import { createDrones, createPointUniforms, createPointMaterial, VERT, FRAG } from '../src/scene/drones.js';
import { programs, programById } from '../src/show/programs.js';
import { evaluateShow, allocFrame } from '../src/show/evaluate.js';
import { show } from '../src/config/show.js';

let passed = 0, failed = 0;
function check(name, test) {
  try { test(); passed++; console.log('PASS ' + name); }
  catch (error) { failed++; console.error('FAIL ' + name + ': ' + error.message); }
}
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (tol ${tol})`);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---- D2: trails, pure tracker with a synthetic show ----
const T = show.trails, N = 8;
const progA = { id: 'A' }, progB = { id: 'B' };
// Drone i moves along x at vel[i] m/s from x = 100 + i; y = 20 + i (above water). A drone may be wrapped in a different program.
function fakeShow(vel, ys = null) {
  let calls = 0;
  const evaluate = (program, sec, buf) => {
    calls++;
    for (let i = 0; i < N; i++) { buf.positions[i * 3] = 100 + i + vel[i] * sec; buf.positions[i * 3 + 1] = ys ? ys[i] : 20 + i; buf.positions[i * 3 + 2] = 0; }
    return buf;
  };
  return { evaluate, get calls() { return calls; } };
}
function rig({ vel = new Array(N).fill(0), reduced = false, ys = null } = {}) {
  const fake = fakeShow(vel, ys);
  const tracker = createTrailTracker({ count: N, evaluate: fake.evaluate, alloc: () => ({ positions: new Float32Array(N * 3) }), reducedMotion: reduced });
  const out = { tail: new Float32Array(N * 3), alpha: new Float32Array(N) };
  const brightness = new Float32Array(N).fill(1);
  const gust = new Float32Array(N * 3);               // current gust offset per drone
  const base = new Float32Array(N * 3), render = new Float32Array(N * 3);
  const go = (program, sec) => {
    fake.evaluate(program, sec, { positions: base });  // the "current frame" the page evaluated
    for (let k = 0; k < N * 3; k++) render[k] = base[k] + gust[k];
    return tracker.step({ program, sec, positions: base, renderPositions: render, brightness }, out);
  };
  const len = i => Math.hypot(render[i * 3] - out.tail[i * 3], render[i * 3 + 1] - out.tail[i * 3 + 1], render[i * 3 + 2] - out.tail[i * 3 + 2]);
  // Plays from t0 to t1 at the given fps, returns the sec reached.
  const play = (program, t0, t1, fps) => { let s = t0; go(program, s); while (s < t1 - 1e-9) { s = Math.min(t1, s + 1 / fps); go(program, s); } return s; };
  return { tracker, fake, out, brightness, gust, base, render, go, len, play };
}

check('trails config: numbers present and in range', () => {
  assert.equal(T.lagSec, 0.25);
  assert.ok(T.minSpeed >= 1 && T.minSpeed < T.fullSpeed && T.fullSpeed <= 30);
  assert.ok(T.gain > 0 && T.gain <= 0.6 && T.widthFrac > 0.2 && T.widthFrac <= 1);
  assert.ok(T.reducedMotionLagMul === 0.5 && T.maxSpeed > T.fullSpeed && T.maxStepSec > 0.25);
});
check('trails: stationary drones have no tail and zero strength', () => {
  const r = rig();
  r.play(progA, 5, 7, 60);
  for (let i = 0; i < N; i++) { assert.equal(r.out.alpha[i], 0); near(r.len(i), 0, 1e-9); }
});
check('trails: tail length = speed x lagSec and strength follows speed', () => {
  const vel = [10, 5, 12, 20, 2, 1.9, 0, 30];
  const r = rig({ vel }); r.play(progA, 5, 7, 60);
  for (let i = 0; i < N; i++) {
    const expectA = smooth(T.minSpeed, T.fullSpeed, vel[i]) * T.gain;
    near(r.out.alpha[i], expectA, 1e-6, 'alpha ' + i);
    if (expectA > 0) near(r.len(i), vel[i] * T.lagSec, 1e-3, 'len ' + i);
  }
  assert.equal(r.out.alpha[4], 0, 'exactly minSpeed: none');
  near(r.out.alpha[2], T.gain, 1e-6, 'fullSpeed: full');
});
check('trails: same result at 30 and 120 fps', () => {
  const vel = [10, 5, 12, 20, 2, 1.9, 0, 30];
  const a = rig({ vel }), b = rig({ vel });
  a.play(progA, 5, 6.3, 30); b.play(progA, 5, 6.3, 120);
  for (let k = 0; k < N * 3; k++) near(a.out.tail[k], b.out.tail[k], 1e-4, 'tail ' + k);
  for (let i = 0; i < N; i++) near(a.out.alpha[i], b.out.alpha[i], 1e-6, 'alpha ' + i);
});
check('trails: a gust offset does not make a tail; with motion the tail is unchanged by it', () => {
  const vel = [0, 10, 0, 0, 0, 0, 0, 0];
  const r = rig({ vel });
  for (let k = 0; k < N * 3; k++) r.gust[k] = 3 + (k % 5);          // every drone displaced
  r.play(progA, 5, 7, 60);
  assert.equal(r.out.alpha[0], 0); near(r.len(0), 0, 1e-9);           // stationary + gust = nothing
  near(r.len(1), 10 * T.lagSec, 1e-3, 'moving + gust length');
  // direction is the show motion (-x from the head), not the gust
  near(r.out.tail[3] - r.render[3], -10 * T.lagSec, 1e-3);
  near(r.out.tail[4], r.render[4], 1e-3); near(r.out.tail[5], r.render[5], 1e-3);
});
check('trails: none on the first frame, after reset (jump), after a program change, when sec goes backwards, after a big step; then fades in', () => {
  const vel = new Array(N).fill(10);
  const all0 = r => { for (let i = 0; i < N; i++) { assert.equal(r.out.alpha[i], 0); near(r.len(i), 0, 1e-9); } };
  const allOn = r => { for (let i = 0; i < N; i++) assert.ok(r.out.alpha[i] > 0); };
  const r = rig({ vel });
  r.go(progA, 5); all0(r);                                            // first frame
  r.go(progA, 5 + 1 / 60); assert.ok(r.out.alpha[0] > 0 && r.out.alpha[0] < T.gain * 0.2, 'fading in'); // ramp = dt/lag
  r.play(progA, 5 + 1 / 60, 6, 60); allOn(r); near(r.out.alpha[0], T.gain * smooth(T.minSpeed, T.fullSpeed, 10), 1e-6);
  r.tracker.reset(); r.go(progA, 6.5); all0(r);                       // clock jump / seek / loop
  r.play(progA, 6.5, 7.5, 60); allOn(r);
  r.go(progB, 7.5); all0(r);                                          // program change
  r.play(progB, 7.5, 8.5, 60); allOn(r);
  r.go(progB, 3); all0(r);                                            // sec went backwards
  r.play(progB, 3, 4, 60); allOn(r);
  r.go(progB, 4 + T.maxStepSec + 0.5); all0(r);                       // forward step with no jump event
});
check('trails: paused (same sec again) keeps the frozen state and does not re-evaluate', () => {
  const r = rig({ vel: new Array(N).fill(10) });
  r.play(progA, 5, 6, 60); r.go(progA, 6);
  const alpha = Array.from(r.out.alpha), tail = Array.from(r.out.tail), calls = r.fake.calls;
  for (let k = 0; k < 5; k++) r.go(progA, 6);
  assert.deepEqual(Array.from(r.out.alpha), alpha); assert.deepEqual(Array.from(r.out.tail), tail);
  assert.equal(r.fake.calls - calls, 5, 'only the "current frame" calls; the tracker itself reuses its cached past');
});
check('trails: reduced motion uses half the lag', () => {
  const r = rig({ vel: new Array(N).fill(10), reduced: true });
  r.play(progA, 5, 6, 60);
  near(r.tracker.lag, T.lagSec / 2, 1e-12);
  near(r.len(0), 10 * T.lagSec / 2, 1e-3);
  r.tracker.setReducedMotion(false); r.go(progA, 6.01);
  near(r.tracker.lag, T.lagSec, 1e-12);
});
check('trails: unlit, under-water and teleporting drones get none', () => {
  const vel = [10, 10, 10, 10, 10, 10, 10, 10]; vel[3] = 400;
  const r = rig({ vel });
  r.brightness[1] = 0;                                                // unlit
  r.play(progA, 5, 6, 60);
  assert.ok(r.out.alpha[0] > 0); assert.equal(r.out.alpha[1], 0); near(r.len(1), 0, 1e-9);
  assert.equal(r.out.alpha[3], 0, 'teleport speed');
  const ys = new Array(N).fill(20); ys[2] = -1;                     // drone 2 is under the water line
  const w = rig({ vel, ys }); w.play(progA, 5, 6, 60);
  assert.equal(w.out.alpha[2], 0, 'under water'); assert.ok(w.out.alpha[0] > 0);
});
check('trails: real programs give finite tails within maxSpeed x lag and cost < 1 ms per past evaluation (option a)', () => {
  const times = [];
  for (const program of programs) {
    const tracker = createTrailTracker({ program }), n = show.counts.drones;
    const f = allocFrame(), out = { tail: new Float32Array(3 * n), alpha: new Float32Array(n) };
    let maxLen = 0, active = 0, frames = 0;
    for (let s = 0; s <= program.durationSec; s += 1 / 30) {
      evaluateShow(program, s, f);
      active += tracker.step({ program, sec: s, positions: f.positions, renderPositions: f.positions, brightness: f.brightness }, out); frames++;
      for (let k = 0; k < out.tail.length; k++) assert.ok(Number.isFinite(out.tail[k]));
      for (let i = 0; i < n; i++) { assert.ok(out.alpha[i] >= 0 && out.alpha[i] <= 1); maxLen = Math.max(maxLen, Math.hypot(f.positions[i * 3] - out.tail[i * 3], f.positions[i * 3 + 1] - out.tail[i * 3 + 1], f.positions[i * 3 + 2] - out.tail[i * 3 + 2])); }
    }
    assert.ok(maxLen <= T.maxSpeed * T.lagSec + 1e-3);
    // benchmark: the second evaluation per frame
    const b = allocFrame(); for (let k = 0; k < 200; k++) evaluateShow(program, (k * 0.3) % program.durationSec, b);
    const ts = [];
    for (let s = 0.05; s < program.durationSec; s += 0.1) { const t0 = performance.now(); evaluateShow(program, s, b); ts.push(performance.now() - t0); }
    ts.sort((x, y) => x - y);
    times.push(`${program.id}: median ${ts[ts.length >> 1].toFixed(3)} ms, p95 ${ts[Math.floor(ts.length * 0.95)].toFixed(3)} ms, max ${ts[ts.length - 1].toFixed(3)} ms; longest tail ${maxLen.toFixed(1)} m, mean drones with a tail ${(active / frames).toFixed(0)}`);
    assert.ok(ts[Math.floor(ts.length * 0.95)] < 1, program.id + ' p95 evaluation cost');
  }
  console.log('  evaluateShow x1 (1,000 drones): ' + times.join(' | '));
});
check('trails mesh: one instanced draw, order between reflection and drones, additive, no depth write, shows only when something moves', () => {
  const renderer = { getContext: () => ({ ALIASED_POINT_SIZE_RANGE: 1, getParameter: () => [1, 1024] }), getPixelRatio: () => 1 };
  const shared = createPointUniforms(renderer), scene = new THREE.Scene();
  const drones = createDrones(scene, shared), trails = createTrails(scene, shared, drones.attributes);
  const m = trails.mesh, n = show.counts.drones;
  assert.equal(m.renderOrder, 1.5); assert.equal(m.frustumCulled, false);
  assert.equal(m.material.blending, THREE.AdditiveBlending); assert.equal(m.material.depthWrite, false); assert.equal(m.material.depthTest, true);
  assert.equal(m.geometry.index.count, 6); assert.equal(m.geometry.instanceCount, n);
  assert.equal(scene.children.filter(o => o.isMesh).length, 1);
  for (const k of ['iHead', 'iTail', 'iColor', 'iAlpha', 'iScale']) assert.equal(m.geometry.attributes[k].usage, THREE.DynamicDrawUsage);
  const program = programById('countdown'), f = allocFrame();
  const call = sec => { evaluateShow(program, sec, f); drones.update(f); trails.update(f, null); };
  call(20); assert.equal(m.visible, false, 'first frame');
  let seen = false; for (let s = 20; s < 40; s += 1 / 30) { call(s); seen ||= m.visible; }
  assert.ok(seen, 'something moves somewhere in 20 s');
  trails.reset(); call(30); assert.equal(m.visible, false, 'after reset');
});

// ---- D1: reflection streaks ----
const P = show.points;
const strip = s => s.replace(/#ifdef DRONE_LIGHT[\s\S]*?#endif/g, '').replace(/\s+/g, ' ').trim();
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
// Saved before the streak change: the shared (non-DRONE_LIGHT) shader text, DRONE_LIGHT blocks removed, whitespace collapsed.
const OLD_VERT_SHA = 'ff3f4ed0b7fff585daad99a768fb3368e008406c75f9ef6d62d707552388c75a';
const OLD_FRAG_SHA = '3133fdd64ff698c0f7b5822aa786ce9e7d64535632b074e210bf68e33c61f4ba';
// JS twins of the shader profiles (sprite units, 1 = half the sprite).
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const oldProfile = (cx, cy) => { const d = Math.hypot(cx, cy); return d > 1 ? 0 : 0.7 * Math.exp(-d * d * 4) * (1 - ss(0.65, 1, d)); };
const oldEnergy = (sprite) => { let s = 0; const h = 0.005; for (let x = -1; x < 1; x += h) for (let y = -1; y < 1; y += h) s += oldProfile(x + h / 2, y + h / 2) * h * h; return s * 0.3 * (sprite / 2) ** 2; };
const newEnergy = (sprite) => {
  let along = 0; const h = 0.0005; for (let y = -1; y < 1; y += h) along += (1 - ss(P.mirrorEndFade, 1, Math.abs(y))) * h;
  return P.mirrorEnergyGain * (Math.sqrt(Math.PI) / 2) * P.mirrorColumnWidth * along * (1 - P.mirrorBandDepth) * (sprite / 2) ** 2;
};
const visibleHalf = f => { let m = 0; for (let y = 0; y <= 1; y += 0.001) if (f(y) >= 0.1) m = y; return m; };

check('mirror config: numbers present and in range', () => {
  for (const k of ['droneMirrorSizeMul', 'mirrorColumnWidth', 'mirrorBandFreq', 'mirrorBandSpeed', 'mirrorBandDepth', 'mirrorWobble', 'mirrorEndFade', 'mirrorEnergyGain'])
    assert.ok(Number.isFinite(P[k]), k);
  assert.ok(P.droneMirrorSizeMul > P.mirrorSizeMul && P.droneMirrorSizeMul <= 7);
  assert.ok(P.mirrorColumnWidth > 0.1 && P.mirrorColumnWidth <= P.mirrorStretch);
  assert.ok(P.mirrorBandFreq >= 6 && P.mirrorBandFreq <= 40 && P.mirrorBandSpeed > 0 && P.mirrorBandSpeed <= 4);
  assert.ok(P.mirrorBandDepth > 0 && P.mirrorBandDepth < 1 && P.mirrorWobble >= 0 && P.mirrorWobble <= 0.2);
  assert.ok(P.mirrorEndFade > 0.2 && P.mirrorEndFade < 1);
  assert.equal(P.mirrorBrightness, 0.12); assert.equal(P.mirrorSizeMul, 3.5); assert.equal(P.mirrorStretch, 0.3); // shared with city lights: untouched
});
check('mirror: sprite area at most about 2x, visible length about 1.5-2x, total light within 5% of the old blob', () => {
  const areaRatio = (P.droneMirrorSizeMul / P.mirrorSizeMul) ** 2;
  const lenOld = visibleHalf(y => oldProfile(0, y) / oldProfile(0, 0)) * P.mirrorSizeMul;
  const lenNew = visibleHalf(y => 1 - ss(P.mirrorEndFade, 1, y)) * P.droneMirrorSizeMul;
  const eo = oldEnergy(P.mirrorSizeMul), en = newEnergy(P.mirrorSizeMul);   // same sprite scale factor => ratio is per unit mul^2
  const energyRatio = (newEnergy(P.droneMirrorSizeMul)) / oldEnergy(P.mirrorSizeMul);
  console.log(`  mirror: sprite area x${areaRatio.toFixed(2)}, visible length x${(lenNew / lenOld).toFixed(2)}, total light x${energyRatio.toFixed(3)} (old energy ${eo.toFixed(3)}, new at old size ${en.toFixed(3)})`);
  assert.ok(areaRatio <= 2.1 && areaRatio >= 1.5);
  assert.ok(lenNew / lenOld >= 1.5 && lenNew / lenOld <= 2.1);
  near(energyRatio, 1, 0.05, 'total reflected light ratio');
});
check('mirror shader: bands freeze with reduced motion; drone material carries the streak uniforms; the length is clamped to the point-size range', () => {
  assert.ok(FRAG.includes('uTime * uShimmer'));
  assert.ok(VERT.includes('gl_PointSize = min(gl_PointSize, uPointMaxPx)'));
  assert.ok(VERT.includes('vPhase = aLight.z'));
  const renderer = { getContext: () => ({ getParameter: () => [1, 64] }), getPixelRatio: () => 1 };
  const shared = createPointUniforms(renderer);
  assert.equal(shared.uPointMaxPx.value, 64);
  const scene = new THREE.Scene(); createDrones(scene, shared);
  const [points, mirror] = scene.children;
  assert.equal(mirror.material.uniforms.uMirrorSizeMul.value, P.droneMirrorSizeMul);
  assert.equal(points.material.uniforms.uMirrorSizeMul.value, P.mirrorSizeMul);
  for (const k of ['uColW', 'uBandFreq', 'uBandSpeed', 'uBandDepth', 'uWobble', 'uEndFade', 'uMirrorGain']) assert.ok(k in mirror.material.uniforms, k);
  assert.equal(mirror.material.uniforms.uMirrorBright.value, P.mirrorBrightness);
});
check('city-light path unchanged: shared shader text without DRONE_LIGHT blocks matches the saved original', () => {
  assert.equal(sha(strip(VERT)), OLD_VERT_SHA);
  assert.equal(sha(strip(FRAG)), OLD_FRAG_SHA);
  const shared = createPointUniforms({ getContext: () => ({ getParameter: () => [1, 64] }), getPixelRatio: () => 1 });
  const city = createPointMaterial(shared, { worldSize: 8, mirror: true, background: true });
  assert.ok(!('DRONE_LIGHT' in (city.defines ?? {})));
  assert.equal(city.uniforms.uMirrorSizeMul.value, P.mirrorSizeMul);
  assert.equal(city.uniforms.uStretch.value, P.mirrorStretch);
  assert.ok(!('uColW' in city.uniforms));                     // uPointMaxPx rides in the shared uniforms but the city shader never reads it
  assert.ok(!/uPointMaxPx/.test(strip(VERT)));
});

// ---- E2: crisp drone bodies; read the actual shader constants ----
// Screen check (12/4): shrinking the bright core made the 2026 / countdown shapes too dim from the beach,
// so the core keeps its old radius and only the glow gets shorter and fainter.
check('drone body: same bright core, shorter and fainter halos; white centre retained', () => {
  const body = FRAG.match(/if \(uMirror < 0\.5\) \{([\s\S]*?)\n  \}/)?.[1];
  assert.ok(body, 'body-only branch exists');
  const numbers = re => {
    const match = body.match(re);
    assert.ok(match, 'shader expression: ' + re);
    return match.slice(1).map(Number);
  };
  assert.ok(!/core = /.test(body), 'body keeps the shared core radius');
  assert.ok(FRAG.includes('float core = 1.0 - smoothstep(0.22, 0.48, d);'));
  const [falloff] = numbers(/float e = exp\(-d \* d \* ([\d.]+)\)/);
  const [outerStart, outerEnd, outerGain] = numbers(/float outer = e \* \(1\.0 - smoothstep\(([\d.]+), ([\d.]+), d\)\) \* ([\d.]+)/);
  const [innerStart, innerEnd, innerGain] = numbers(/float inner = e \* e \* \(1\.0 - smoothstep\(([\d.]+), ([\d.]+), d\)\) \* ([\d.]+)/);
  assert.ok(falloff > 3.5, 'larger Gaussian decay means a narrower halo');
  assert.ok(outerEnd > outerStart && outerEnd < 1 && innerEnd > innerStart && innerEnd < 0.9);
  for (const d of [0.3, 0.5, 0.7, 0.85]) {
    const e = Math.exp(-d * d * falloff), oldE = Math.exp(-d * d * 3.5);
    assert.ok(e * (1 - ss(outerStart, outerEnd, d)) * outerGain < oldE * (1 - ss(0.75, 1, d)) * 0.16, 'outer at ' + d);
    assert.ok(e * e * (1 - ss(innerStart, innerEnd, d)) * innerGain < oldE * oldE * (1 - ss(0.6, 0.9, d)) * 0.24, 'inner at ' + d);
  }
  assert.ok(body.includes('profile = outer + inner + core * 0.75;'));
  assert.ok(body.includes('col = mix(vColor, vec3(1.0), (1.0 - smoothstep(0.07, 0.2, d)) * 0.55);'));
});
check('drone body config: beads keep a dark gap and side digits stay separate points', () => {
  assert.ok(P.beadSpacingRatio >= 0.45 && P.beadSpacingRatio <= 0.52);
  assert.ok(show.hourglass.digitSize >= 1.2 && show.hourglass.digitSize <= 1.5);
});

console.log('Checks: ' + passed + ' passed, ' + failed + ' failed');
process.exitCode = failed ? 1 : 0;
