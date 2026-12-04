// Offline builder for the self-designed deep-sea show (1,000 drones). Output: src/data/deepsea.json.
// Meters; x audience-right, y up, z toward the audience; formation center (0,95,0).
// The show reuses the countdown takeoff (show.json P_GROUND -> P_AIR), so P_AIR is read from
// src/data/show.json at build time and drone index i here is the same drone as index i there.
// Assignment chain (Hungarian, squared distance, all IDs): P_AIR -> WAVE -> SCHOOL, SCHOOL_END -> WHALE,
// WHALE_END -> JELLY, JELLY_END -> WHALE_FINAL. *_END poses are the runtime motion's end state of a scene (same drone
// order as their base pose, computed with src/show/deepsea/motion.js at the scene's end second), so the next
// move starts exactly where the motion stopped. Every per-drone metadata array is permuted with the drone order.
import { readFileSync, writeFileSync } from 'node:fs';
import { show } from '../src/config/show.js';
import { eases } from '../src/show/math.js';
import { assign } from './lib/assign.mjs';
import { WINDOWS, WHALE, FINAL } from '../src/show/deepsea/constants.js';
import { CUES, staggerKeys } from '../src/show/deepsea/cues.js';
import { createSchoolMotion, createWhaleMotion, createJellyMotion, createWhaleFinalMotion } from '../src/show/deepsea/motion.js';

const N = show.counts.drones;
const DEG = Math.PI / 180, TAU = 2 * Math.PI;
const r4 = v => Math.round(v * 1e4) / 1e4;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const addv = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => mul(a, 1 / Math.hypot(a[0], a[1], a[2]));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const clamp01 = v => Math.max(0, Math.min(1, v));
const fail = message => { throw new Error('build-deepsea: ' + message); };
function rng(seed) { // mulberry32, deterministic per pose
  let s = seed >>> 0;
  return () => {
    s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
// Monotone cubic (Fritsch-Carlson) through control points: smooth profiles without overshoot.
function pchip(xs, ys) {
  const n = xs.length, h = [], d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) { h[i] = xs[i + 1] - xs[i]; d[i] = (ys[i + 1] - ys[i]) / h[i]; }
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0;
    else { const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]); }
  }
  return x => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (x > xs[i + 1]) i++;
    const t = (x - xs[i]) / h[i], t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i] + (3 * t2 - 2 * t3) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1];
  };
}
// Even arc-length resampling. Extra components after xyz (e.g. a parameter) are interpolated too.
function resample(pts, n, closed = false) {
  const P = closed ? [...pts, pts[0]] : pts, L = [0];
  for (let i = 1; i < P.length; i++) L.push(L[i - 1] + dist(P[i], P[i - 1]));
  const total = L.at(-1), out = [], denom = closed ? n : n - 1;
  let k = 1;
  for (let j = 0; j < n; j++) {
    const s = total * j / denom;
    while (k < L.length - 1 && L[k] < s) k++;
    const u = (s - L[k - 1]) / ((L[k] - L[k - 1]) || 1);
    out.push(P[k - 1].map((v, c) => v + (P[k][c] - v) * u));
  }
  return out;
}
// Pushes apart only pairs closer than minD (tiny moves; shapes keep their lines).
function relax(points, minD, iterations = 40) {
  for (let it = 0; it < iterations; it++) {
    let moved = false;
    for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
      const a = points[i], b = points[j], d = dist(a, b);
      if (d >= minD) continue;
      const dir = d > 1e-9 ? mul(sub(a, b), 1 / d) : norm([Math.cos(i), Math.sin(j), .3]);
      const push = (minD - d) / 2 + 1e-4;
      for (let c = 0; c < 3; c++) { a[c] += dir[c] * push; b[c] -= dir[c] * push; }
      moved = true;
    }
    if (!moved) return it;
  }
  return iterations;
}
function minDistance(points) {
  let best = Infinity, pair = null;
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
    const d = dist(points[i], points[j]);
    if (d < best) { best = d; pair = [i, j]; }
  }
  return { min: best, pair };
}
function collector(keys) {
  const points = [], cols = Object.fromEntries(keys.map(k => [k, []]));
  const push = (p, values) => { points.push([p[0], p[1], p[2]]); for (const k of keys) cols[k].push(values[k] ?? null); };
  return { points, cols, push };
}
const countBy = (arr) => arr.reduce((o, v) => (o[v] = (o[v] || 0) + 1, o), {});
// Largest-remainder split of `total` proportional to weights.
function split(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0), raw = weights.map(w => total * w / sum), out = raw.map(Math.floor);
  const order = raw.map((v, i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0]);
  const rest = total - out.reduce((a, b) => a + b, 0);
  for (let k = 0; k < rest; k++) out[order[k][1]]++;
  return out;
}

// ---------- 1. P_SEA_WAVE: tilted planar grid; runtime displaces along `normal` ----------
function buildWave() {
  const cols = 40, rows = 25, width = 240, depth = 120, tiltDeg = 58, center = [0, 95, 0];
  const t = tiltDeg * DEG, xAxis = [1, 0, 0], depthAxis = [0, Math.sin(t), -Math.cos(t)];
  const normal = cross(xAxis, depthAxis); // (0, cos, sin): up and toward the audience
  const c = collector(['objectId', 'partId', 'sx', 'sz']);
  for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
    const sx = k / (cols - 1), sz = r / (rows - 1);
    c.push(addv(center, addv(mul(xAxis, (sx - .5) * width), mul(depthAxis, (sz - .5) * depth))), { objectId: 'wave', partId: 'surface', sx, sz });
  }
  return { ...c, tables: { surface: {
    center, xAxis, depthAxis: depthAxis.map(r4), normal: normal.map(r4), width, depth, tiltDeg, cols, rows,
    note: 'sx 0 = audience-left edge, 1 = right; sz 0 = near/low edge, 1 = far/high edge. Base surface is planar: displace along normal.',
  } } };
}

// ---------- 2. P_SEA_SCHOOL: 4 tapered, arc-bent clusters circulating counterclockwise (seen from the beach) ----------
function buildSchool() {
  const orbit = { center: [0, 95, 0], rx: 64, ry: 42, direction: 'counterclockwise seen from the beach (increasing theta)' };
  const specs = [
    { thetaDeg: 22, scale: 1.0, length: 62, halfWidth: 11.5, halfDepth: 9, z: 9, count: 250 },
    { thetaDeg: 112, scale: .9, length: 54, halfWidth: 10.5, halfDepth: 8, z: -7, count: 250 },
    { thetaDeg: 204, scale: 1.06, length: 64, halfWidth: 12, halfDepth: 9, z: 4, count: 250 },
    { thetaDeg: 294, scale: .93, length: 56, halfWidth: 10.5, halfDepth: 8, z: -11, count: 250 },
  ];
  const c = collector(['objectId', 'partId', 'clusterId', 'local', 'along', 'seed']);
  const clusters = [];
  specs.forEach((spec, id) => {
    const rand = rng(7100 + id), rx = orbit.rx * spec.scale, ry = orbit.ry * spec.scale;
    const spine = th => [rx * Math.cos(th), 95 + ry * Math.sin(th), spec.z];
    const tangent = th => norm([-rx * Math.sin(th), ry * Math.cos(th), 0]);
    const thc = spec.thetaDeg * DEG, half = spec.length / 2 / Math.hypot(rx * Math.sin(thc), ry * Math.cos(thc));
    const pts = [];
    for (let tries = 0; pts.length < spec.count; tries++) {
      if (tries > 400000) fail('school sampling stalled');
      const a = rand() * 2 - 1; // -1 tail ... +1 head
      const prof = Math.pow(1 + a, 1.2) * Math.pow(Math.max(0, 1 - a), .4) / 1.2335; // fat blunt head, long thin tail
      if (rand() > prof * prof) continue; // uniform density along the body
      const ang = rand() * TAU, rad = Math.pow(rand(), .6), th = thc + a * half;
      const T = tangent(th), side = [-T[1], T[0], 0], wobble = 2.5 * Math.sin(a * 2.4 + id * 1.7);
      const p = addv(spine(th), addv(mul(side, wobble + rad * Math.cos(ang) * spec.halfWidth * prof), [0, 0, rad * Math.sin(ang) * spec.halfDepth * prof]));
      if (pts.some(q => dist(p, q.p) < 2.2)) continue;
      pts.push({ p, a, seed: rand() });
    }
    const center = [0, 1, 2].map(k => pts.reduce((s, q) => s + q.p[k], 0) / pts.length);
    for (const q of pts) c.push(q.p, { objectId: 'school', partId: 'fish', clusterId: id, local: sub(q.p, center), along: q.a, seed: q.seed });
    const heading = tangent(thc);
    clusters.push({ id, center: center.map(r4), heading: heading.map(r4), side: [-heading[1], heading[0], 0].map(r4), length: spec.length,
      halfWidth: spec.halfWidth, halfDepth: spec.halfDepth, count: spec.count, orbitThetaDeg: spec.thetaDeg, orbitScale: spec.scale });
  });
  return { ...c, tables: { orbit, clusters, note: 'local = position - cluster center (world axes); along -1 tail .. +1 head along heading; seed in [0,1).' } };
}

// ---------- 3. P_SEA_WHALE: water band (180) + humpback wireframe (820) ----------
function buildWhale() {
  const X_HEAD = 95, BODY = 165, X_PED = X_HEAD - BODY, LENGTH = 190;
  const xAt = t => X_HEAD - BODY * t;
  // Humpback profile: blunt heavy head, deep throat/belly (max depth ~19% of length near t 0.3),
  // flat back with a small dorsal hump, tall narrow peduncle. t = 0 snout .. 1 fluke insertion.
  const topF = pchip([0, .008, .025, .06, .12, .20, .28, .36, .46, .55, .60, .635, .66, .70, .78, .86, .93, 1],
    [41, 43.5, 46, 49.5, 53.5, 57.5, 60.3, 61.5, 61.6, 60.6, 59.6, 62.2, 60.4, 58.4, 55.4, 52.2, 50, 49.2]);
  const botF = pchip([0, .008, .025, .06, .12, .20, .28, .36, .45, .55, .65, .75, .85, .93, 1],
    [41, 38.5, 35.6, 31.5, 27.5, 25.2, 24.6, 25.2, 27.2, 31, 35.5, 39.6, 42.4, 43.6, 44]);
  const wF = pchip([0, .008, .025, .06, .12, .20, .30, .40, .50, .60, .70, .80, .90, 1],
    [0, 2.5, 5, 8.5, 11.5, 13.5, 14.8, 14.8, 13.8, 12, 9.5, 6.5, 3.8, 2.2]);
  const section = t => { const top = topF(t), bot = botF(t); return { yc: (top + bot) / 2, hh: (top - bot) / 2, w: wF(t) }; };
  // phi: 0 = dorsal, 90 deg = audience side (+z), 180 deg = ventral, negative = far side.
  const surf = (t, phi) => { const s = section(t); return [xAt(t), s.yc + s.hh * Math.cos(phi), s.w * Math.sin(phi)]; };
  const whale = []; // [point, partId]
  const put = (pts, part) => { for (const p of pts) whale.push([[p[0], p[1], p[2]], part]); };

  // Outline: front and back silhouette loops (dorsal + ventral lines), like the countdown front/back contours.
  const PHI_O = 15 * DEG;
  const outlinePt = (t, upper, side) => {
    const s = section(t);
    return [xAt(t), s.yc + (upper ? 1 : -1) * s.hh * Math.cos(PHI_O), side * Math.max(1, s.w * Math.sin(PHI_O))];
  };
  const loop = side => {
    const pts = [];
    for (let k = 0; k <= 800; k++) pts.push(outlinePt(k / 800, true, side));
    for (let k = 800; k > 0; k--) pts.push(outlinePt(k / 800, false, side));
    return pts;
  };
  put(resample(loop(1), 150, true), 'outline');
  put(resample(loop(-1), 125, true), 'outline');
  // Long mouth line on the audience side: rostrum tip back at mid height, bowing down, rising at the corner.
  const mouthPhi = t => (t <= .17 ? 90 + 13 * Math.sin(Math.PI / 2 * t / .17) : 103 - 9 * ((t - .17) / .03)) * DEG;
  const mouth = []; for (let k = 0; k <= 300; k++) { const t = .006 + (.2 - .006) * k / 300; mouth.push(surf(t, mouthPhi(t))); }
  put(resample(mouth, 25), 'outline');
  // Eye (7) just above and behind the mouth corner, plus 13 knobs on rostrum and lower jaw.
  const eye = addv(surf(.218, 88 * DEG), [0, 0, .6]);
  const eyePts = [eye]; for (let k = 0; k < 6; k++) eyePts.push(addv(eye, [1.6 * Math.cos(k * TAU / 6), 1.6 * Math.sin(k * TAU / 6), 0]));
  put(eyePts, 'eye');
  put([.025, .045, .065, .085, .105, .125, .145, .165].map(t => surf(t, 55 * DEG)), 'eye');
  put([.03, .055, .08, .105, .13].map(t => surf(t, 130 * DEG)), 'eye');
  // Pectoral fins: long blades (60 m, ~1/3 of length) from the shoulder, sweeping back and down.
  const T_SH = .27;
  const fin = (part, side, dir) => {
    const s = section(T_SH), phi = side * 118 * DEG;
    const root = [xAt(T_SH), s.yc + s.hh * Math.cos(phi), s.w * Math.sin(phi)];
    const d = norm(dir), c0 = [.55, -.75, 0], chord = norm(sub(c0, mul(d, dot(c0, d))));
    const FL = 60, g = q => Math.pow(Math.sin(Math.PI * (.12 + .88 * q)), .75);
    const te = q => -4.2 * g(q), le = q => 5.4 * g(q) + .7 * Math.max(0, Math.sin(q * FL / 6.5 * TAU)) * (1 - q);
    const path = [];
    for (let k = 0; k <= 400; k++) { const q = k / 400; path.push(addv(root, addv(mul(d, q * FL), mul(chord, te(q))))); }
    for (let k = 400; k >= 0; k--) { const q = k / 400; path.push(addv(root, addv(mul(d, q * FL), mul(chord, le(q))))); }
    put(resample(path, 90), part);
    return { pivot: root, axis: norm(cross(d, chord)), direction: d, chord, length: FL };
  };
  // Mirror pair: from the beach they overlap into one long flipper, from the oblique camera they separate.
  const finR = fin('finR', 1, [-.77, -.40, .50]);   // audience side (+z), near fin
  const finL = fin('finL', -1, [-.77, -.40, -.50]); // far side (-z)
  // Tail flukes: one closed outline of both lobes, nearly horizontal like a real fluke. The span is rolled
  // 8 deg (audience lobe up) so the beach eye (~9 deg below) and the oblique camera (~27 deg above) both see
  // a flattened fork of similar height (about +-10 m) instead of an edge-on line.
  const tailRoot = [X_PED, section(1).yc, 0], tau = 8 * DEG, span = [0, Math.sin(tau), Math.cos(tau)], S = 33;
  const fle = q => 25 * Math.pow(q, 1.25), fte = q => 15 + 10 * q * q - 1.2 * Math.sin(Math.PI * q) - 2 * Math.exp(-((q / .06) ** 2));
  const F = (b, psi) => addv(tailRoot, addv([-b, 0, 0], mul(span, psi)));
  const fluke = [];
  for (let k = 0; k <= 300; k++) fluke.push(F(fte(k / 300), S * k / 300));
  for (let k = 300; k >= 0; k--) fluke.push(F(fle(k / 300), S * k / 300));
  for (let k = 1; k <= 300; k++) fluke.push(F(fle(k / 300), -S * k / 300));
  for (let k = 300; k > 0; k--) fluke.push(F(fte(k / 300), -S * k / 300));
  put(resample(fluke, 120, true), 'tail');
  // Body rings: cross-sections, skipping spots already covered by the lines above.
  const fixed = whale.map(w => w[0]);
  const ringTs = [.32, .45, .58, .70, .81, .91];
  const perimeter = t => { const s = section(t), a = s.hh, b = s.w, h = ((a - b) / (a + b)) ** 2; return Math.PI * (a + b) * (1 + 3 * h / (10 + Math.sqrt(4 - 3 * h))); };
  const ringBudget = split(200, ringTs.map(perimeter));
  ringTs.forEach((t, ri) => {
    const target = ringBudget[ri], dense = [];
    for (let k = 0; k < 720; k++) dense.push(surf(t, 90 * DEG + ri * 7 * DEG + k * TAU / 720));
    let kept = null;
    for (let m = target; m < target + 60 && !kept; m++) {
      const cand = resample(dense, m, true).filter(p => fixed.every(q => dist(p, q) >= 1.8));
      if (cand.length >= target) kept = cand;
    }
    if (!kept) fail('ring ' + ri + ' cannot place ' + target);
    while (kept.length > target) kept.splice(Math.floor(kept.length / 2), 1);
    put(kept, 'ring');
  });
  // Water band: 3 gently undulating lines, 240 m wide, around y 75 (separate object from the whale).
  const band = [];
  const rows = [{ z: 18, y: 74 }, { z: 0, y: 75.5 }, { z: -18, y: 77 }];
  rows.forEach((row, ri) => { for (let j = 0; j < 60; j++) { const s = j / 59; band.push({ p: [-120 + 240 * s, row.y + 1.2 * Math.sin(TAU * 1.4 * s + ri * 1.1), row.z], s, row: ri }); } });

  // The whale (not the band) sits WHALE.baseShiftX left of centre so its breach happens mid-band, and
  // WHALE.baseShiftY higher so its dip before the breach stays clear of the sea.
  const SX = WHALE.baseShiftX, SY = WHALE.baseShiftY;
  for (const w of whale) { w[0][0] += SX; w[0][1] += SY; }
  for (const q of [finR.pivot, finL.pivot, tailRoot]) { q[0] += SX; q[1] += SY; }
  const all = [...whale.map(w => w[0]), ...band.map(b => b.p)];
  const iterations = relax(all, 1.3);
  const layerOf = p => {
    const zs = Math.max(4, section(clamp01((X_HEAD + SX - p[0]) / BODY)).w);
    return p[2] > .15 * zs ? 'front' : p[2] < -.15 * zs ? 'back' : 'depth';
  };
  const c = collector(['objectId', 'partId', 'u', 's', 'bandRow', 'layer']);
  whale.forEach(([p, part]) => c.push(p, { objectId: 'whale', partId: part, u: clamp01((X_HEAD + SX - p[0]) / LENGTH), layer: layerOf(p) }));
  band.forEach(b => c.push(b.p, { objectId: 'band', partId: 'band', s: b.s, bandRow: b.row, layer: b.row === 0 ? 'front' : b.row === 1 ? 'depth' : 'back' }));
  const rootT = clamp01(X_HEAD / BODY), bodyYs = whale.filter(w => w[1] === 'outline' || w[1] === 'ring').map(w => w[0][1]);
  const v = a => a.map(r4);
  return { ...c, relaxIterations: iterations, tables: {
    parts: {
      whale: { kind: 'root', parent: null, pivot: v([SX, section(rootT).yc + SY, 0]), note: 'whole-whale path/tilt applies to every objectId whale drone' },
      tail: { parent: 'whale', pivot: v(tailRoot), axis: [0, 0, 1], motion: 'swing up/down about the peduncle (rotation in the x-y plane); +angle (right-hand rule about +z) moves the flukes down' },
      finR: { parent: 'whale', side: '+z audience side (near fin)', pivot: v(finR.pivot), axis: v(finR.axis), direction: v(finR.direction), chord: v(finR.chord), length: finR.length,
        motion: 'stroke about the shoulder: rotation about axis (blade normal) sweeps the fin in its blade plane; +angle moves the tip toward +chord (leading edge, forward-down)' },
      finL: { parent: 'whale', side: '-z far side', pivot: v(finL.pivot), axis: v(finL.axis), direction: v(finL.direction), chord: v(finL.chord), length: finL.length,
        motion: 'same as finR; axis is mirrored so the same angle gives a mirror-symmetric stroke' },
      band: { kind: 'root', parent: null, objectId: 'band', pivot: [0, 75.5, 0], rows: rows.map((r, i) => ({ row: i, y: r.y, z: r.z, count: 60 })),
        note: 's 0 = x -120 (audience-left) .. 1 = x +120; separate object, never follows the whale transform' },
    },
    whale: { length: LENGTH, headX: X_HEAD + SX, tailTipX: X_HEAD + SX - LENGTH, pedunclePivotX: X_PED + SX, bodyY: [r4(Math.min(...bodyYs)), r4(Math.max(...bodyYs))], allY: [r4(Math.min(...whale.map(w => w[0][1]))), r4(Math.max(...whale.map(w => w[0][1])))], headDirection: [1, 0, 0],
      u: 'u = (headX - x) / 190 at rest: 0 snout .. 1 fluke tips', layer: 'front/depth/back by z relative to local half-width (|z| > 0.15 w)',
      eyePart: 'partId eye = 7 eye drones + 13 rostrum/jaw knobs' },
  } };
}

// ---------- 4. P_SEA_JELLY: dome rings + scalloped rim + 5 tentacles; 100 spares parked ----------
const SPARE_PARK = { z: -80, xStep: 3, cols: 25, ys: [6, 9, 12, 15] };
function sparePoint(k) { return [(k % SPARE_PARK.cols - (SPARE_PARK.cols - 1) / 2) * SPARE_PARK.xStep, SPARE_PARK.ys[Math.floor(k / SPARE_PARK.cols)], SPARE_PARK.z]; }
function buildJelly() {
  const APEX = 150, R = 45, H = 38;
  const yAt = th => APEX - H * (1 - Math.cos(th)), rAt = th => R * Math.sin(th);
  const c = collector(['objectId', 'partId', 'ring', 'angle', 'tentacleId', 'u']);
  const rings = [];
  c.push([0, APEX, 0], { objectId: 'jelly', partId: 'bell', ring: 0, angle: 0 });
  rings.push({ ring: 0, part: 'bell', polarDeg: 0, radius: 0, y: APEX, count: 1 });
  const polar = [12, 26, 40, 54, 68, 80], counts = split(339, polar.map(d => rAt(d * DEG)));
  polar.forEach((deg, k) => {
    const th = deg * DEG, n = counts[k], offset = (k % 2) * Math.PI / n;
    for (let j = 0; j < n; j++) {
      const a = offset + TAU * j / n;
      c.push([rAt(th) * Math.cos(a), yAt(th), rAt(th) * Math.sin(a)], { objectId: 'jelly', partId: 'bell', ring: k + 1, angle: a });
    }
    rings.push({ ring: k + 1, part: 'bell', polarDeg: deg, radius: r4(rAt(th)), y: r4(yAt(th)), count: n });
  });
  const RIM_N = 110, RIM_R = 46.5, RIM_Y = APEX - H - .5;
  for (let j = 0; j < RIM_N; j++) {
    const a = TAU * j / RIM_N, r = RIM_R + 1.2 * Math.cos(8 * a);
    c.push([r * Math.cos(a), RIM_Y + .8 * Math.cos(8 * a), r * Math.sin(a)], { objectId: 'jelly', partId: 'rim', ring: polar.length + 1, angle: a });
  }
  rings.push({ ring: polar.length + 1, part: 'rim', polarDeg: 90, radius: RIM_R, y: RIM_Y, count: RIM_N, scallops: 8 });
  const tentacles = [], lengths = [80, 76, 84, 78, 82], ROOT_R = 22, ROOT_Y = 113;
  lengths.forEach((len, k) => {
    const a0 = (102 + 72 * k) * DEG, dense = [];
    for (let q = 0; q <= 3000; q++) {
      const u = q / 3000, ang = a0 + .1 * Math.sin(Math.PI * u * 1.3 + k);
      const radial = [Math.cos(ang), 0, Math.sin(ang)], tang = [-Math.sin(ang), 0, Math.cos(ang)];
      const centerLine = addv(mul(radial, ROOT_R + 9 * u), addv([0, ROOT_Y - len * u, 0], mul(tang, 5 * Math.sin(Math.PI * 1.6 * u + k * 1.3) * u)));
      const rho = 3 * (1 - .72 * u), ph = TAU * 8 * u + k;
      const p = addv(centerLine, addv(mul(radial, rho * Math.cos(ph)), mul(tang, rho * Math.sin(ph))));
      dense.push([p[0], p[1], p[2], u]);
    }
    const pts = resample(dense, 90);
    for (const p of pts) c.push(p, { objectId: 'jelly', partId: 'tentacle', tentacleId: k, u: p[3] });
    tentacles.push({ id: k, rootAngleDeg: (102 + 72 * k) % 360, root: pts[0].slice(0, 3).map(r4), tip: pts.at(-1).slice(0, 3).map(r4), length: len, count: pts.length });
  });
  const spare = N - c.points.length;
  for (let k = 0; k < spare; k++) c.push(sparePoint(k), { objectId: 'spare', partId: 'spare' });
  return { ...c, tables: {
    bell: { axis: [0, 1, 0], apex: [0, APEX, 0], rimCenter: [0, RIM_Y, 0], radius: R, height: H, rings,
      note: 'angle = radial angle in the x-z plane (x = r cos, z = r sin); ring 0 apex .. ring 7 rim' },
    tentacles: { list: tentacles, rootY: ROOT_Y, note: 'u = 0 root .. 1 tip (arc length order); y = rootY - length * u at rest' },
    spare: { ...SPARE_PARK, note: 'unlit, parked low behind the formation' },
  } };
}

// ---------- 5. P_SEA_WHALE_FINAL: the ending whale (same wireframe scaled about its pivot) + a dim band above ----------
function buildWhaleFinal() {
  const src = buildWhale(), { scale: S, centre: C, bandClearance, bandWidth } = FINAL, W0 = src.tables.parts.whale.pivot;
  const tf = p => [C[0] + S * (p[0] - W0[0]), C[1] + S * (p[1] - W0[1]), C[2] + S * (p[2] - W0[2])];
  const isBand = src.cols.objectId.map(o => o === 'band');
  const c = collector(['objectId', 'partId', 'u', 's', 'bandRow', 'layer']);
  src.points.forEach((p, k) => { if (!isBand[k]) c.push(tf(p), { objectId: 'whale', partId: src.cols.partId[k], u: src.cols.u[k], layer: src.cols.layer[k] }); });
  const sp = src.tables.parts, v = a => a.map(r4), wt = src.tables.whale;
  const joint = p => ({ ...p, pivot: v(tf(p.pivot)), ...(p.length ? { length: p.length * S } : {}) });
  const parts = { whale: { ...sp.whale, pivot: v(C) }, tail: joint(sp.tail), finR: joint(sp.finR), finL: joint(sp.finL) };
  const whaleTable = { ...wt, length: wt.length * S, headX: r4(tf([wt.headX, 0, 0])[0]), tailTipX: r4(tf([wt.tailTipX, 0, 0])[0]), pedunclePivotX: r4(tf([wt.pedunclePivotX, 0, 0])[0]) };
  // Band clearance from the moving whale: the highest point over the end-cue beat (tail, fins, body flex), sampled every 10 ms.
  const fm = createWhaleFinalMotion(c.points.flat(), { drone: c.cols, parts, whale: whaleTable, final: { scale: S } }), pose = c.points.flat(), out = pose.slice();
  let top = -Infinity;
  for (let t = WINDOWS.final[0]; t <= WINDOWS.final[1]; t += .01) { fm.apply(t, out); for (let k = 1; k < out.length; k += 3) top = Math.max(top, out[k]); }
  const y0 = top + bandClearance + 1.2; // 1.2 = band wobble amplitude
  const rows = [{ z: 18, y: y0 }, { z: 0, y: y0 + 1.5 }, { z: -18, y: y0 + 3 }];
  rows.forEach((row, ri) => { for (let j = 0; j < 60; j++) {
    const sj = j / 59;
    c.push([-bandWidth / 2 + bandWidth * sj, row.y + 1.2 * Math.sin(TAU * 1.4 * sj + ri * 1.1), C[2] + row.z], { objectId: 'band', partId: 'band', s: sj, bandRow: ri, layer: ri === 0 ? 'front' : ri === 1 ? 'depth' : 'back' });
  } });
  const whaleYs = c.points.filter((_, k) => c.cols.objectId[k] === 'whale').map(p => p[1]);
  return { ...c, relaxIterations: src.relaxIterations, tables: {
    parts: {
      ...parts,
      band: { ...sp.band, pivot: v([0, y0 + 1.5, C[2]]), rows: rows.map((r, i) => ({ row: i, y: r4(r.y), z: C[2] + r.z, count: 60 })), note: 's 0 = x -bandWidth/2 .. 1 = +bandWidth/2; dim surface line above the final whale' },
    },
    whale: { ...whaleTable, movingTopY: r4(top),
      bodyY: [r4(C[1] + S * (wt.bodyY[0] - W0[1])), r4(C[1] + S * (wt.bodyY[1] - W0[1]))], allY: [r4(Math.min(...whaleYs)), r4(Math.max(...whaleYs))],
      u: 'u = (headX - x) / length at rest: 0 snout .. 1 fluke tips' },
    final: { scale: S, centre: C, sourcePivot: W0, bandClearance, note: 'P_SEA_WHALE wireframe scaled about its pivot to centre; joints use the scaled pivots' },
  } };
}

// Straight easeInOut moves can still pass two drones close mid-flight. Swap one drone of the closest pair with a
// drone whose target is near its own while that raises the move's minimum distance (at most 60 swaps; a no-op when the move is already >= 1.0 m).
// stagger (optional) = { spread, delay(drone, a) } mirrors the cue's stagger (score.js), so the check follows the real paths.
function repairCrossings(from, targets, a, label, stagger = null) {
  const steps = stagger ? 4 * show.moveCheckSteps : show.moveCheckSteps, sp = stagger ? stagger.spread : 0; // staggered paths turn sharper: sample finer
  const prog = (i, k) => eases.easeInOut(Math.min(1, Math.max(0, (k / steps - (sp ? stagger.delay(i, a) * sp : 0)) / (1 - sp))));
  const pos = (i, k) => { const p = from[i], q = targets[a[i]], u = prog(i, k); return [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u, p[2] + (q[2] - p[2]) * u]; };
  const closest = () => {
    let best = Infinity, bi = -1, bj = -1;
    for (let k = 0; k <= steps; k++) {
      const P = Array.from({ length: N }, (_, i) => pos(i, k));
      for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
        const d = (P[i][0] - P[j][0]) ** 2 + (P[i][1] - P[j][1]) ** 2 + (P[i][2] - P[j][2]) ** 2;
        if (d < best) { best = d; bi = i; bj = j; }
      }
    }
    return [Math.sqrt(best), bi, bj];
  };
  const minFor = (list) => { // min distance of the listed drones to every other drone over the move
    let best = Infinity;
    for (let k = 0; k <= steps; k++) for (const i of list) {
      const p = pos(i, k);
      for (let j = 0; j < N; j++) if (j !== i) { const q = pos(j, k); best = Math.min(best, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])); }
    }
    return best;
  };
  let swaps = 0;
  for (let it = 0; it < 60; it++) {
    const [d, i, j] = closest();
    if (d >= 1.0) break;
    // Candidates: swap i or j with a drone that starts within 12 m and owns one of the 12 targets nearest to its own; keep the best.
    let best = d, pick = null;
    for (const x of [i, j]) {
      const tx = targets[a[x]], owners = Array.from(a, (t, o) => [Math.hypot(targets[t][0] - tx[0], targets[t][1] - tx[1], targets[t][2] - tx[2]), o])
        .filter(p => Math.hypot(from[p[1]][0] - from[x][0], from[p[1]][1] - from[x][1], from[p[1]][2] - from[x][2]) < 12)
        .sort((p, q) => p[0] - q[0]).slice(1, 13).map(p => p[1]);
      for (const o of owners) {
        [a[x], a[o]] = [a[o], a[x]];
        const m = Math.min(minFor([x, o]), x === i ? minFor([j]) : minFor([i]));
        if (m > best) { best = m; pick = [x, o]; }
        [a[x], a[o]] = [a[o], a[x]];
      }
    }
    if (!pick) break;
    [a[pick[0]], a[pick[1]]] = [a[pick[1]], a[pick[0]]]; swaps++;
  }
  if (swaps) console.log('  ' + label + ': ' + swaps + ' crossing swap(s)');
  return a;
}

// ---------- assignment chain ----------
let showData;
try { showData = JSON.parse(readFileSync(new URL('../src/data/show.json', import.meta.url), 'utf8')); }
catch (e) { fail('cannot read src/data/show.json (run npm run formations first): ' + e.message); }
const airFlat = showData.poses?.P_AIR;
if (!Array.isArray(airFlat) || airFlat.length !== 3 * N) fail('show.json P_AIR missing or not ' + N + ' drones');
// Stale-build detector: the runtime test recomputes this from show.json and compares.
let airChecksum = 0;
for (let k = 0; k < airFlat.length; k++) airChecksum += Math.round(airFlat[k] * 1000) * ((k % 997) + 1);
const air = Array.from({ length: N }, (_, i) => airFlat.slice(i * 3, i * 3 + 3));

const builders = [['P_SEA_WAVE', buildWave], ['P_SEA_SCHOOL', buildSchool], ['P_SEA_WHALE', buildWhale], ['P_SEA_JELLY', buildJelly], ['P_SEA_WHALE_FINAL', buildWhaleFinal]];
const poses = {}, meta = {};
// Motion end states baked as the next move's start pose.
const ends = {
  P_SEA_SCHOOL: { id: 'P_SEA_SCHOOL_END', at: WINDOWS.school[1], motion: createSchoolMotion },
  P_SEA_WHALE: { id: 'P_SEA_WHALE_END', at: WINDOWS.whale[1], motion: createWhaleMotion },
  P_SEA_JELLY: { id: 'P_SEA_JELLY_END', at: WINDOWS.jelly[1], motion: createJellyMotion },
};
// Moves whose cue stagger is keyed by whale u / band s (cues.js whaleU, finalU): the crossing repair follows it.
// Into the whale and the final whale the delay belongs to the target slot; into the jelly it is the drone's own whale u.
function staggerFor(name, target) {
  const cue = CUES.find(r => r.toPose === name && r.moveSec > 0), key = cue?.stagger?.key, spread = cue?.stagger?.spread;
  const us = (c, t) => c.objectId[t] === 'whale' ? c.u[t] : c.s[t];
  if (key === 'finalU' || (key === 'whaleU' && name === 'P_SEA_WHALE')) return { spread, delay: (i, a) => us(target.cols, a[i]) };
  if (key === 'whaleU') { const w = meta.P_SEA_WHALE.drone; return { spread, delay: i => us(w, i) }; }
  return null;
}
const moves = [];
let previous = air, previousName = 'P_AIR';
for (const [name, build] of builders) {
  const target = build();
  if (target.points.length !== N) fail(name + ' has ' + target.points.length + ' targets, expected ' + N);
  const within = minDistance(target.points);
  if (!(within.min >= 1.0)) fail(name + ' min distance ' + within.min.toFixed(3) + ' m < 1.0 m (targets ' + within.pair + ')');
  const a = repairCrossings(previous, target.points, assign(previous, target.points, previousName + ' -> ' + name), previousName + ' -> ' + name, staggerFor(name, target));
  const pose = Array.from(a, j => target.points[j].slice());
  const drone = {};
  for (const [key, col] of Object.entries(target.cols)) {
    drone[key] = Array.from(a, j => {
      const v = col[j];
      return v === null ? null : typeof v === 'number' ? r4(v) : Array.isArray(v) ? v.map(r4) : v;
    });
  }
  poses[name] = pose.map(p => p.map(r4));
  meta[name] = { drone, ...target.tables, relaxIterations: target.relaxIterations };
  moves.push([previousName, name]);
  previous = poses[name]; previousName = name;
  const end = ends[name];
  if (end) {
    const out = Float64Array.from(previous.flat());
    end.motion(previous, meta[name]).apply(end.at, out);
    poses[end.id] = Array.from({ length: N }, (_, i) => [r4(out[3 * i]), r4(out[3 * i + 1]), r4(out[3 * i + 2])]);
    meta[end.id] = { endOf: name, atSec: end.at, note: 'motion end state of ' + name + ' at ' + end.at + ' s; drone metadata = ' + name };
    previous = poses[end.id]; previousName = end.id;
  }
}

// ---------- checks (fail loudly) ----------
for (const [name, pose] of Object.entries(poses)) {
  for (const p of pose) if (!p.every(Number.isFinite)) fail(name + ' has a non-finite coordinate');
  for (const [key, col] of Object.entries(meta[name].drone ?? {})) {
    if (col.length !== N) fail(name + '.' + key + ' length ' + col.length);
    for (const v of col) if ((typeof v === 'number' && !Number.isFinite(v)) || (Array.isArray(v) && !v.every(Number.isFinite))) fail(name + '.' + key + ' non-finite');
  }
  const m = minDistance(pose);
  if (!(m.min >= 1.0)) fail(name + ' stored min distance ' + m.min.toFixed(4) + ' m < 1.0 m (drones ' + m.pair + ')');
  meta[name].minDistance = r4(m.min);
  if (meta[name].drone) meta[name].counts = { objectId: countBy(meta[name].drone.objectId), partId: countBy(meta[name].drone.partId) };
}
// Metadata must describe the drone that occupies each slot: recompute from positions.
const D = name => meta[name].drone, P = name => poses[name];
P('P_SEA_WAVE').forEach((p, i) => { if (Math.abs(p[0] - (D('P_SEA_WAVE').sx[i] - .5) * 240) > .05) fail('wave sx does not follow drone ' + i); });
P('P_SEA_SCHOOL').forEach((p, i) => {
  const cl = meta.P_SEA_SCHOOL.clusters[D('P_SEA_SCHOOL').clusterId[i]], l = D('P_SEA_SCHOOL').local[i];
  if (dist(p, addv(cl.center, l)) > 1e-2) fail('school local does not follow drone ' + i);
});
P('P_SEA_WHALE').forEach((p, i) => {
  const d = D('P_SEA_WHALE');
  if (d.objectId[i] === 'band' && Math.abs(p[0] - (-120 + 240 * d.s[i])) > .7) fail('band s does not follow drone ' + i);
  if (d.objectId[i] === 'whale' && Math.abs(d.u[i] - clamp01((95 + WHALE.baseShiftX - p[0]) / 190)) > 1e-3) fail('whale u does not follow drone ' + i);
});
P('P_SEA_JELLY').forEach((p, i) => {
  const d = D('P_SEA_JELLY');
  if (d.partId[i] === 'tentacle') { const t = meta.P_SEA_JELLY.tentacles; if (Math.abs(p[1] - (t.rootY - t.list[d.tentacleId[i]].length * d.u[i])) > .05) fail('tentacle u does not follow drone ' + i); }
  if (d.partId[i] === 'bell' || d.partId[i] === 'rim') { if (Math.abs(Math.cos(d.angle[i]) * Math.hypot(p[0], p[2]) - p[0]) > .05) fail('bell angle does not follow drone ' + i); }
});
P('P_SEA_WHALE_FINAL').forEach((p, i) => {
  const d = D('P_SEA_WHALE_FINAL'), w = meta.P_SEA_WHALE_FINAL.whale;
  if (d.objectId[i] === 'whale' && Math.abs(d.u[i] - clamp01((w.headX - p[0]) / w.length)) > 1e-3) fail('final whale u does not follow drone ' + i);
});
// Part budgets (+-5%).
const budgets = {
  P_SEA_WAVE: { surface: 1000 },
  P_SEA_SCHOOL: { fish: 1000 },
  P_SEA_WHALE: { outline: 300, ring: 200, finL: 90, finR: 90, tail: 120, eye: 20, band: 180 },
  P_SEA_JELLY: { bellAndRim: 450, tentacle: 450 },
  P_SEA_WHALE_FINAL: { outline: 300, ring: 200, finL: 90, finR: 90, tail: 120, eye: 20, band: 180 },
};
const budgetReport = {};
for (const [name, table] of Object.entries(budgets)) {
  const parts = meta[name].counts.partId;
  for (const [part, want] of Object.entries(table)) {
    const have = part === 'bellAndRim' ? (parts.bell || 0) + (parts.rim || 0) : parts[part] || 0;
    if (Math.abs(have - want) > want * .05) fail(name + ' part ' + part + ' has ' + have + ', budget ' + want + ' +-5%');
    (budgetReport[name] ||= {})[part] = have + '/' + want;
  }
}
const clusterSizes = countBy(D('P_SEA_SCHOOL').clusterId);
for (const [id, n] of Object.entries(clusterSizes)) if (n < 190 || n > 263) fail('school cluster ' + id + ' size ' + n + ' outside ~200-250');
// Straight-line transitions, sampled like build-formations (stored precision, easeInOut, moveCheckSteps);
// moves staggered by whale u / band s follow their cue stagger (whaleU, finalU; sampled 4x finer).
const poseOf = name => name === 'P_AIR' ? air : poses[name];
const keys = staggerKeys({ count: N, poses: { P_AIR: airFlat }, meta }), staggerOf = {};
for (const c of CUES) if (c.moveSec > 0 && (c.stagger?.key === 'whaleU' || c.stagger?.key === 'finalU')) staggerOf[c.toPose] = { spread: c.stagger.spread, delay: keys[c.stagger.key] };
const transitions = [];
for (const [from, to] of moves) {
  const A = poseOf(from), B = poseOf(to), a = A.flat(), b = B.flat(), p = new Float64Array(3 * N), st = staggerOf[to];
  const steps = st ? 4 * show.moveCheckSteps : show.moveCheckSteps;
  let minimum = Infinity;
  for (let step = 0; step <= steps; step++) {
    for (let i = 0; i < N; i++) {
      const u = eases.easeInOut(st ? Math.min(1, Math.max(0, (step / steps - st.delay[i] * st.spread) / (1 - st.spread))) : step / steps);
      for (let c = 0; c < 3; c++) p[3 * i + c] = a[3 * i + c] + (b[3 * i + c] - a[3 * i + c]) * u;
    }
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
      const d = (p[i * 3] - p[j * 3]) ** 2 + (p[i * 3 + 1] - p[j * 3 + 1]) ** 2 + (p[i * 3 + 2] - p[j * 3 + 2]) ** 2;
      if (d < minimum) minimum = d;
    }
  }
  let maxTravel = 0; for (let i = 0; i < N; i++) maxTravel = Math.max(maxTravel, dist(A[i], B[i]));
  transitions.push({ from, to, ease: 'easeInOut', steps, ...(st ? { staggerSpread: st.spread } : {}), minDistance: r4(Math.sqrt(minimum)), maxTravel: r4(maxTravel) });
}

const data = {
  format: 'deepsea-formations/2',
  count: N,
  units: 'meters; x audience-right, y up, z toward the audience; formation center (0,95,0)',
  takeoff: 'reuse show.json P_GROUND -> P_AIR; drone index i here is drone index i in show.json',
  airChecksum,
  airChecksumMethod: 'sum over k of Math.round(P_AIR[k]*1000)*((k%997)+1), P_AIR = show.json poses.P_AIR flat [x0,y0,z0,x1,...]',
  order: Object.keys(poses),
  poses: Object.fromEntries(Object.entries(poses).map(([name, pose]) => [name, pose.flat()])),
  meta,
  budgets: budgetReport,
  transitions,
  assignment: 'Hungarian, squared distance, all 1,000 IDs per move: ' + moves.map(m => m.join(' -> ')).join(', '),
};
writeFileSync(new URL('../src/data/deepsea.json', import.meta.url), JSON.stringify(data));
console.log('airChecksum ' + airChecksum);
for (const name of Object.keys(poses)) console.log(name + ': min distance ' + meta[name].minDistance.toFixed(4) + ' m; parts ' + JSON.stringify(meta[name].counts?.partId ?? meta[name].endOf) + (meta[name].relaxIterations !== undefined ? '; relax iterations ' + meta[name].relaxIterations : ''));
console.log('School cluster sizes ' + JSON.stringify(clusterSizes));
console.log('Budgets ' + JSON.stringify(budgetReport));
for (const t of transitions) console.log(t.from + ' -> ' + t.to + ': min ' + t.minDistance.toFixed(4) + ' m' + (t.staggerSpread ? ' (stagger ' + t.staggerSpread + ')' : '') + ', max travel ' + t.maxTravel.toFixed(1) + ' m' + (t.minDistance < 1 ? '  (WARN < 1.0 m)' : ''));
console.log('Wrote src/data/deepsea.json');
