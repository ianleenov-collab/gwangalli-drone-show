// Drone lights: one THREE.Points with a custom shader (bright core + gaussian halo).
// Also exports the shared point material used for static world lights.
import * as THREE from 'three';
import { show } from '../config/show.js';
import { displayedColor, isWhiteFamily } from './temperature.js';

const luminance = c => .2126 * c[0] + .7152 * c[1] + .0722 * c[2];

export const VERT = /* glsl */ `
uniform float uResY;        // drawing buffer height in px
uniform float uMinPx;
uniform float uMaxPx;
uniform float uWorldSize;   // sprite diameter in meters
uniform float uMirror;      // 1 = mirrored layer under the water
uniform float uMirrorBright;
uniform float uMirrorSizeMul;
uniform float uMirrorMaxZ;
uniform float uNearStart;
uniform float uNearEnd;
uniform float uFocusDepth;
uniform float uDepthRange;
uniform float uDepthCueStrength;
uniform float uNearGain;
uniform float uFarGain;
uniform float uNearSize;
uniform float uFarSize;
uniform float uEdgeSized;
uniform float uBeadSpacingRatio;
attribute vec3 aColor;
attribute float aBrightness;
attribute float aGain;
attribute float aScale;
attribute vec3 aSpacingA;
attribute vec3 aSpacingB;
#ifdef DRONE_LIGHT
uniform float uTime;        // seconds, cosmetic only
uniform float uShimmer;     // 0 with prefers-reduced-motion
attribute vec3 aLight;      // x fixed brightness offset, y shimmer rate (rad/s), z shimmer phase
uniform float uPointMaxPx;  // ALIASED_POINT_SIZE_RANGE max: the long reflection sprite must not exceed it
varying float vPhase;       // per-drone phase for the reflection ripple bands
#endif
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec3 p = position;
  float vis = 1.0;
  float mul = 1.0;
  if (uMirror > 0.5) {
    vis = step(position.z, uMirrorMaxZ); // only lights over the water have a reflection
    p.y = -p.y;
    mul = uMirrorSizeMul;
  }
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float depth = max(-mv.z, 0.001);
  float raw = uWorldSize * aScale * mul * projectionMatrix[1][1] * uResY * 0.5 / depth;
  float baseRaw = raw;
  if (uEdgeSized > 0.5) {
    // Use the smaller adjacent front-edge spacing, including perspective at corners.
    vec3 sa = aSpacingA;
    vec3 sb = aSpacingB;
    if (uMirror > 0.5) { sa.y = -sa.y; sb.y = -sb.y; }
    vec4 clip = projectionMatrix * mv;
    vec4 ca = projectionMatrix * (mv + modelViewMatrix * vec4(sa, 0.0));
    vec4 cb = projectionMatrix * (mv + modelViewMatrix * vec4(sb, 0.0));
    vec2 aspectPx = vec2(projectionMatrix[1][1] / projectionMatrix[0][0], 1.0) * uResY * 0.5;
    float spacing = min(length((ca.xy / ca.w - clip.xy / clip.w) * aspectPx), length((cb.xy / cb.w - clip.xy / clip.w) * aspectPx));
    raw = spacing * uBeadSpacingRatio * aScale * mul;
  }
  float k = clamp((depth - uFocusDepth) / uDepthRange, -1.0, 1.0);
  float t = (k + 1.0) / 2.0;
  // Only the central formation gets the cue; side countdown panels (|xz| >= ~157 m) stay readable.
  float cue = uDepthCueStrength * (1.0 - smoothstep(118.0, 150.0, length(position.xz)));
  float depthSize = mix(1.0, mix(uNearSize, uFarSize, t), cue);
  gl_PointSize = clamp(raw, uMinPx * mul, uMaxPx * mul) * depthSize;
#ifdef DRONE_LIGHT
  gl_PointSize = min(gl_PointSize, uPointMaxPx);
#endif
  float near = smoothstep(uNearStart, uNearEnd, depth);        // fade points closer than ~3 m
  // reflections: a small sprite never boosts brightness; drones keep full brightness at distance (beads must stay visible)
  float small = uMirror > 0.5 ? clamp(raw / (uMinPx * mul), 0.55, 1.0) : 1.0;
  vAlpha = aBrightness * aGain * near * small * vis * (uMirror > 0.5 ? uMirrorBright : 1.0);
  // Conserve light energy only when the halo grows well beyond the physical size (avoid additive white blobs).
  vAlpha *= max(0.75, min(1.0, pow(baseRaw / max(gl_PointSize, 0.001), 2.0)));
  vAlpha *= mix(1.0, mix(uNearGain, uFarGain, t), cue);
#ifdef DRONE_LIGHT
  // Fixed per-drone offset (+-15%) and a slow 0.85..1.0 shimmer with its own period.
  float shimmer = 0.85 + 0.075 * (1.0 + sin(uTime * aLight.y + aLight.z));
  vAlpha *= (1.0 + aLight.x) * mix(1.0, shimmer, uShimmer);
  vPhase = aLight.z;
#endif
  vColor = aColor;
  gl_Position = projectionMatrix * mv;
}`;

export const FRAG = /* glsl */ `
uniform float uStretch;
uniform float uMirror;
varying vec3 vColor;
varying float vAlpha;
#ifdef DRONE_LIGHT
uniform float uTime;
uniform float uShimmer;      // 0 with prefers-reduced-motion: freezes the ripple drift
uniform float uColW;         // reflection column half width (sprite units)
uniform float uBandFreq;     // ripple bands: radians per sprite unit along the column
uniform float uBandSpeed;    // band drift rad/s
uniform float uBandDepth;    // 0..1 band contrast
uniform float uWobble;       // horizontal wobble of each band (sprite units)
uniform float uEndFade;      // fade toward the column ends starts here (0..1)
uniform float uMirrorGain;   // keeps the total reflected light equal to the old round blob
varying float vPhase;
#endif
void main() {
#ifdef DRONE_LIGHT
  if (uMirror > 0.5) {
    // Drone reflection: a long narrow column cut into drifting ripple bands. City-light reflections never reach this branch.
    vec2 q = (gl_PointCoord - 0.5) * 2.0;
    float tt = uTime * uShimmer;
    float wave = q.y * uBandFreq + tt * uBandSpeed + vPhase;
    q.x += uWobble * sin(q.y * uBandFreq * 0.6 + tt * uBandSpeed * 0.7 + vPhase * 1.7);
    if (abs(q.x) > 1.0 || abs(q.y) > 1.0 || vAlpha <= 0.0) discard;
    float cx = q.x / uColW;
    float across = exp(-cx * cx * 4.0);
    float along = 1.0 - smoothstep(uEndFade, 1.0, abs(q.y));
    float band = 1.0 - uBandDepth + uBandDepth * sin(wave);
    gl_FragColor = vec4(vColor, min(across * along * band * uMirrorGain * vAlpha, 1.0));
    return;
  }
#endif
  vec2 c = (gl_PointCoord - 0.5) * 2.0;
  c.x /= uStretch;                       // narrow the widened sprite into a vertical reflection
  float d = length(c);
  if (d > 1.0 || vAlpha <= 0.0) discard;
  float halo = exp(-d * d * 8.0) * (1.0 - smoothstep(0.65, 1.0, d));
  float core = 1.0 - smoothstep(0.22, 0.48, d); // larger bright center so each drone reads as a bead
  // Keep the sunrise's orange/gold/ivory gradient saturated even in the bright core.
  vec3 col = vColor;
  float profile = uMirror > 0.5 ? exp(-d * d * 4.0) * (1.0 - smoothstep(0.65, 1.0, d)) * 0.7 : halo * 0.22 + core * 0.78;
#ifdef DRONE_LIGHT
  if (uMirror < 0.5) {
    // Two-stage halo (soft outer glow + inner halo), bright core, and a small white centre that keeps the hue readable.
    // E2: same bright core as before, shorter and fainter glow so neighbouring dots keep a dark gap.
    float e = exp(-d * d * 4.5);
    float outer = e * (1.0 - smoothstep(0.62, 0.92, d)) * 0.11;
    float inner = e * e * (1.0 - smoothstep(0.5, 0.82, d)) * 0.2;
    profile = outer + inner + core * 0.75;
    col = mix(vColor, vec3(1.0), (1.0 - smoothstep(0.07, 0.2, d)) * 0.55);
  }
#endif
  float a = profile * vAlpha;
  gl_FragColor = vec4(col, min(a, 1.0));
}`;

/** Uniforms shared by every point layer; main updates them on resize. */
export function createPointUniforms(renderer) {
  const gl = renderer.getContext();
  const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE);
  const pr = renderer.getPixelRatio();
  const p = show.points;
  return {
    uResY: { value: 1 },
    uMinPx: { value: p.minPx * pr },
    uBeadMinPx: { value: p.beadMinPx * pr },
    uMaxPx: { value: Math.min(p.maxPx * pr, range[1]) },
    uBackgroundMinPx: { value: 1.5 * pr },
    uBackgroundMaxPx: { value: Math.min(2.5 * pr, range[1]) },
    uNearStart: { value: p.nearFadeStart },
    uNearEnd: { value: p.nearFadeEnd },
    uMirrorBright: { value: p.mirrorBrightness },
    uMirrorSizeMul: { value: p.mirrorSizeMul },
    uMirrorMaxZ: { value: p.mirrorMaxZ },
    uPointMaxPx: { value: range[1] },
  };
}

export function updatePointUniforms(u, renderer) {
  const pr = renderer.getPixelRatio();
  u.uResY.value = renderer.domElement.height;
  u.uMinPx.value = show.points.minPx * pr;
  u.uBeadMinPx.value = show.points.beadMinPx * pr;
}

export function createPointMaterial(shared, { worldSize, mirror = false, background = false, bead = false, droneLight = false }) {
  return new THREE.ShaderMaterial({
    // Only drones define DRONE_LIGHT; every other point layer keeps the original shader.
    ...(droneLight ? { defines: { DRONE_LIGHT: '' } } : {}),
    uniforms: {
      ...shared,
      ...(droneLight ? {
        uTime: { value: 0 }, uShimmer: { value: 1 },
        uPointMaxPx: shared.uPointMaxPx ?? { value: 1e4 },
        uColW: { value: show.points.mirrorColumnWidth }, uBandFreq: { value: show.points.mirrorBandFreq },
        uBandSpeed: { value: show.points.mirrorBandSpeed }, uBandDepth: { value: show.points.mirrorBandDepth },
        uWobble: { value: show.points.mirrorWobble }, uEndFade: { value: show.points.mirrorEndFade },
        uMirrorGain: { value: show.points.mirrorEnergyGain },
      } : {}),
      ...(background ? { uMinPx: shared.uBackgroundMinPx, uMaxPx: shared.uBackgroundMaxPx } : {}),
      ...(bead ? { uMinPx: shared.uBeadMinPx } : {}),
      uFocusDepth: { value: 0 },
      uDepthRange: { value: show.points.depthCue.range },
      uDepthCueStrength: { value: 0 },
      uNearGain: { value: show.points.depthCue.nearGain },
      uFarGain: { value: show.points.depthCue.farGain },
      uNearSize: { value: show.points.depthCue.nearSize },
      uFarSize: { value: show.points.depthCue.farSize },
      uEdgeSized: { value: 0 },
      uBeadSpacingRatio: { value: show.points.beadSpacingRatio },
      uMirrorBright: { value: background ? 0.22 : show.points.mirrorBrightness },
      // Drone reflections use their own, longer sprite; city-light reflections keep the shared mirrorSizeMul.
      ...(droneLight && mirror ? { uMirrorSizeMul: { value: show.points.droneMirrorSizeMul } } : {}),
      uWorldSize: { value: worldSize },
      uMirror: { value: mirror ? 1 : 0 },
      uStretch: { value: mirror ? show.points.mirrorStretch : 1 },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
  });
}

/** Seeded, stable per-drone light: [brightness offset +-0.15, shimmer rate for a 2..5 s period, phase]. */
export function createDroneLight(count, seed = 0x5eed1) {
  let a = seed >>> 0;
  const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    out[i * 3] = (rnd() * 2 - 1) * 0.15;
    out[i * 3 + 1] = (Math.PI * 2) / (2 + rnd() * 3);
    out[i * 3 + 2] = rnd() * Math.PI * 2;
  }
  return out;
}

/** Geometry with position / aColor / aBrightness / aScale. Pass arrays to fill. */
export function createPointGeometry(count, { positions, colors, brightness, scales, dynamic = false, droneLight = false } = {}) {
  const g = new THREE.BufferGeometry();
  const mk = (arr, size, def) => {
    const a = new THREE.BufferAttribute(arr || new Float32Array(count * size).fill(def), size);
    if (dynamic) a.setUsage(THREE.DynamicDrawUsage);
    return a;
  };
  g.setAttribute('position', mk(positions, 3, 0));
  g.setAttribute('aColor', mk(colors, 3, 1));
  g.setAttribute('aBrightness', mk(brightness, 1, 1));
  g.setAttribute('aGain', mk(null, 1, 1));
  g.setAttribute('aScale', mk(scales, 1, 1));
  g.setAttribute('aSpacingA', mk(null, 3, 0));
  g.setAttribute('aSpacingB', mk(null, 3, 0));
  if (droneLight) g.setAttribute('aLight', new THREE.BufferAttribute(createDroneLight(count), 3));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5); // buffers change every frame
  return g;
}

export function createDrones(scene, shared, { reducedMotion = false } = {}) {
  const N = show.counts.drones;
  const geometry = createPointGeometry(N, { dynamic: true, droneLight: true });
  const size = show.points.droneWorldSize;
  const points = new THREE.Points(geometry, createPointMaterial(shared, { worldSize: size, bead: true, droneLight: true }));
  const mirror = new THREE.Points(geometry, createPointMaterial(shared, { worldSize: size, mirror: true, bead: true, droneLight: true }));
  points.frustumCulled = mirror.frustumCulled = false;
  points.renderOrder = 2; mirror.renderOrder = 1;
  scene.add(points, mirror);

  const A = geometry.attributes,focus=new THREE.Vector3(),mirrorFocus=new THREE.Vector3();
  let shimmerOn = !reducedMotion;
  return {
    // Upload buffers (displayed colors, gain, brightness, scale) for layers that follow the drones, e.g. trails.
    attributes: A,
    setReducedMotion(value) { shimmerOn = !value; },
    // render: optional { positions, brightness } (gust-composed). Colors, scales, spacing and focus stay on the base frame.
    update(frame, temperature = 4000, camera = null, render = null) {
      const program = frame.program, center = program.camera.center, { whites, luminance: reference } = program.temperature;
      if(camera) {
        focus.fromArray(center).applyMatrix4(camera.matrixWorldInverse);
        // The mirror layer measures depth after y is flipped, so it focuses on the reflected center.
        mirrorFocus.fromArray(center);mirrorFocus.y=-mirrorFocus.y;mirrorFocus.applyMatrix4(camera.matrixWorldInverse);
      }
      const now = performance.now() * 0.001;
      for(const layer of [points,mirror]) {
        const u=layer.material.uniforms;
        u.uTime.value=now;u.uShimmer.value=shimmerOn?1:0;
        u.uFocusDepth.value=camera?-(layer===mirror?mirrorFocus:focus).z:0;
        u.uDepthCueStrength.value=camera?1:0;
      }
      // Edge-sized beads: the target pose's neighbor spacing, turned with each drone's spin.
      const spacing=program.beadSpacing[frame.toPose]??null;
      const edgeSized=Boolean(spacing);
      if(spacing) {
        for(let i=0;i<N;i++) {
          const v=spacing[i],yaw=frame.yaw[i],c=Math.cos(yaw),s=Math.sin(yaw);
          for(let side=0;side<2;side++) {
            const a=side?A.aSpacingB.array:A.aSpacingA.array,k=side*3;
            a[i*3]=v[k]*c+v[k+2]*s; a[i*3+1]=v[k+1]; a[i*3+2]=-v[k]*s+v[k+2]*c;
          }
        }
        A.aSpacingA.needsUpdate=A.aSpacingB.needsUpdate=true;
      }
      points.material.uniforms.uEdgeSized.value=mirror.material.uniforms.uEdgeSized.value=edgeSized?1:0;
      // Bead spacing keeps the planned pose's neighbor vectors: the pose data holds no neighbor indices, so
      // recomputing from displaced positions would need a per-frame search. A gust moves a point at most 8 m.
      A.position.array.set(render?.positions ?? frame.positions);
      A.aColor.array.set(render?.colors ?? frame.colors);
      A.aBrightness.array.set(render?.brightness ?? frame.brightness);
      A.aGain.array.fill(1);
      A.aScale.array.set(render?.scales ?? frame.scales);
      // White-family points (the program's temperature targets) match its reference luminance.
      // All color grading and compensation happen in private upload buffers.
      for (let i = 0; i < N; i++) {
        const j = i * 3, r = frame.colors[j], g = frame.colors[j + 1], b = frame.colors[j + 2];
        if (isWhiteFamily(r, g, b, whites)) {
          const c = displayedColor(r, g, b, temperature, whites);
          A.aColor.array.set(c, j);
          A.aGain.array[i] = reference / Math.max(.01, luminance(c));
        }
      }
      A.position.needsUpdate = A.aColor.needsUpdate = A.aBrightness.needsUpdate = A.aGain.needsUpdate = A.aScale.needsUpdate = true;
    },
  };
}
