// Deep-sea motion: pure functions of the absolute show second and fixed pose data. No state is carried
// between calls, so seeking to t equals playing to t. Each scene writes base pose + motion for its own
// drones into positions (Float32Array 3n) and leaves every other drone as interpolated.
// Order inside the whale: joint rotations (tail, fins) and body flex in the whale's local frame -> whale root transform.
// The band is a separate object: it only reacts to two events precomputed from the root path.
import { T, RAMP, WINDOWS, WAVE, SCHOOL, WHALE, BAND, JELLY, FINAL } from './constants.js';

const DEG = Math.PI / 180, TAU = 2 * Math.PI;
export const smooth = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
// 0 outside [a, b]; smoothstep in over RAMP after a, out over RAMP before b.
export const envelope = (t, a, b) => smooth((t - a) / RAMP) * (1 - smooth((t - (b - RAMP)) / RAMP));
const rampIntegral = u => u * u * u - u * u * u * u / 2; // integral of smoothstep from 0 to u
// Integral of envelope(a..t): a speed scaled by it starts and stops smoothly. Total = b - a - RAMP.
export function rampedProgress(t, a, b) {
  if (t <= a) return 0;
  if (t >= b) return b - a - RAMP;
  let p = RAMP * rampIntegral(Math.min(1, (t - a) / RAMP));
  if (t > a + RAMP) p += Math.min(t, b - RAMP) - (a + RAMP);
  if (t > b - RAMP) { const v = (t - (b - RAMP)) / RAMP; p += RAMP * (v - rampIntegral(v)); }
  return p;
}
const flat = (arr, n) => { const out = new Float32Array(3 * n); arr.forEach((v, i) => { out[3 * i] = v[0]; out[3 * i + 1] = v[1]; out[3 * i + 2] = v[2]; }); return out; };
const asPose = pose => pose instanceof Float32Array || pose instanceof Float64Array ? pose : Float64Array.from(pose.flat ? pose.flat() : pose);

// ---------- wave: traveling wave along the surface normal, left -> right ----------
export function createWaveMotion(pose, meta) {
  const base = asPose(pose), n = base.length / 3, [a, b] = WINDOWS.wave, nrm = meta.surface.normal;
  const k = TAU / WAVE.wavelength, w = TAU / WAVE.period, kx = new Float32Array(n);
  for (let i = 0; i < n; i++) kx[i] = k * base[3 * i];
  // Normalized height (-1 trough .. +1 crest) of drone i at sec; lights use the same phase.
  const height = (i, sec) => Math.sin(kx[i] - w * sec);
  function apply(sec, out) {
    const e = envelope(sec, a, b) * WAVE.amplitude;
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const d = e * Math.sin(kx[i] - w * sec);
      out[j] = base[j] + nrm[0] * d; out[j + 1] = base[j + 1] + nrm[1] * d; out[j + 2] = base[j + 2] + nrm[2] * d;
    }
  }
  return { window: [a, b], apply, height };
}

// ---------- school: cluster centres travel along their orbit ellipse; rigid heading turn + swirl ----------
export function createSchoolMotion(pose, meta) {
  const base = asPose(pose), n = base.length / 3, d = meta.drone, [a, b] = WINDOWS.school, w = TAU / SCHOOL.loopSec;
  const cluster = Int8Array.from(d.clusterId, v => v ?? -1), local = flat(d.local.map(v => v ?? [0, 0, 0]), n);
  const cs = meta.clusters.map(c => ({ rx: meta.orbit.rx * c.orbitScale, ry: meta.orbit.ry * c.orbitScale, th: c.orbitThetaDeg * DEG }));
  const frame = new Float64Array(4 * cs.length); // per cluster: dx, dy, cos, sin
  const swirl = SCHOOL.swirl;
  function apply(sec, out) {
    const dth = w * rampedProgress(sec, a, b), e = envelope(sec, a, b);
    for (let c = 0; c < cs.length; c++) {
      const { rx, ry, th } = cs[c], t1 = th + dth;
      const psi = Math.atan2(ry * Math.cos(t1), -rx * Math.sin(t1)) - Math.atan2(ry * Math.cos(th), -rx * Math.sin(th));
      frame[4 * c] = rx * (Math.cos(t1) - Math.cos(th)); frame[4 * c + 1] = ry * (Math.sin(t1) - Math.sin(th));
      frame[4 * c + 2] = Math.cos(psi); frame[4 * c + 3] = Math.sin(psi);
    }
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const c = cluster[i]; if (c < 0) continue;
      const lx = local[j], ly = local[j + 1], co = frame[4 * c + 2], si = frame[4 * c + 3];
      let sx = 0, sy = 0, sz = 0;
      if (e > 0) for (let q = 0; q < swirl.length; q++) {
        const s = swirl[q], v = e * s[1] * Math.sin(s[2] * lx + s[3] * ly + s[4] * sec + s[5]);
        if (s[0] === 0) sx += v; else if (s[0] === 1) sy += v; else sz += v;
      }
      out[j] = base[j] + frame[4 * c] + (co - 1) * lx - si * ly + sx;
      out[j + 1] = base[j + 1] + frame[4 * c + 1] + si * lx + (co - 1) * ly + sy;
      out[j + 2] = base[j + 2] + sz;
    }
  }
  return { window: [a, b], apply };
}

// ---------- whale root path (shared with the builder through WHALE.keys) ----------
function quintic(k0, k1, t, c, out) { // out[0] position, out[1] velocity of component c
  const h = k1.t - k0.t, s = (t - k0.t) / h, s2 = s * s, s3 = s2 * s, s4 = s3 * s, s5 = s4 * s;
  const p0 = k0.p[c], v0 = k0.v[c] * h, a0 = k0.a[c] * h * h, p1 = k1.p[c], v1 = k1.v[c] * h, a1 = k1.a[c] * h * h;
  out[0] = p0 * (1 - 10 * s3 + 15 * s4 - 6 * s5) + v0 * (s - 6 * s3 + 8 * s4 - 3 * s5) + a0 * (.5 * s2 - 1.5 * s3 + 1.5 * s4 - .5 * s5)
    + a1 * (.5 * s3 - s4 + .5 * s5) + v1 * (-4 * s3 + 7 * s4 - 3 * s5) + p1 * (10 * s3 - 15 * s4 + 6 * s5);
  out[1] = (p0 * (-30 * s2 + 60 * s3 - 30 * s4) + v0 * (1 - 18 * s2 + 32 * s3 - 15 * s4) + a0 * (s - 4.5 * s2 + 6 * s3 - 2.5 * s4)
    + a1 * (1.5 * s2 - 4 * s3 + 2.5 * s4) + v1 * (-12 * s2 + 28 * s3 - 15 * s4) + p1 * (30 * s2 - 60 * s3 + 30 * s4)) / h;
}
const [W_START, W_END] = WINDOWS.whale, KEYS = WHALE.keys, Q = new Float64Array(2);
// Translation (from the base pose) and its velocity, without pitch. Swim eases in over RAMP.
function rootTranslation(sec, out) {
  if (sec <= KEYS[0].t) {
    out.x = WHALE.swimSpeed * rampedProgress(sec, W_START, Infinity); out.vx = WHALE.swimSpeed * smooth((sec - W_START) / RAMP);
    out.y = 0; out.vy = 0; return out;
  }
  const t = Math.min(sec, KEYS.at(-1).t);
  let k = 0; while (k < KEYS.length - 2 && t > KEYS[k + 1].t) k++;
  quintic(KEYS[k], KEYS[k + 1], t, 0, Q); out.x = Q[0]; out.vx = Q[1];
  quintic(KEYS[k], KEYS[k + 1], t, 1, Q); out.y = Q[0]; out.vy = Q[1];
  return out;
}
// Pitch follows the path direction: atan(vy / D) with D = hypot(vx, c) * F, then scaled by
// swimPitchScale before the climb (pitchFrom .. +pitchSec blends it to 1): the 190 m whale has to stay between the sea
// and the band while it swims and dips. c = the rise reference (set so the steepest rise gives WHALE.maxPitchDeg),
// blended to WHALE.fallPitchRef around the apex; F > 1 flattens the nose-down fall (after the apex only) so the head
// stays clear of the sea. All blends are smoothstep in time, so the pitch is C1 (the path is C2).
const APEX_T = KEYS.reduce((b, k) => k.p[1] > b.p[1] ? k : b).t;
function pitchOf(sec, vx, vy, cRise) {
  const after = smooth((sec - APEX_T + .5) / 1), c = cRise + (WHALE.fallPitchRef - cRise) * after;
  const F = 1 + WHALE.diveFlatten * (1 - Math.tanh(vy / 4)) / 2 * after;
  const k = WHALE.swimPitchScale + (1 - WHALE.swimPitchScale) * smooth((sec - WHALE.pitchFrom) / WHALE.pitchSec);
  return k * Math.atan(vy / (Math.hypot(vx, c) * F));
}
const pitchC = (() => {
  const o = {}, steepest = c => { let m = -Infinity; for (let t = KEYS[0].t; t <= APEX_T; t += .002) { rootTranslation(t, o); m = Math.max(m, pitchOf(t, o.vx, o.vy, c)); } return m; };
  let lo = 0, hi = 200;
  for (let it = 0; it < 50; it++) { const m = (lo + hi) / 2; if (steepest(m) > WHALE.maxPitchDeg * DEG) lo = m; else hi = m; }
  return hi;
})();
// Joint and flex amplitude: eases in at 20 s, scales down for the breach, eases out to 0 at 35 s (zero slope).
export const jointScale = sec => smooth((sec - W_START) / RAMP)
  * (1 - (1 - WHALE.breachJointScale) * smooth((sec - WHALE.breachJointFrom) / WHALE.breachJointSec))
  * (1 - smooth((sec - (W_END - RAMP)) / RAMP));
// Beat of amplitude j and phase beat (= TAU * time / beatPeriod) on a whale rig. The body wave has phase
// beat - TAU * waves * u (head -> tail). The tail angle is in phase with the body slope at the peduncle, so the
// flukes continue the wave; fins use the wave phase at their root. The fin stroke is biased up
// (range -finDeg .. +finUp*finDeg) so the hanging fin tips stay above the sea.
const WAVES = TAU * WHALE.flex.waves;
function beatAngles(j, beat, rig, out) {
  out.tail = WHALE.tailDeg * DEG * j * Math.cos(beat - WAVES * rig.uP);
  out.fin = WHALE.finDeg * DEG * j * ((1 + WHALE.finUp) / 2 * Math.sin(beat - WAVES * rig.uF + TAU * WHALE.finPhase) - (1 - WHALE.finUp) / 2);
  out.flex = WHALE.flex.amp * rig.scale * j; out.beat = beat;
  return out;
}
// Seconds in [from, to) where a beat that starts at t0 has a tail, fin or peduncle-flex extreme (camera samples).
export function beatExtremes(rig, t0, from, to) {
  const w = TAU / WHALE.beatPeriod, out = [];
  for (const phase of [WAVES * rig.uP, WAVES * rig.uP + Math.PI / 2, WAVES * rig.uF - TAU * WHALE.finPhase + Math.PI / 2])
    for (let k = -2; ; k++) { const t = t0 + (phase + k * Math.PI) / w; if (t >= to) break; if (t >= from) out.push(t); }
  return out.sort((a, b) => a - b);
}
// Joint rig of a whale pose: kind per drone (0 untouched, 1 rigid body, 2 tail, 3 finR, 4 finL, 5 band) and
// local(j, k, ang): drone j after its joint rotation and body flex, relative to the whale pivot, in r.
// Flex: body drones by their own u (a ring shares one u, so it moves rigidly), the tail by the peduncle offset
// (joins the body there), fins by the offset at their root.
function whaleJoints(base, meta) {
  const d = meta.drone, parts = meta.parts, wt = meta.whale;
  const kind = Uint8Array.from(d.partId, (p, i) => d.objectId[i] === 'band' ? 5 : d.objectId[i] !== 'whale' ? 0 : p === 'tail' ? 2 : p === 'finR' ? 3 : p === 'finL' ? 4 : 1);
  const W0 = parts.whale.pivot, TP = parts.tail.pivot, FR = parts.finR, FL = parts.finL, Z = [0, 0, 1], r = new Float64Array(3);
  const uP = (wt.headX - wt.pedunclePivotX) / wt.length, uF = (wt.headX - FR.pivot[0]) / wt.length;
  const rig = { uP, uF, scale: meta.final?.scale ?? 1 };
  const amp = u => smooth((u - WHALE.flex.from) / (uP - WHALE.flex.from));
  const flexU = Float32Array.from(kind, (k, i) => k === 2 ? uP : k === 3 || k === 4 ? uF : d.u[i] ?? 0);
  const flexA = Float32Array.from(flexU, (u, i) => kind[i] && kind[i] !== 5 ? amp(u) : 0);
  function rotate(j, pivot, axis, ang) { // Rodrigues rotation about (pivot, unit axis)
    const vx = base[j] - pivot[0], vy = base[j + 1] - pivot[1], vz = base[j + 2] - pivot[2];
    const c = Math.cos(ang), s = Math.sin(ang), [ax, ay, az] = axis, dt = (ax * vx + ay * vy + az * vz) * (1 - c);
    r[0] = pivot[0] - W0[0] + vx * c + (ay * vz - az * vy) * s + ax * dt;
    r[1] = pivot[1] - W0[1] + vy * c + (az * vx - ax * vz) * s + ay * dt;
    r[2] = pivot[2] - W0[2] + vz * c + (ax * vy - ay * vx) * s + az * dt;
  }
  function local(j, k, ang) {
    if (k === 2) rotate(j, TP, Z, ang.tail);
    else if (k === 3) rotate(j, FR.pivot, FR.axis, ang.fin);
    else if (k === 4) rotate(j, FL.pivot, FL.axis, ang.fin);
    else { r[0] = base[j] - W0[0]; r[1] = base[j + 1] - W0[1]; r[2] = base[j + 2] - W0[2]; }
    const i = j / 3;
    if (ang.flex && flexA[i]) r[1] += ang.flex * flexA[i] * Math.sin(ang.beat - WAVES * flexU[i]);
    return r;
  }
  return { kind, W0, local, r, rig, flexU, flexA };
}
const REST = Object.freeze({ tail: 0, fin: 0, flex: 0, beat: 0 });
// Full whale state at sec for a rig (allocation-free when out is reused).
export function whaleState(sec, rig, out = {}) {
  rootTranslation(sec, out);
  const j = jointScale(sec), beat = TAU * (sec - W_START) / WHALE.beatPeriod;
  beatAngles(j, beat, rig, out);
  out.pitch = (sec > KEYS[0].t ? pitchOf(sec, out.vx, out.vy, pitchC) : 0) - WHALE.counterPitchDeg * DEG * j * Math.sin(beat);
  return out;
}
export const whalePitchC = pitchC;

export function createWhaleMotion(pose, meta) {
  const base = asPose(pose), n = base.length / 3, joints = whaleJoints(base, meta), { kind, W0, rig } = joints;
  const st = {};
  // Head = the snout drone (largest x of the whale object).
  let head = -1; for (let i = 0; i < n; i++) if (kind[i] && kind[i] !== 5 && (head < 0 || base[3 * i] > base[3 * head])) head = i;
  const headLocal = [base[3 * head] - W0[0], base[3 * head + 1] - W0[1]];
  const headY = sec => { whaleState(sec, rig, st); return W0[1] + st.y + Math.sin(st.pitch) * headLocal[0] + Math.cos(st.pitch) * headLocal[1]; };
  const bodyY = sec => { whaleState(sec, rig, st); return W0[1] + st.y; };
  // Band events: exit = the head crosses the band going up; entry = the body centre crosses it going down.
  function crossing(f, from, to, up) {
    let prev = f(from) - WHALE.bandY;
    for (let t = from + .001; t <= to; t += .001) {
      const v = f(t) - WHALE.bandY;
      if (up ? prev < 0 && v >= 0 : prev > 0 && v <= 0) {
        let lo = t - .001, hi = t;
        for (let it = 0; it < 40; it++) { const m = (lo + hi) / 2, vm = f(m) - WHALE.bandY; if (up ? vm < 0 : vm > 0) lo = m; else hi = m; }
        return (lo + hi) / 2;
      }
      prev = v;
    }
    return null;
  }
  const apexT = APEX_T, tExit = crossing(headY, KEYS[0].t, apexT, true), tEntry = crossing(bodyY, apexT, W_END, false);
  if (tExit === null || tEntry === null) throw new Error('deepsea whale path: band exit/entry not found');
  whaleState(tExit, rig, st); const xExit = W0[0] + st.x + Math.cos(st.pitch) * headLocal[0] - Math.sin(st.pitch) * headLocal[1];
  whaleState(tEntry, rig, st); const xEntry = W0[0] + st.x;
  const events = Object.freeze([Object.freeze({ kind: 'exit', t: tExit, x: xExit }), Object.freeze({ kind: 'entry', t: tEntry, x: xEntry })]);
  // Splash weight per band drone and event (1 at the contact x, 0 at splashRadius).
  const splash = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) if (kind[i] === 5) for (let e = 0; e < 2; e++) {
    const r = Math.abs(base[3 * i] - events[e].x) / BAND.splashRadius;
    splash[2 * i + e] = r < 1 ? 1 - r * r : 0;
  }
  const kw = TAU / BAND.wavelength, taper = BAND.wavelength / 2;
  // Band y offset of drone i at sec (ripple + splash of both events), faded to rest by 35 s.
  function bandOffset(i, sec) {
    const fade = 1 - smooth((sec - (W_END - RAMP)) / RAMP);
    if (fade <= 0) return 0;
    let dy = 0;
    for (let e = 0; e < 2; e++) {
      const tau = sec - events[e].t; if (tau <= 0) continue;
      const dist = Math.abs(base[3 * i] - events[e].x), front = BAND.speed * tau - dist;
      // The spec ripple A e^(-tau/0.9) sin(k(|x-x0| - c tau)), tapered over half a wavelength behind the front
      // so a drone starts moving with zero velocity when the front reaches it.
      if (front > 0) dy += BAND.amplitude * Math.exp(-tau / BAND.decay) * smooth(front / taper) * Math.sin(kw * (dist - BAND.speed * tau));
      // Splash: 16 q^2 (1 - q)^2 has value and slope 0 at both ends (no velocity jump), peak 1 at q = 0.5.
      const q = tau / BAND.splashSec;
      if (q < 1) dy += BAND.splashHeight * splash[2 * i + e] * 16 * q * q * (1 - q) * (1 - q);
    }
    return dy * fade;
  }
  // withJoints = false gives the root transform alone (no joints, no flex; used by checks to isolate them).
  function apply(sec, out, withJoints = true) {
    whaleState(sec, rig, st);
    const c = Math.cos(st.pitch), s = Math.sin(st.pitch), tx = W0[0] + st.x, ty = W0[1] + st.y, ang = withJoints ? st : REST;
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const k = kind[i]; if (!k) continue;
      if (k === 5) { out[j] = base[j]; out[j + 1] = base[j + 1] + bandOffset(i, sec); out[j + 2] = base[j + 2]; continue; }
      const r = joints.local(j, k, ang);
      out[j] = tx + c * r[0] - s * r[1]; out[j + 1] = ty + s * r[0] + c * r[1]; out[j + 2] = W0[2] + r[2];
    }
  }
  return { window: [W_START, W_END], apply, events, splash, kind, head, bandOffset, rig, flexU: joints.flexU };
}

// ---------- jelly: 4 pulses; bell contracts radially, rises in phase (analytic), tentacles lag and sway ----------
const J0 = WINDOWS.jelly[0], J1 = WINDOWS.jelly[1], JT = JELLY.period, JV = 2 * JELLY.risePerPulse / JT;
export const jellyContraction = sec => { const s = Math.min(Math.max(sec - J0, 0), JELLY.pulses * JT); return .5 - .5 * Math.cos(TAU * s / JT); };
// Upward speed = JV * contraction, so each pulse rises JV * JT / 2 = risePerPulse; closed-form integral.
export const jellyRise = sec => { const s = Math.min(Math.max(sec - J0, 0), JELLY.pulses * JT); return JV * (s / 2 - JT / (2 * TAU) * Math.sin(TAU * s / JT)); };
export function createJellyMotion(pose, meta) {
  const base = asPose(pose), n = base.length / 3, d = meta.drone;
  const kind = Uint8Array.from(d.partId, p => p === 'bell' || p === 'rim' ? 1 : p === 'tentacle' ? 2 : 0);
  const u = Float32Array.from(d.u, v => v ?? 0), tid = Int8Array.from(d.tentacleId, v => v ?? 0);
  function apply(sec, out) {
    const c = 1 - JELLY.contraction * jellyContraction(sec), rise = jellyRise(sec), e = envelope(sec, J0, J1), ph = TAU * (sec - J0) / JT;
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const k = kind[i]; if (!k) continue;
      if (k === 1) { out[j] = base[j] * c; out[j + 1] = base[j + 1] + rise; out[j + 2] = base[j + 2] * c; continue; }
      const ui = u[i];
      out[j] = base[j] + JELLY.sway * ui * e * Math.sin(ph - 3 * ui + 1.3 * tid[i]);
      out[j + 1] = base[j + 1] + jellyRise(sec - JELLY.tentacleDelay * ui * e);
      out[j + 2] = base[j + 2];
    }
  }
  return { window: [J0, J1], apply };
}

// ---------- final whale (end cue): alive hold, tail/fin beat and body flex at FINAL.jointScale of the swim, no travel ----------
// The beat ramps in over 54-54.6 s and out over 59.4-60 s (envelope: smoothstep both ends, zero slope at 60 s),
// so the joints are at rest with zero velocity when the clock stops.
export function createWhaleFinalMotion(pose, meta) {
  const base = asPose(pose), n = base.length / 3, joints = whaleJoints(base, meta), { kind, W0, rig } = joints, [a, b] = WINDOWS.final, ang = {};
  function apply(sec, out) {
    beatAngles(FINAL.jointScale * envelope(sec, a, b), TAU * (sec - a) / WHALE.beatPeriod, rig, ang);
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const k = kind[i]; if (k < 1 || k > 4) continue;
      const r = joints.local(j, k, ang);
      out[j] = W0[0] + r[0]; out[j + 1] = W0[1] + r[1]; out[j + 2] = W0[2] + r[2];
    }
  }
  return { window: [a, Infinity], apply, kind, rig };
}

// All scenes for one data set ({ poses, meta } as from data.js). hook(info, positions) is the program motion hook.
export function createDeepseaMotion(data) {
  const P = data.poses, M = data.meta;
  const scenes = {
    wave: createWaveMotion(P.P_SEA_WAVE, M.P_SEA_WAVE), school: createSchoolMotion(P.P_SEA_SCHOOL, M.P_SEA_SCHOOL),
    whale: createWhaleMotion(P.P_SEA_WHALE, M.P_SEA_WHALE), jelly: createJellyMotion(P.P_SEA_JELLY, M.P_SEA_JELLY),
    final: createWhaleFinalMotion(P.P_SEA_WHALE_FINAL, M.P_SEA_WHALE_FINAL),
  };
  const list = Object.values(scenes);
  // Half-open windows: at a window's end the next cue's interpolation (from the baked *_END pose) takes over.
  function applyAt(sec, positions) {
    for (let k = 0; k < list.length; k++) { const s = list[k]; if (sec >= s.window[0] && sec < s.window[1]) { s.apply(sec, positions); return; } }
  }
  return { ...scenes, applyAt, hook: (info, positions) => applyAt(info.sec, positions) };
}
export const SCENE_TIMES = T;
