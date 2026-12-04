// Offline projection and building clearance: runtime evaluator, recommended rig and THREE camera; no renderer/server.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { show } from '../src/config/show.js';
import { background } from '../src/config/background.js';
import { programs } from '../src/show/programs.js';
import { evaluateShow, allocFrame } from '../src/show/evaluate.js';
import { createRig } from '../src/camera/rig.js';
import { createCamera } from '../src/scene/camera.js';

const sizes = [[1920, 1080], [1280, 720], [375, 812], [844, 390], [320, 932], [390, 844], [768, 1024], [1024, 768]], threshold = .01, step = .1;
const frame = allocFrame(), cam = createCamera(), point = new THREE.Vector3(), rows = [];
const arg = key => { const i = process.argv.indexOf(key); return i < 0 ? null : process.argv[i + 1]; };
const project = p => point.fromArray(p).project(cam.camera).clone();
// Whole districts, including block half-width/depth and the height multiplier in world.js, plus 10 m headroom.
const bf = show.world.beachfront, city = show.world.city, margin = 10;
const blockers = [
  { id: 'beachfront', min: [-bf.xMax - bf.wMax / 2, 0, bf.zMin - bf.dMax / 2],
    max: [bf.xMax + bf.wMax / 2, bf.hMin + (bf.hMax - bf.hMin) * 1.25 + margin, bf.zMax + bf.dMax / 2] },
  { id: 'city', min: [-city.xMax - 25, 0, city.zMin - 20],
    max: [city.xMax + 25, 10 + 90 * (1.3 - city.xMin / 4500) + margin, city.zMax + 20] },
];
const inside = (p, box) => p.every((v, k) => v >= box.min[k] && v <= box.max[k]);
function crosses(a, b, box) {
  let lo = 0, hi = 1;
  for (let k = 0; k < 3; k++) {
    const d = b[k] - a[k];
    if (Math.abs(d) < 1e-9) { if (a[k] < box.min[k] || a[k] > box.max[k]) return false; }
    else {
      const u = (box.min[k] - a[k]) / d, v = (box.max[k] - a[k]) / d;
      lo = Math.max(lo, Math.min(u, v)); hi = Math.min(hi, Math.max(u, v));
      if (lo > hi) return false;
    }
  }
  return true;
}
const unitBox = { min: [0, 0, 0], max: [1, 1, 1] };
assert.ok(crosses([-1, .5, .5], [2, .5, .5], unitBox));
assert.ok(crosses([.5, .5, .5], [2, .5, .5], unitBox));
assert.ok(!crosses([-1, 2, .5], [2, 2, .5], unitBox));
assert.ok(!crosses([-2, .5, .5], [-1, .5, .5], unitBox));
let stamp = 0;
const violations = [], empty = [], probes = [], poses = [], seaSideViolations = [];
// 15 m half-depth plus 65 m free space before the nearest building face.
const seaSideMargin = bf.dMax / 2 + 65, seaSideZMax = bf.zMin - seaSideMargin;
// The sea's far edge and the top of the bridge deck, including the deck's perspective slope at each drone x.
function line(y, z, span) {
  const a = project([-span, y, z]), b = project([span, y, z]);
  return x => a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x);
}
function sample(program, sec, width, height, rig, preview = false) {
  evaluateShow(program, sec, frame);
  stamp = sec * 1000;
  const pose = rig.update(frame, width / height, undefined, stamp);
  assert.ok(pose.position.every(Number.isFinite), `${program.id}/${sec}: finite camera position`);
  cam.apply(pose, width / height);
  if (preview) {
    const lift = height > width ? show.preview.lift.portrait : show.preview.lift.landscape;
    cam.camera.setViewOffset(width, height, 0, Math.round(lift * height), width, height);
  } else cam.camera.clearViewOffset();
  const b = show.world.bridge, sea = line(0, show.world.shoreZ - 4600, 4500), deck = line(b.deckY + background.bridge.deckHeight / 2, b.z + 9, b.halfSpan);
  let lit = 0, clipped = 0, low = Infinity, high = -Infinity, seaGap = Infinity, deckGap = Infinity;
  let bottomSea = 0, bottomDeck = 0, brightnessSum = 0, skyLit = 0;
  for (let i = 0; i < show.counts.drones; i++) {
    brightnessSum += frame.brightness[i] * (preview ? show.preview.dim : 1);
    if (frame.brightness[i] * (preview ? show.preview.dim : 1) <= threshold) continue;
    const p = project(frame.positions.subarray(i * 3, i * 3 + 3)); lit++;
    if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1 || p.z < -1 || p.z > 1) clipped++;
    if (p.y < low) { low = p.y; bottomSea = sea(p.x); bottomDeck = deck(p.x); }
    high = Math.max(high, p.y);
    if (p.y > sea(p.x)) skyLit++;
    seaGap = Math.min(seaGap, (p.y - sea(p.x)) / 2);
    deckGap = Math.min(deckGap, (p.y - deck(p.x)) / 2);
  }
  const info = { show: program.id, cue: preview ? 'preview' : frame.cue.id, size: `${width}x${height}`, sec,
    position: [...pose.position], pitchDeg: pose.pitch * 180 / Math.PI, fov: pose.fov, lit, visible: lit - clipped, brightnessSum, skyLit };
  poses.push(info);
  if (pose.position[2] > seaSideZMax + 1e-6) seaSideViolations.push(info);
  const reasons = [];
  if (pose.position[1] < show.camera.seaClearance - 1e-6) reasons.push('below-sea-clearance');
  for (const box of blockers) {
    if (inside(pose.position, box)) reasons.push(`${box.id}-inside`);
    if (crosses(pose.position, program.camera.center, box)) reasons.push(`${box.id}-sightline`);
  }
  if (reasons.length) violations.push({ ...info, reasons });
  if (!info.visible) empty.push({ ...info, reason: lit ? 'lit-offscreen' : brightnessSum > 0 ? 'dim-below-threshold' : 'lights-off' });
  if (!preview && ((program.id === 'countdown' && [30.4, 32.1].some(t => Math.abs(sec - t) < 1e-6)) ||
    (program.id === 'deepsea' && [23.9, 27, 29.6].some(t => Math.abs(sec - t) < 1e-6)))) probes.push({ ...info, reasons });
  return { sec, lit, clipped, clipPct: lit ? clipped / lit * 100 : 0, bottomPct: (1 - low) * 50,
    seaPct: (1 - bottomSea) * 50, deckPct: (1 - bottomDeck) * 50,
    bottomSeaGapPct: (low - bottomSea) * 50, bottomDeckGapPct: (low - bottomDeck) * 50,
    seaGapPct: seaGap * 100, deckGapPct: deckGap * 100, heightPct: (high - low) * 50 };
}
let frames = 0, projections = 0;
for (const program of programs) {
  const rigs = sizes.map(() => createRig({ now: () => stamp }));
  for (const cue of [...program.cues, { id: 'preview', startSec: show.preview.sec[program.id] }]) {
    const preview = cue.id === 'preview', times = new Set([cue.startSec]);
    if (!preview) {
      for (let k = 1; cue.startSec + k * step < cue.endSec; k++) times.add(cue.startSec + k * step);
      times.add(cue.endSec - .001);
      if (cue === program.cues.at(-1)) times.add(cue.endSec);
      for (const t of program.camera.requiredSec ?? []) if (t >= cue.startSec && t < cue.endSec) times.add(t);
      for (const group of program.spin) for (const [t] of group.curve.keys) if (t >= cue.startSec && t < cue.endSec) times.add(t);
    }
    for (const [index, [width, height]] of sizes.entries()) {
      const rig = preview ? createRig({ now: () => stamp }) : rigs[index];
      const all = [...times].sort((a, b) => a - b).map(t => sample(program, t, width, height, rig, preview));
      const samples = all.filter(s => s.lit > 0);
      frames += all.length; projections += samples.reduce((n, s) => n + s.lit, 0);
      assert.ok(samples.length, `${program.id}/${cue.id}: at least one lit frame`);
      for (const s of samples) assert.ok(Object.values(s).every(Number.isFinite), `${program.id}/${cue.id}: finite projection`);
      const min = key => Math.min(...samples.map(s => s[key])), max = key => Math.max(...samples.map(s => s[key]));
      const worst = samples.reduce((a, b) => b.deckGapPct < a.deckGapPct ? b : a);
      rows.push({ show: program.id, cue: cue.id, size: `${width}x${height}`, samples: samples.length,
        clipPct: max('clipPct'), clipped: samples.reduce((n, s) => n + s.clipped, 0), seaGapPct: min('seaGapPct'),
        deckGapPct: min('deckGapPct'), bottomSeaGapPct: min('bottomSeaGapPct'), bottomDeckGapPct: min('bottomDeckGapPct'), heightMinPct: min('heightPct'), heightMaxPct: max('heightPct'),
        worstSec: worst.sec, bottomPct: worst.bottomPct, seaPct: worst.seaPct, deckPct: worst.deckPct });
    }
  }
}
const report = { sizes, threshold, step, frames, projections, blockers, seaSideMargin, seaSideZMax, seaSideViolations, violations, empty, probes, poses, rows };
if (arg('--json')) writeFileSync(arg('--json'), JSON.stringify(report, null, 2) + '\n');
const baseline = arg('--baseline') ? JSON.parse(readFileSync(arg('--baseline'), 'utf8')) : null;
const csv = ['show,cue,size,clip_before_pct,clip_after_pct,sea_gap_before_pct,sea_gap_after_pct,deck_gap_before_pct,deck_gap_after_pct,height_before_min_pct,height_before_max_pct,height_after_min_pct,height_after_max_pct,worst_before_sec,worst_after_sec,bottom_before_pct,bottom_after_pct,sea_before_pct,sea_after_pct,deck_before_pct,deck_after_pct,lowest_sea_gap_before_pct,lowest_sea_gap_after_pct,lowest_deck_gap_before_pct,lowest_deck_gap_after_pct'];
for (const row of rows) {
  const old = baseline?.rows.find(r => r.show === row.show && r.cue === row.cue && r.size === row.size);
  csv.push([row.show, row.cue, row.size, old?.clipPct ?? '', row.clipPct, old?.seaGapPct ?? '', row.seaGapPct,
    old?.deckGapPct ?? '', row.deckGapPct, old?.heightMinPct ?? '', old?.heightMaxPct ?? '', row.heightMinPct, row.heightMaxPct,
    old?.worstSec ?? '', row.worstSec, old?.bottomPct ?? '', row.bottomPct, old?.seaPct ?? '', row.seaPct, old?.deckPct ?? '', row.deckPct,
    old?.bottomSeaGapPct ?? '', row.bottomSeaGapPct, old?.bottomDeckGapPct ?? '', row.bottomDeckGapPct]
    .map(v => typeof v === 'number' ? v.toFixed(3) : v).join(','));
  if (process.argv.includes('--table')) console.log(`${row.show}/${row.cue} ${row.size}: clip ${row.clipPct.toFixed(2)}%, sea/deck gap ${row.seaGapPct.toFixed(2)}/${row.deckGapPct.toFixed(2)}%, height ${row.heightMinPct.toFixed(2)}..${row.heightMaxPct.toFixed(2)}% @${row.worstSec.toFixed(3)}s`);
}
if (arg('--csv')) writeFileSync(arg('--csv'), csv.join('\n') + '\n');
const clipped = rows.filter(r => r.clipped), overlaps = rows.filter(r => r.deckGapPct < 0);
console.log(`Sea side: ${seaSideViolations.length}/${frames} frames exceed z ${seaSideZMax} m (${seaSideMargin} m before beachfront.zMin).`);
console.log(`Framing: ${rows.length} cases, ${frames} frames, ${projections} lit projections; ${rows.length - clipped.length} passed, ${clipped.length} failed (clipping must be zero).`);
console.log(`Deck overlap: ${overlaps.length} cases (ground/takeoff included); minimum sea/deck gap ${Math.min(...rows.map(r => r.seaGapPct)).toFixed(2)}/${Math.min(...rows.map(r => r.deckGapPct)).toFixed(2)}% of screen height.`);
console.log(`Occlusion: ${violations.length}/${frames} frames failed; sea ${violations.filter(v => v.reasons.includes('below-sea-clearance')).length}, beachfront inside/sightline ${violations.filter(v => v.reasons.includes('beachfront-inside')).length}/${violations.filter(v => v.reasons.includes('beachfront-sightline')).length}, city inside/sightline ${violations.filter(v => v.reasons.includes('city-inside')).length}/${violations.filter(v => v.reasons.includes('city-sightline')).length}.`);
console.log(`Empty screen: ${empty.length} frames; lights off ${empty.filter(v => v.reason === 'lights-off').length}, dim ${empty.filter(v => v.reason === 'dim-below-threshold').length}, lit offscreen ${empty.filter(v => v.reason === 'lit-offscreen').length}.`);
for (const v of violations.slice(0, 8)) console.error(`OCCLUDED ${v.show}/${v.cue} ${v.size} @${v.sec.toFixed(3)}s: ${v.reasons.join(', ')}; camera ${v.position.map(n => n.toFixed(2)).join(', ')}`);
for (const p of probes) console.log(`PROBE ${p.show} ${p.size} @${p.sec.toFixed(1)}s: camera ${p.position.map(n => n.toFixed(2)).join(', ')}; pitch ${p.pitchDeg.toFixed(2)} deg, FOV ${p.fov.toFixed(2)} deg; lit/visible/sky ${p.lit}/${p.visible}/${p.skyLit}, brightness ${p.brightnessSum.toFixed(6)}; ${p.reasons.join(', ') || 'clear'}`);
for (const r of clipped) console.error(`FAIL ${r.show}/${r.cue} ${r.size}: ${r.clipPct.toFixed(3)}% clipped`);
assert.equal(seaSideViolations.length, 0, `All cameras must stay at z <= ${seaSideZMax} m; first failure: ${JSON.stringify(seaSideViolations[0])}`);
const skyLost = poses.filter(p => p.size === '375x812' && p.lit > 0 && p.skyLit === 0 &&
  ((p.show === 'countdown' && p.sec >= 25 && p.sec <= 32) || (p.show === 'deepsea' && p.sec >= 20 && p.sec <= 32)));
assert.equal(skyLost.length, 0, 'Problematic portrait intervals must retain some lit drones against the sky');
process.exitCode = clipped.length || violations.length || empty.some(v => v.reason === 'lit-offscreen') ? 1 : 0;
