// A quiet, camera-parallel outline of the gust's reach. All render resources are pooled.
import * as THREE from 'three';
import { GUST } from '../interaction/gust.js';

export const RING = Object.freeze({
  radius: GUST.radius, startRadiusRatio: .15, width: 1.5,
  durationMs: 700, reducedDurationMs: 500, riseMs: 80, minGapMs: 340,
  maxOpacity: .3, color: 0xdceeff, segments: 96, maxRings: 3, renderOrder: 3,
});

const VERT = /* glsl */ `
uniform float uRadius;
uniform float uWidth;
varying float vBand;
void main() {
  // The source annulus runs from radius 1 to 2; keep its width constant in metres.
  float r = length(position.xy);
  vBand = r - 1.0;
  vec3 p = vec3(position.xy / r * (uRadius + (vBand - 0.5) * uWidth), 0.0);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vBand;
void main() {
  float edge = smoothstep(0.0, 0.5, vBand) * (1.0 - smoothstep(0.5, 1.0, vBand));
  gl_FragColor = vec4(uColor, uOpacity * edge);
}`;

const smooth = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);

export function createGustRing(scene, { reducedMotion = false } = {}) {
  const geometry = new THREE.RingGeometry(1, 2, RING.segments, 1);
  const axis = new THREE.Vector3(0, 0, 1), direction = new THREE.Vector3();
  const pool = [];
  let reduced = Boolean(reducedMotion), lastSpawnMs = -Infinity;
  for (let i = 0; i < RING.maxRings; i++) {
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uRadius: { value: RING.radius }, uWidth: { value: RING.width },
        uColor: { value: new THREE.Color(RING.color) }, uOpacity: { value: 0 },
      },
      vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
      depthWrite: false, fog: false, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = RING.renderOrder;
    scene.add(mesh);
    pool.push({ mesh, bornMs: 0, reduced: false });
  }

  function draw(slot, age) {
    const duration = slot.reduced ? RING.reducedDurationMs : RING.durationMs;
    const t = Math.min(1, age / duration), ease = 1 - (1 - t) ** 3;
    const material = slot.mesh.material;
    material.uniforms.uRadius.value = RING.radius * (slot.reduced ? 1 : RING.startRadiusRatio + (1 - RING.startRadiusRatio) * ease);
    const opacity = RING.maxOpacity * smooth(age / RING.riseMs) *
      (1 - smooth((age - RING.riseMs) / (duration - RING.riseMs)));
    material.opacity = opacity; material.uniforms.uOpacity.value = opacity;
    slot.mesh.visible = age < duration;
  }

  return {
    spawn({ origin, normal, nowMs }) {
      if (nowMs - lastSpawnMs < RING.minGapMs) return false;
      let slot;
      for (let i = 0; i < pool.length; i++) {
        const candidate = pool[i];
        // Retire expired rings even if no render update occurred before this tap.
        if (candidate.mesh.visible) draw(candidate, Math.max(0, nowMs - candidate.bornMs));
        if (!candidate.mesh.visible && !slot) slot = candidate;
      }
      if (!slot) return false;
      lastSpawnMs = nowMs;
      slot.bornMs = nowMs; slot.reduced = reduced;
      slot.mesh.position.fromArray(origin);
      direction.fromArray(normal).normalize();
      slot.mesh.quaternion.setFromUnitVectors(axis, direction);
      draw(slot, 0);
      return true;
    },
    update(nowMs) {
      let any = false;
      for (let i = 0; i < pool.length; i++) {
        const slot = pool[i];
        if (!slot.mesh.visible) continue;
        draw(slot, Math.max(0, nowMs - slot.bornMs));
        any = slot.mesh.visible || any;
      }
      return any;
    },
    active() {
      for (let i = 0; i < pool.length; i++) if (pool[i].mesh.visible) return true;
      return false;
    },
    reset() {
      for (let i = 0; i < pool.length; i++) {
        const slot = pool[i];
        slot.mesh.visible = false;
        slot.mesh.material.opacity = 0; slot.mesh.material.uniforms.uOpacity.value = 0;
      }
      lastSpawnMs = -Infinity;
    },
    setReducedMotion(v) { reduced = Boolean(v); },
  };
}
