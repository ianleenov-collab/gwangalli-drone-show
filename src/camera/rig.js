// Camera state belongs to the viewer, never to evaluateShow. Time here is real milliseconds.
import { show } from '../config/show.js';
import { cueIndexAt } from '../show/score.js';
import { evaluateShow, allocFrame } from '../show/evaluate.js';
import { easeInOut } from '../show/math.js';
import { GUST } from '../interaction/gust.js';

const rad = d => d * Math.PI / 180;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const cam = show.camera;
const formationYaw = rad(cam.formationYawDeg);
const beachFov = aspect => aspect >= 1 ? 58 : 70;
// Legacy distance demand only: preserve the old fit and already-safe wide-screen poses.
// The displayed orbit below stays before the blocks instead of flying over them.
const beachfront = show.world.beachfront, buildingFront = beachfront.zMin - beachfront.dMax / 2;
const buildingTop = beachfront.hMin + (beachfront.hMax - beachfront.hMin) * 1.25 + 20;
function legacyFormationPitch(center, distance) {
  const low = Math.asin(clamp((cam.formationEye - center[1]) / distance, -1, 1));
  const lowZ = center[2] + distance * Math.cos(low) * Math.cos(formationYaw);
  const u = clamp((lowZ - (buildingFront - 65)) / 45, 0, 1), blend = u * u * (3 - 2 * u);
  const high = Math.max(rad(14), Math.atan2((buildingTop - center[1]) * Math.cos(formationYaw), buildingFront - center[2]));
  return low + (high - low) * blend;
}
// Stay 65 m before the nearest building face (15 m half-depth + 65 m = 80 m from zMin).
const seaSideZMax = beachfront.zMin - beachfront.dMax / 2 - 65;
function formationOrbit(center, distance, slide = 0) {
  const pitch = Math.asin(clamp((cam.formationEye - center[1]) / distance, -1, 1));
  const lowZ = center[2] + distance * Math.cos(pitch) * Math.cos(formationYaw);
  if (lowZ <= buildingFront - 65) return { distance, pitch, yaw: formationYaw };
  // Raise the eye first, gradually, only to 35 m below the formation center. Higher eyes put the whole show over water.
  const u = clamp((lowZ - (buildingFront - 65)) / 180, 0, 1), blend = u * u * (3 - 2 * u);
  const eye = cam.formationEye + (center[1] - 35 - cam.formationEye) * blend;
  const z = Math.min(lowZ, seaSideZMax) - center[2];
  // Once height and a wider lens are insufficient, gain range along the shore, never toward the blocks.
  // Use only the minimum extra range needed at the lens limit; position and gaze remain continuous.
  const r = z / Math.cos(formationYaw) + slide;
  const yaw = -Math.acos(clamp(z / r, -1, 1)), dy = eye - center[1];
  return { distance: Math.hypot(r, dy), pitch: Math.atan2(dy, r), yaw };
}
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
    visit(x * cy - z * sy, y * cp - along * sp, along * cp + y * sp, n / 3);
  }
}
const fovOf = tanV => 2 * Math.atan(tanV) * 180 / Math.PI;
// Keep the old distance demand for safe wide-screen poses; fit the actual sea-side orbit. Portrait keeps its 70 deg beach base;
// wide screens use 58 deg. The orbit fit keeps the full gust padding at either eye height.
function fitEnvelope({ center, audienceDistance, audiencePitch }, env, aspect) {
  const tanV = Math.tan(rad(30)), tanH = tanV * Math.max(.1, aspect);
  let distance = Math.max(100, Math.abs(center[1] - cam.formationEye) + 1);
  for (let k = 0; k < 12; k++) {
    let next = distance;
    projectedEnvelope(center, env, formationYaw, legacyFormationPitch(center, distance), (x, y, z) => {
      next = Math.max(next, pad(x) / tanH + z, pad(y) / tanV + z);
    });
    if (next <= distance + .001) break;
    distance = Math.min(next, 900);
  }
  const wide = (yaw, pitch, dist, base) => {
    let t = Math.tan(rad(base) / 2);
    projectedEnvelope(center, env, yaw, pitch, (x, y, z) => {
      const depth = Math.max(1, dist - z);
      t = Math.max(t, pad(y) / depth, pad(x) / (depth * Math.max(.1, aspect)));
    });
    return fovOf(t);
  };
  let slide = 0, orbit = formationOrbit(center, distance);
  const lens = () => wide(orbit.yaw, orbit.pitch, orbit.distance, 60);
  if (lens() > 98) {
    // At the height limit, use up to 98 vertical degrees before adding only the lateral range still needed.
    let lo = 0, hi = distance;
    do { orbit = formationOrbit(center, distance, hi); if (lens() <= 98) break; hi *= 2; } while (hi < 1e6);
    for (let k = 0; k < 28; k++) {
      const mid = (lo + hi) / 2; orbit = formationOrbit(center, distance, mid);
      if (lens() > 98) lo = mid; else hi = mid;
    }
    slide = hi; orbit = formationOrbit(center, distance, slide);
  }
  return { distance, slide, fovF: lens(), fovB: wide(0, audiencePitch, audienceDistance, beachFov(aspect)) };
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
        for (const key of ['distance', 'slide', 'fovF', 'fovB']) out[key] = Math.max(fit[key], raw[j - 1]?.[key] ?? 0, raw[j + 1]?.[key] ?? 0);
        return out;
      });
    }));
  }
  return fits;
}
// Automatic framing: previous cue's fit eased into the current cue's fit, a pure function of show time.
const fitOut = { distance: 0, slide: 0, fovF: 0, fovB: 0 };
function fitAt(program, sec, aspect) {
  const fits = programFits(program, aspect), ci = cueIndexAt(program, sec), cue = program.cues[ci], now = fits[ci], before = fits[Math.max(0, ci - 1)];
  const s = sec - cue.startSec, k = easeInOut(s / blendSec(cue));
  for (const key of ['distance', 'slide', 'fovF', 'fovB']) fitOut[key] = before[key] + (now[key] - before[key]) * k;
  // In-flight floor: the blend may lag the drones of a move; never frame less than the drones lit now.
  const nodes = programCache(program).nodeFits.get(aspect)[ci], last = nodes.at(-1);
  if (s < last.t) {
    const j = Math.min(nodes.length - 2, Math.floor(s / NODE_SEC)), a = nodes[j], b = nodes[j + 1], u = (s - a.t) / ((b.t - a.t) || 1);
    const w = easeInOut(s / FLOOR_IN) * (1 - easeInOut((s - (last.t - FLOOR_OUT)) / FLOOR_OUT));
    for (const key of ['distance', 'slide', 'fovF', 'fovB']) {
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
  if (view === 'beachFront') return { view, yaw: 0, pitch: -audiencePitch, distance: audienceDistance, fov: beachFov(aspect), fitFov: fit.fovB };
  const orbit = formationOrbit(program.camera.center, fit.distance, fit.slide);
  return { view: 'formationOblique', ...orbit, fov: 60, fitFov: fit.fovF };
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
  // The same hard boundary also applies to selected/dragged views and cameraPose callers.
  if (out.position[2] > seaSideZMax) {
    out.position[2] = seaSideZMax;
    const [x, y, z] = out.position.map((v, k) => v - center[k]);
    out.yaw = Math.atan2(x, z); out.pitch = -Math.atan2(y, Math.hypot(x, z));
  }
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
    blend = hasPose && !reducedMotion ? { from: copyPose(displayed, allocCameraPose()), start: now(), automatic: manual === null } : null;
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
        // Preserve the old orbit handover where it already stayed on the sea side.
        // Near the boundary use the straight path between safe endpoints instead.
        if (!manual && blend.automatic && Math.max(from.position[2], target.position[2]) < seaSideZMax - 1e-6) {
          const center = program.camera.center;
          const a = from.position.map((v, k) => v - center[k]), b = target.position.map((v, k) => v - center[k]);
          const da = Math.hypot(...a), db = Math.hypot(...b), distance = da + (db - da) * u;
          const ya = Math.atan2(a[0], a[2]), yb = Math.atan2(b[0], b[2]);
          const yaw = ya + Math.atan2(Math.sin(yb - ya), Math.cos(yb - ya)) * u;
          const pa = Math.asin(clamp(a[1] / da, -1, 1)), pb = Math.asin(clamp(b[1] / db, -1, 1));
          const pitch = Math.max(pa + (pb - pa) * u, legacyFormationPitch(center, distance)), r = distance * Math.cos(pitch);
          out.position[0] = center[0] + r * Math.sin(yaw);
          out.position[1] = center[1] + distance * Math.sin(pitch);
          out.position[2] = center[2] + r * Math.cos(yaw);
          out.yaw = yaw; out.pitch = -pitch;
        }
        if (t === 1) blend = null;
      } else copyPose(target, out);
      // In the sea-side handover, keep aiming at the formation while moving along the straight, safe path.
      if (blend && !manual && blend.automatic && Math.max(blend.from.position[2], target.position[2]) >= seaSideZMax - 1e-6) {
        const center = program.camera.center, [x, y, z] = out.position.map((v, k) => v - center[k]);
        out.yaw = Math.atan2(x, z); out.pitch = -Math.atan2(y, Math.hypot(x, z));
        // The intermediate gaze differs from both endpoint fits. Frame the unmodified lit drones here too.
        let tanV = Math.tan(rad(out.fov) / 2);
        projectedEnvelope(out.position, frame.positions, out.yaw, -out.pitch, (x, y, z, i) => {
          if (frame.brightness[i] <= .01) return;
          const depth = Math.max(1, -z);
          tanV = Math.max(tanV, pad(y) / depth, pad(x) / (depth * Math.max(.1, aspect)));
        });
        out.fov = fovOf(tanV);
      }
      hasPose = true; copyPose(out, displayed); return out;
    },
  };
  return rig;
}
