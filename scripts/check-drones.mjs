// Checks for the drone light changes: D1 reflection streaks and E2 drone bodies.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as THREE from 'three';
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
