// Motion trails: a short light tail behind each moving drone, like a long-exposure photo.
// Part 1 (pure, no THREE): createTrailTracker works out each drone's tail end and strength.
// Part 2: createTrails draws one camera-facing ribbon per drone in a single instanced draw call.
//
// Past position: the show is evaluated a second time at (sec - lag) with the same evaluator the page uses.
// That is deterministic, so the tail length depends only on show time, never on the frame rate, and it needs no history.
// Measured cost: about 0.06 ms per call for 1,000 drones (see scripts/check-drones.mjs).
import * as THREE from 'three';
import { show } from '../config/show.js';
import { evaluateShow, allocFrame } from '../show/evaluate.js';

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * Tail bookkeeping. step() fills out.tail (3 per drone, world meters) and out.alpha (0..1 per drone).
 * Tail end = past drawn position + current gust offset, so a gust never makes a tail by itself.
 * A discontinuity (first frame, reset(), program change, sec going backwards, a big forward step) restarts a
 * fade-in over one lag; the frame it happens on has no tails. A repeated sec (paused) gives the same result.
 */
export function createTrailTracker({
  count = show.counts.drones, config = show.trails, evaluate = evaluateShow, alloc = allocFrame, reducedMotion = false,
} = {}) {
  const buf = alloc();
  let reduced = reducedMotion;
  let lastProgram = null, lastSec = NaN, startSec = NaN;
  let cachedProgram = null, cachedSec = NaN, cachedLag = 0;
  const api = {
    count,
    setReducedMotion(value) { reduced = Boolean(value); },
    reset() { lastProgram = null; lastSec = NaN; startSec = NaN; },
    get lag() { return config.lagSec * (reduced ? config.reducedMotionLagMul : 1); },
    /**
     * input: { program, sec, positions (evaluated base), renderPositions (gust-composed), brightness, gains? }
     * out: { tail: Float32Array(3n), alpha: Float32Array(n) }. Returns the number of drones with alpha > 0.
     */
    step({ program, sec, positions, renderPositions, brightness, gains = null }, out) {
      const lag = api.lag;
      const jumped = program !== lastProgram || !(sec >= lastSec - 1e-9) || sec - lastSec > config.maxStepSec;
      if (jumped) startSec = sec;
      lastProgram = program; lastSec = sec;
      const ramp = lag > 0 ? Math.min(1, Math.max(0, (sec - startSec) / lag)) : 1;
      const pastSec = Math.max(0, sec - lag), dt = sec - pastSec;
      let active = 0;
      if (ramp <= 0 || dt < 1e-4) {
        for (let i = 0; i < count; i++) {
          const j = i * 3;
          out.tail[j] = renderPositions[j]; out.tail[j + 1] = renderPositions[j + 1]; out.tail[j + 2] = renderPositions[j + 2];
          out.alpha[i] = 0;
        }
        return 0;
      }
      if (program !== cachedProgram || pastSec !== cachedSec) {
        evaluate(program, pastSec, buf);
        cachedProgram = program; cachedSec = pastSec;
      }
      const past = buf.positions;
      for (let i = 0; i < count; i++) {
        const j = i * 3;
        const hx = renderPositions[j], hy = renderPositions[j + 1], hz = renderPositions[j + 2];
        const gx = hx - positions[j], gy = hy - positions[j + 1], gz = hz - positions[j + 2]; // current gust offset
        const dx = positions[j] - past[j], dy = positions[j + 1] - past[j + 1], dz = positions[j + 2] - past[j + 2];
        const speed = Math.sqrt(dx * dx + dy * dy + dz * dz) / dt;
        let a = 0;
        if (brightness[i] > 0.001 && hy > config.waterY && speed < config.maxSpeed) {
          a = smooth(config.minSpeed, config.fullSpeed, speed) * ramp * config.gain * brightness[i] * (gains ? gains[i] : 1);
          if (a > 1) a = 1;
        }
        if (a > 0) {
          out.tail[j] = past[j] + gx; out.tail[j + 1] = past[j + 1] + gy; out.tail[j + 2] = past[j + 2] + gz;
          active++;
        } else {
          out.tail[j] = hx; out.tail[j + 1] = hy; out.tail[j + 2] = hz;
        }
        out.alpha[i] = a;
      }
      return active;
    },
  };
  return api;
}

const VERT = /* glsl */ `
uniform float uResY;
uniform float uMinPx;
uniform float uMaxPx;
uniform float uNearStart;
uniform float uNearEnd;
uniform float uWorldSize;
uniform float uWidthFrac;
attribute vec3 iHead;
attribute vec3 iTail;
attribute vec3 iColor;
attribute float iAlpha;
attribute float iScale;
varying vec3 vColor;
varying vec2 vUv;       // x: 0 at the tail, 1 at the head; y: -1..1 across the ribbon
varying float vAlpha;
void main() {
  float end = position.x;
  float side = position.y;
  vec4 mvH = modelViewMatrix * vec4(iHead, 1.0);
  vec4 mvT = modelViewMatrix * vec4(iTail, 1.0);
  vec4 cH = projectionMatrix * mvH;
  vec4 cT = projectionMatrix * mvT;
  float depth = max(-mvH.z, 0.001);
  vColor = iColor;
  vUv = vec2(end, side);
  vAlpha = iAlpha * smoothstep(uNearStart, uNearEnd, depth);
  if (iAlpha <= 0.0 || cH.w <= 0.05 || cT.w <= 0.05) {
    vAlpha = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  // Width about the drone's core size: same sprite size rule as the drone points.
  float raw = uWorldSize * iScale * projectionMatrix[1][1] * uResY * 0.5 / depth;
  float widthPx = uWidthFrac * clamp(raw, uMinPx, uMaxPx);
  vec2 aspectPx = vec2(projectionMatrix[1][1] / projectionMatrix[0][0], 1.0) * uResY * 0.5;
  vec2 dirPx = (cH.xy / cH.w - cT.xy / cT.w) * aspectPx;
  float len = length(dirPx);
  vec2 dir = len > 1e-4 ? dirPx / len : vec2(1.0, 0.0);
  vec2 offNdc = vec2(-dir.y, dir.x) * side * widthPx * 0.5 / aspectPx;
  vec4 c = end > 0.5 ? cH : cT;
  gl_Position = vec4(c.xy + offNdc * c.w, c.z, c.w);
}`;

const FRAG = /* glsl */ `
varying vec3 vColor;
varying vec2 vUv;
varying float vAlpha;
void main() {
  float across = 1.0 - vUv.y * vUv.y;
  float a = vAlpha * vUv.x * vUv.x * across;
  if (a < 0.002) discard;
  gl_FragColor = vec4(vColor, min(a, 1.0));
}`;

/** Draws the ribbons. render: gust-composed { positions, brightness, scales }; colors/gains come from the drone upload buffers. */
export function createTrails(scene, shared, droneAttributes, { reducedMotion = false } = {}) {
  const N = show.counts.drones, cfg = show.trails;
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 0, 1, 0, 1, -1, 0, 1, 1, 0]), 3)); // (end, side)
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  const inst = (size, name) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(N * size), size);
    a.setUsage(THREE.DynamicDrawUsage); geometry.setAttribute(name, a); return a;
  };
  const head = inst(3, 'iHead'), tail = inst(3, 'iTail'), color = inst(3, 'iColor'), alpha = inst(1, 'iAlpha'), scale = inst(1, 'iScale');
  geometry.instanceCount = N;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uResY: shared.uResY, uMinPx: shared.uMinPx, uMaxPx: shared.uMaxPx, uNearStart: shared.uNearStart, uNearEnd: shared.uNearEnd,
      uWorldSize: { value: show.points.droneWorldSize }, uWidthFrac: { value: cfg.widthFrac },
    },
    vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false; mesh.renderOrder = 1.5; mesh.visible = false;
  scene.add(mesh);

  const tracker = createTrailTracker({ reducedMotion });
  const out = { tail: tail.array, alpha: alpha.array };
  return {
    mesh, tracker,
    setReducedMotion(value) { tracker.setReducedMotion(value); },
    reset() { tracker.reset(); },
    update(f, render) {
      const rp = render?.positions ?? f.positions, rb = render?.brightness ?? f.brightness;
      const active = tracker.step({
        program: f.program, sec: f.sec, positions: f.positions, renderPositions: rp, brightness: rb, gains: droneAttributes.aGain.array,
      }, out);
      mesh.visible = active > 0;
      if (!active) { alpha.needsUpdate = tail.needsUpdate = true; return; } // clear last frame's strengths while hidden
      head.array.set(rp);
      color.array.set(droneAttributes.aColor.array);
      scale.array.set(render?.scales ?? f.scales);
      head.needsUpdate = tail.needsUpdate = color.needsUpdate = alpha.needsUpdate = scale.needsUpdate = true;
    },
  };
}
