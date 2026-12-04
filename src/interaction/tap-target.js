// Turns a screen tap into a world-space tap plane for the gust.
// The plane is parallel to the camera (normal = camera forward) and is frozen when the tap happens.
import * as THREE from 'three';
import { GUST } from './gust.js';

const ray = new THREE.Vector3(), eye = new THREE.Vector3(), fwd = new THREE.Vector3(), tmp = new THREE.Vector3();

// Lit, airborne drones within R of `origin` in the plane with normal `n`.
export function dronesInReach(origin, n, positions, brightness, count, radius = GUST.radius) {
  let found = 0;
  for (let i = 0; i < count; i++) {
    const j = i * 3, y = positions[j + 1];
    if (y < GUST.minHeight || !(brightness[i] > GUST.minBrightness)) continue;
    const dx = positions[j] - origin[0], dy = y - origin[1], dz = positions[j + 2] - origin[2], along = dx * n[0] + dy * n[1] + dz * n[2];
    if (Math.hypot(dx - along * n[0], dy - along * n[1], dz - along * n[2]) < radius) found++;
  }
  return found;
}

function planeHit(eyePos, dir, n, through, out) {
  const denom = dir.x * n[0] + dir.y * n[1] + dir.z * n[2];
  if (!(denom > 1e-6)) return false;
  const t = ((through[0] - eyePos.x) * n[0] + (through[1] - eyePos.y) * n[1] + (through[2] - eyePos.z) * n[2]) / denom;
  if (!Number.isFinite(t) || t <= 0) return false;
  out[0] = eyePos.x + dir.x * t; out[1] = eyePos.y + dir.y * t; out[2] = eyePos.z + dir.z * t;
  return Number.isFinite(out[0] + out[1] + out[2]);
}

/**
 * camera: THREE.PerspectiveCamera as last rendered; rect: canvas.getBoundingClientRect().
 * positions/brightness: the evaluated (base) frame; center: program formation centre.
 * Returns { origin, normal } or null when the tap should be ignored.
 */
export function resolveTap({ camera, rect, clientX, clientY, positions, brightness, count, center, nearPx = 40 }) {
  if (!(rect.width > 0 && rect.height > 0)) return null;
  const ndcX = (clientX - rect.left) / rect.width * 2 - 1, ndcY = -((clientY - rect.top) / rect.height * 2 - 1);
  if (!Number.isFinite(ndcX + ndcY)) return null;
  eye.setFromMatrixPosition(camera.matrixWorld);
  ray.set(ndcX, ndcY, .5).unproject(camera).sub(eye).normalize();
  fwd.set(0, 0, -1).transformDirection(camera.matrixWorld);
  const normal = [fwd.x, fwd.y, fwd.z], origin = [0, 0, 0];
  // Formation bounds of lit drones, grown by R.
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    if (!(brightness[i] > GUST.minBrightness)) continue;
    for (let a = 0; a < 3; a++) { const v = positions[i * 3 + a]; if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; }
  }
  if (!Number.isFinite(lo[0])) return null;
  const R = GUST.radius;
  if (planeHit(eye, ray, normal, center, origin) &&
      origin.every((v, a) => v >= lo[a] - R && v <= hi[a] + R) &&
      dronesInReach(origin, normal, positions, brightness, count)) return { origin, normal };
  // Retry once: the nearest lit drone whose projection is within nearPx CSS px of the tap.
  let best = -1, bestPx = nearPx;
  const px = clientX - rect.left, py = clientY - rect.top;
  for (let i = 0; i < count; i++) {
    const j = i * 3;
    if (positions[j + 1] < GUST.minHeight || !(brightness[i] > GUST.minBrightness)) continue;
    tmp.set(positions[j], positions[j + 1], positions[j + 2]).project(camera);
    if (!(tmp.z > -1 && tmp.z < 1)) continue;
    const d = Math.hypot((tmp.x + 1) / 2 * rect.width - px, (1 - tmp.y) / 2 * rect.height - py);
    if (d < bestPx) { bestPx = d; best = i; }
  }
  if (best < 0) return null;
  const through = [positions[best * 3], positions[best * 3 + 1], positions[best * 3 + 2]];
  if (!planeHit(eye, ray, normal, through, origin)) return null;
  return { origin, normal };
}

/**
 * Wires taps to the gust. getFrame returns the last evaluated frame (base positions, never composed).
 * tapAt takes client coordinates; tapCenter taps the middle of the canvas (for a future keyboard button).
 */
export function createGustControl({
  gust, canvas, camera, getFrame, now = () => performance.now(), onChange = () => {}, onGust = () => {},
  vibrate = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function' ? ms => navigator.vibrate(ms) : () => {},
}) {
  function tapAt(clientX, clientY) {
    const frame = getFrame(), program = frame?.program;
    if (!program) return false;
    const target = resolveTap({
      camera, rect: canvas.getBoundingClientRect(), clientX, clientY,
      positions: frame.positions, brightness: frame.brightness, count: gust.count, center: program.camera.center,
    });
    if (!target) return false;
    const nowMs = now();
    const { pushed } = gust.tap({ ...target, basePositions: frame.positions, baseBrightness: frame.brightness, nowMs });
    onGust({ origin: target.origin, normal: target.normal, nowMs, pushed });
    if (pushed > 0) {
      try { vibrate(12); } catch { /* Haptics are optional; an unavailable device must not interrupt a tap. */ }
    }
    onChange();
    return true;
  }
  return {
    gust, tapAt,
    tapCenter() {
      const r = canvas.getBoundingClientRect();
      return tapAt(r.left + r.width / 2, r.top + r.height / 2);
    },
  };
}
