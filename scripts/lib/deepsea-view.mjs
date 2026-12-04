// Historical fixed-camera helpers for joint-motion comparisons (no three.js). Runtime framing is checked by check-framing.mjs:
// formationOblique = orbit at yaw -15 deg, pitch 14 deg, 60 deg FOV, distance fitted with a 1.12 margin;
// beachFront = audience eye (0, 4, 260) looking at the formation centre, 70 deg base FOV widened to fit.
import { show } from '../../src/config/show.js';
import { evaluateShow, allocFrame } from '../../src/show/evaluate.js';

const rad = d => d * Math.PI / 180, CENTER = [0, 95, 0];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(...a); return a.map(v => v / l); };
const EYE = [show.audience.x, show.audience.eye, show.audience.z];
const audienceDistance = Math.hypot(CENTER[1] - EYE[1], EYE[2] - CENTER[2]), audiencePitch = Math.asin((EYE[1] - CENTER[1]) / audienceDistance);
const fYaw = rad(show.camera.formationYawDeg), fPitch = rad(14); // historical joint-motion reference camera
function projected(env, yaw, pitch, visit) {
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
  for (let n = 0; n < env.length; n += 3) {
    const x = env[n] - CENTER[0], y = env[n + 1] - CENTER[1], z = env[n + 2] - CENTER[2], along = x * sy + z * cy;
    visit(x * cy - z * sy, y * cp - along * sp, along * cp + y * sp);
  }
}
// Fitted cameras for an envelope (flat xyz) at an aspect (width / height).
export function fitCameras(env, aspect) {
  const tanV = Math.tan(rad(30)), tanH = tanV * aspect;
  let distance = 60;
  projected(env, fYaw, fPitch, (x, y, z) => { distance = Math.max(distance, Math.abs(x) * 1.12 / tanH + z, Math.abs(y) * 1.12 / tanV + z); });
  distance = Math.min(900, Math.max(60, distance));
  const wide = (yaw, pitch, dist, base) => {
    let t = Math.tan(rad(base) / 2);
    projected(env, yaw, pitch, (x, y, z) => { const depth = Math.max(1, dist - z); t = Math.max(t, Math.abs(y) * 1.12 / depth, Math.abs(x) * 1.12 / (depth * aspect)); });
    return 2 * Math.atan(t);
  };
  const cp = Math.cos(fPitch), oblique = { eye: [CENTER[0] + distance * cp * Math.sin(fYaw), CENTER[1] + distance * Math.sin(fPitch), CENTER[2] + distance * cp * Math.cos(fYaw)], vfov: wide(fYaw, fPitch, distance, 60), distance };
  const beach = { eye: EYE, vfov: wide(0, audiencePitch, audienceDistance, 70) };
  return { formationOblique: oblique, beachFront: beach };
}
// Perspective projection into a W x H image; null behind the camera.
export function projector({ eye, vfov }, W, H, target = CENTER) {
  const f = norm(sub(target, eye)), r = norm(cross(f, [0, 1, 0])), u = cross(r, f), tanV = Math.tan(vfov / 2), tanH = tanV * W / H;
  const focus = Math.hypot(...sub(target, eye));
  return (x, y, z) => {
    const d = [x - eye[0], y - eye[1], z - eye[2]], depth = dot(d, f); if (depth < 1) return null;
    return { x: W / 2 + dot(d, r) / depth / tanH * W / 2, y: H / 2 - dot(d, u) / depth / tanV * H / 2, depth, focus, pxPerM: H / 2 / (depth * tanV) };
  };
}
// Lit-drone envelope of each cue (every 0.25 s and the cue end). swim also frames breachRise (widened before 27 s).
export function cueEnvelopes(program) {
  const frame = allocFrame(), n = show.counts.drones;
  const base = program.cues.map(cue => {
    const pts = [];
    const times = [];
    for (let t = cue.startSec; t < cue.endSec - 1e-3; t += .25) times.push(t);
    times.push(cue.endSec - 1e-3);
    for (const t of times) {
      evaluateShow(program, t, frame);
      for (let i = 0; i < n; i++) if (frame.brightness[i] > .01) pts.push(frame.positions[3 * i], frame.positions[3 * i + 1], frame.positions[3 * i + 2]);
    }
    return pts;
  });
  return base.map((pts, i) => program.cues[i].id === 'swim' ? pts.concat(base[i + 1]) : pts);
}
