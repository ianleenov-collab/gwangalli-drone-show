// Camera state belongs to the viewer, never to evaluateShow. Time here is real milliseconds.
import { show } from '../config/show.js';
import { cueIndexAt } from '../show/score.js';
import { evaluateShow, allocFrame } from '../show/evaluate.js';
import { easeInOut } from '../show/math.js';
import { GUST } from '../interaction/gust.js';

const rad = d => d * Math.PI / 180;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const cam = show.camera;
const formationYaw = rad(cam.formationYawDeg), formationPitch = rad(cam.formationPitchDeg);
// Screen room around lit drones: 12% of the extent, but never less than the tap gust clamp (GUST.maxOffset m),
// so a gusted drone stays in frame. Live gust offsets are never fed into the fit.
const pad = v => Math.max(Math.abs(v) * 1.12, Math.abs(v) + GUST.maxOffset);
// The camera eases from the previous cue's fit over this long (fitAt); a staggered move is framed by its
// leading drones, which arrive after (1 - spread) of the move.
const blendSec = cue => Math.max(cue.moveSec * (cue.stagger ? 1 - cue.stagger.spread : 1), 1.2);
// In-flight window of a cue: fitAt never frames less than the drones lit at that second (nodes every NODE_SEC),
// fading that floor in over the first FLOOR_IN s and out over FLOOR_OUT s after the move and blend are done.
const NODE_SEC = .1, FLOOR_IN = .2, FLOOR_OUT = .3;
const floorEnd = cue => Math.min(cue.endSec - cue.startSec - 1e-3, Math.max(cue.moveSec, blendSec(cue)) + FLOOR_OUT);
// Sample seconds of a cue. Default: 9 evenly spaced. A program may ask for a step plus required seconds
// (program.camera.sampleStepSec, program.camera.requiredSec: motion extremes, events).
function cueSampleTimes(program, cue) {
  const step = program.camera.sampleStepSec, end = cue.endSec - 1e-3;
  if (!step) return Array.from({ length: 9 }, (_, k) => cue.startSec + (end - cue.startSec) * k / 8);
  const times = [];
  for (let t = cue.startSec; t < end; t += step) times.push(t);
  times.push(end);
  for (const t of program.camera.requiredSec ?? []) if (t >= cue.startSec && t < cue.endSec) times.push(t);
  return times;
}
// 64 fixed directions: a node keeps only its lit drones that are extreme along one of them (hull approximation).
const DIRS = Array.from({ length: 64 }, (_, k) => {
  const y = 1 - 2 * (k + .5) / 64, r = Math.sqrt(1 - y * y), a = k * Math.PI * (3 - Math.sqrt(5));
  return [r * Math.cos(a), y, r * Math.sin(a)];
});
function extremes(frame, n) {
  const best = new Int32Array(DIRS.length).fill(-1), score = new Float64Array(DIRS.length).fill(-Infinity), p = frame.positions;
  for (let i = 0; i < n; i++) if (frame.brightness[i] > .01) for (let d = 0; d < DIRS.length; d++) {
    const v = p[3 * i] * DIRS[d][0] + p[3 * i + 1] * DIRS[d][1] + p[3 * i + 2] * DIRS[d][2];
    if (v > score[d]) { score[d] = v; best[d] = i; }
  }
  const out = [];
  for (const i of new Set(best)) if (i >= 0) out.push(p[3 * i], p[3 * i + 1], p[3 * i + 2]);
  return out;
}
// Per-cue envelope: lit drones sampled across each cue (spins and motion included), flat xyz in meters,
// plus per-cue in-flight nodes { t, env }.
function cueEnvelopes(program) {
  const frame = allocFrame(), n = show.counts.drones;
  const base = program.cues.map(cue => {
    const pts = [];
    for (const t of cueSampleTimes(program, cue)) {
      evaluateShow(program, t, frame);
      for (let i = 0; i < n; i++) if (frame.brightness[i] > .01) pts.push(frame.positions[i * 3], frame.positions[i * 3 + 1], frame.positions[i * 3 + 2]);
    }
    return pts;
  });
  const nodes = program.cues.map(cue => {
    const list = [], end = floorEnd(cue);
    for (let k = 0; ; k++) {
      const t = Math.min(k * NODE_SEC, end);
      evaluateShow(program, cue.startSec + t, frame); list.push({ t, env: extremes(frame, n) });
      if (t >= end) break;
    }
    return list;
  });
  // A cue followed by an instant (moveSec 0) cue also frames it, so the camera is already wide when it lights up.
  return { cues: base.map((pts, i) => program.cues[i + 1]?.moveSec === 0 ? pts.concat(base[i + 1]) : pts), nodes };
}
// Two-level cache: program, then aspect. Filling one program's entry never touches another's.
const caches = new WeakMap();
function programCache(program) {
  let c = caches.get(program);
  if (!c) {
    const center = program.camera.center, audienceDistance = Math.hypot(center[1] - show.audience.eye, show.audience.z - center[2]);
    c = { center, audienceDistance, audiencePitch: Math.asin((show.audience.eye - center[1]) / audienceDistance), envelopes: null, fits: new Map(), nodeFits: new Map() };
    caches.set(program, c);
  }
  return c;
}

export function allocCameraPose() {
  return { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 75, minHFov: 0 };
}
function copyPose(from, to) {
  to.position.splice(0, 3, ...from.position);
  for (const k of ['yaw', 'pitch', 'fov', 'minHFov']) to[k] = from[k];
  return to;
}
function projectedEnvelope(center, env, yaw, pitch, visit) {
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
  for (let n = 0; n < env.length; n += 3) {
    const x = env[n] - center[0], y = env[n + 1] - center[1], z = env[n + 2] - center[2];
    const along = x * sy + z * cy;
    visit(x * cy - z * sy, y * cp - along * sp, along * cp + y * sp);
  }
}
const fovOf = tanV => 2 * Math.atan(tanV) * 180 / Math.PI;
// Fit of one envelope: orbit distance at the default angles (60 deg FOV), plus the FOV that
// frames it from that distance (formation) or from the audience eye (beach, base 70 deg).
function fitEnvelope({ center, audienceDistance, audiencePitch }, env, aspect) {
  const tanV = Math.tan(rad(30)), tanH = tanV * Math.max(.1, aspect);
  let distance = 60;
  projectedEnvelope(center, env, formationYaw, formationPitch, (x, y, z) => {
    distance = Math.max(distance, pad(x) / tanH + z, pad(y) / tanV + z);
  });
  distance = clamp(distance, 60, 900);
  const wide = (yaw, pitch, dist, base) => {
    let t = Math.tan(rad(base) / 2);
    projectedEnvelope(center, env, yaw, pitch, (x, y, z) => {
      const depth = Math.max(1, dist - z);
      t = Math.max(t, pad(y) / depth, pad(x) / (depth * Math.max(.1, aspect)));
    });
    return fovOf(t);
  };
  return { distance, fovF: wide(formationYaw, formationPitch, distance, 60), fovB: wide(0, audiencePitch, audienceDistance, 70) };
}
export function programFits(program, aspect) {
  const c = programCache(program);
  let fits = c.fits.get(aspect);
  if (!fits) {
    if (c.fits.size > 8) { c.fits.clear(); c.nodeFits.clear(); }
    c.envelopes ??= cueEnvelopes(program);
    fits = c.envelopes.cues.map(env => fitEnvelope(c, env, aspect)); c.fits.set(aspect, fits);
    // Each node takes the max of itself and its neighbours, so the linear blend between two nodes covers both.
    c.nodeFits.set(aspect, c.envelopes.nodes.map(list => {
      const raw = list.map(node => fitEnvelope(c, node.env, aspect));
      return raw.map((fit, j) => {
        const out = { t: list[j].t };
        for (const key of ['distance', 'fovF', 'fovB']) out[key] = Math.max(fit[key], raw[j - 1]?.[key] ?? 0, raw[j + 1]?.[key] ?? 0);
        return out;
      });
    }));
  }
  return fits;
}
// Automatic framing: previous cue's fit eased into the current cue's fit, a pure function of show time.
const fitOut = { distance: 0, fovF: 0, fovB: 0 };
function fitAt(program, sec, aspect) {
  const fits = programFits(program, aspect), ci = cueIndexAt(program, sec), cue = program.cues[ci], now = fits[ci], before = fits[Math.max(0, ci - 1)];
  const s = sec - cue.startSec, k = easeInOut(s / blendSec(cue));
  for (const key of ['distance', 'fovF', 'fovB']) fitOut[key] = before[key] + (now[key] - before[key]) * k;
  // In-flight floor: the blend may lag the drones of a move; never frame less than the drones lit now.
  const nodes = programCache(program).nodeFits.get(aspect)[ci], last = nodes.at(-1);
  if (s < last.t) {
    const j = Math.min(nodes.length - 2, Math.floor(s / NODE_SEC)), a = nodes[j], b = nodes[j + 1], u = (s - a.t) / ((b.t - a.t) || 1);
    const w = easeInOut(s / FLOOR_IN) * (1 - easeInOut((s - (last.t - FLOOR_OUT)) / FLOOR_OUT));
    for (const key of ['distance', 'fovF', 'fovB']) {
      const floor = a[key] + (b[key] - a[key]) * u;
      if (floor > fitOut[key]) fitOut[key] += (floor - fitOut[key]) * w;
    }
  }
  return fitOut;
}
export function formationDistance(program, aspect, sec = 12) { return fitAt(program, sec, aspect).distance; }
function defaults(program, view, aspect, sec = 12) {
  const fit = fitAt(program, sec, aspect), { audienceDistance, audiencePitch } = programCache(program);
  // Beach: eye fixed at the audience, gaze toward the formation center (pitch up is positive).
  if (view === 'beachFront') return { view, yaw: 0, pitch: -audiencePitch, distance: audienceDistance, fov: 70, fitFov: fit.fovB };
  return { view: 'formationOblique', yaw: formationYaw, pitch: formationPitch, distance: fit.distance, fov: 60, fitFov: fit.fovF };
}
// Lowest orbit pitch: the camera stays seaClearance above the water.
const orbitMinPitch = (center, distance) => Math.max(rad(cam.orbitPitchMinDeg), Math.asin(clamp((cam.seaClearance - center[1]) / distance, -1, 1)));
const scriptView = frame => frame.cameraPreset === 'beachFront' ? 'beachFront' : 'formationOblique';
function poseFor(program, state, out, fit = false) {
  const center = program.camera.center;
  out.minHFov = 0;
  if (state.view === 'beachFront') {
    out.position[0] = show.audience.x; out.position[1] = show.audience.eye; out.position[2] = show.audience.z;
    out.yaw = state.yaw; out.pitch = state.pitch;
  } else {
    const pitch = state.pitch, r = state.distance * Math.cos(pitch);
    out.position[0] = center[0] + r * Math.sin(state.yaw);
    out.position[1] = center[1] + state.distance * Math.sin(pitch);
    out.position[2] = center[2] + r * Math.cos(state.yaw);
    out.yaw = state.yaw; out.pitch = -pitch;
  }
  out.fov = fit ? state.fitFov : state.fov;
  return out;
}
export function cameraPose(preset, frame, look = { yaw: 0, pitch: 0 }, aspect = 1, out = allocCameraPose()) {
  const state = defaults(frame.program, scriptView({ cameraPreset: preset }), aspect, frame.sec);
  state.yaw += look.yaw; state.pitch += look.pitch;
  return poseFor(frame.program, state, out, true);
}

export function createRig({ now = () => performance.now(), reducedMotion = false } = {}) {
  let manual = null, lastFrame = null, aspect = 1, lastKey = null, blend = null, hasPose = false;
  const displayed = allocCameraPose(), target = allocCameraPose();
  function startBlend() {
    blend = hasPose && !reducedMotion ? { from: copyPose(displayed, allocCameraPose()), start: now() } : null;
  }
  // Input during a view blend adopts the DISPLAYED pose, so nothing jumps:
  // orbit views keep the displayed position (distance/yaw/pitch derived from it) and accept a gaze
  // correction toward the formation center, which the restarted blend smooths over 0.6 s.
  function takeControl() {
    if (manual || !lastFrame) return;
    manual = defaults(lastFrame.program, scriptView(lastFrame), aspect, lastFrame.sec);
    const moving = blend !== null;
    if (hasPose) {
      manual.fov = displayed.fov;
      if (manual.view === 'beachFront') {
        manual.yaw = displayed.yaw; manual.pitch = displayed.pitch;
      } else {
        const [x, y, z] = displayed.position.map((v, i) => v - lastFrame.program.camera.center[i]);
        // An adopted pose closer than 60 m keeps its distance as the floor.
        manual.distance = clamp(Math.hypot(x, y, z), 1, 900);
        manual.minDistance = Math.min(60, manual.distance);
        manual.yaw = Math.atan2(x, z);
        manual.pitch = Math.asin(clamp(y / manual.distance, -1, 1));
      }
      constrain();
    }
    if (moving) startBlend(); else blend = null;
    lastKey = 'manual';
  }
  function constrain() {
    if (manual.view === 'beachFront') {
      manual.pitch = clamp(manual.pitch, rad(cam.beachPitchMinDeg), rad(cam.beachPitchMaxDeg));
    } else {
      manual.distance = clamp(manual.distance, manual.minDistance ?? 60, 900);
      manual.pitch = clamp(manual.pitch, orbitMinPitch(lastFrame.program.camera.center, manual.distance), rad(cam.orbitPitchMaxDeg));
    }
  }
  const rig = {
    get state() { return manual ? { ...manual } : null; },
    get automatic() { return manual === null; },
    get view() { return manual?.view || (lastFrame ? scriptView(lastFrame) : null); },
    get blending() { return blend !== null; },
    select(view) {
      if (!['beachFront', 'formationOblique'].includes(view) || !lastFrame) return false;
      startBlend(); manual = defaults(lastFrame.program, view, aspect, lastFrame.sec);
      manual.fov = manual.fitFov;
      lastKey = 'manual'; return true;
    },
    recommend() { startBlend(); manual = null; lastKey = lastFrame ? scriptView(lastFrame) : null; },
    // prefers-reduced-motion changed while viewing: later view changes cut instantly (or blend again); a running blend ends now.
    setReducedMotion(on) { reducedMotion = !!on; if (reducedMotion) blend = null; },
    // Program switch: drop manual control, any blend and the last frame; the next frame cuts in cleanly.
    reset() { manual = null; blend = null; lastKey = null; lastFrame = null; hasPose = false; },
    rotate(dx, dy) {
      takeControl(); if (!manual) return;
      manual.yaw -= dx * show.camera.dragSensitivity;
      manual.pitch += dy * show.camera.dragSensitivity;
      constrain();
    },
    // Positive normalized delta zooms out; wheel, pinch and buttons share this path.
    zoom(delta) {
      if (!Number.isFinite(delta) || delta === 0) return false;
      takeControl(); if (!manual) return false;
      const key = manual.view === 'beachFront' ? 'fov' : 'distance';
      const before = manual[key];
      const factor = Math.exp(clamp(delta, -4, 4));
      // A wide automatic beach fit (portrait) may exceed the maximum; zooming never widens it further.
      if (key === 'fov') manual.fov = clamp(manual.fov * factor, cam.beachFovMin, Math.max(cam.beachFovMax, before));
      else manual.distance *= factor;
      constrain();
      return manual[key] !== before;
    },
    update(frame, nextAspect, out = allocCameraPose(), stamp = now()) {
      lastFrame = frame;
      const program = frame.program;
      if (manual && aspect !== nextAspect) {
        const next = fitAt(program, frame.sec, nextAspect), fovB = next.fovB, fovF = next.fovF, nd = next.distance, od = fitAt(program, frame.sec, aspect).distance;
        if (manual.view === 'formationOblique') manual.distance = clamp(manual.distance * nd / od, manual.minDistance ?? 60, 900);
        manual.fov = manual.view === 'beachFront' ? fovB : fovF;
        constrain();
      }
      aspect = nextAspect;
      const key = manual ? 'manual' : scriptView(frame);
      if (lastKey !== null && key !== lastKey) startBlend();
      lastKey = key;
      poseFor(program, manual || defaults(program, key, aspect, frame.sec), target, !manual);
      if (blend) {
        const t = clamp((stamp - blend.start) / 600, 0, 1), u = t * t * (3 - 2 * t), from = blend.from;
        for (let k = 0; k < 3; k++) out.position[k] = from.position[k] + (target.position[k] - from.position[k]) * u;
        const turn = Math.atan2(Math.sin(target.yaw - from.yaw), Math.cos(target.yaw - from.yaw));
        out.yaw = from.yaw + turn * u; out.pitch = from.pitch + (target.pitch - from.pitch) * u;
        out.fov = from.fov + (target.fov - from.fov) * u; out.minHFov = 0;
        if (t === 1) blend = null;
      } else copyPose(target, out);
      hasPose = true; copyPose(out, displayed); return out;
    },
  };
  return rig;
}
