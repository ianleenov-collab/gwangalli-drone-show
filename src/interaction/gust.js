// Gust: a tap pushes nearby drones; each returns to its planned position.
// Model, per drone, on the position-tracking error x (render position minus planned position, world space):
//   m * a = -k * x - c * v           (restoring force and damping; m = 1, k = 36, c = 7.8, damping ratio ~0.65)
//   a tap is an impulse: v += J / m  (J falls smoothly to zero at the radius R)
// Integrated by our own fixed-step semi-implicit Euler (v first, then x), no physics library.
// The planned position is recomputed by the show every frame, so the offset stays in world space and is
// never rotated with a spinning formation. The light pulse only multiplies each drone's own brightness.
export const GUST = Object.freeze({
  step: 1 / 120, maxSteps: 8,           // 8 steps = 66.7 ms; a longer frame drops the extra backlog
  mass: 1, stiffness: 36, damping: 7.8,
  radius: 40,                            // m, measured in the camera-parallel tap plane
  // Amplitude is exaggerated so the push reads on screen; it is not a real wind-resistance figure.
  peakSpeed: 110,                        // m/s near the centre -> peak displacement about 8 m
  reducedImpulse: .6,                    // share of the push kept under reduced motion (a tap is user-initiated)
  forwardWeight: .25,                    // forward share of the push, at most 25% of its speed
  centerRamp: 2,                         // m, the radial direction fades in so the centre never normalises zero
  maxOffset: 12, maxSpeed: 140,
  minHeight: 3,                          // m, drones still on the ground are not pushed
  minBrightness: .02,                    // unlit drones are not pushed
  restOffset: .01, restSpeed: .02,       // below both: snap exactly to zero
  pulseSpeed: 90, pulseWidth: 18, pulseGain: 2.0, pulseGainReduced: 1.25,
  pulseSize: .8, pulseSizeReduced: .15, pulseWhite: .35,   // size boost and whitening toward #FFFFFF at the pulse peak
  pulseRise: .08, pulseFadeStart: 110, pulseMaxRadius: 170,
  pulseGap: 500, maxPulses: 2,           // ms between pulses; the impulse still applies inside the gap
});

const smooth = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);

export function createGust({ count, reducedMotion = false }) {
  const g = GUST, n = count;
  const pos = new Float32Array(n * 3), vel = new Float32Array(n * 3);
  const pulses = [];                     // { ox,oy,oz, nx,ny,nz, age }
  let acc = 0, prevStamp = null, lastPulseMs = -Infinity, moving = false, reduced = Boolean(reducedMotion);
  const invM = 1 / g.mass;

  function integrate() {
    const dt = g.step, ro2 = g.restOffset ** 2, rs2 = g.restSpeed ** 2, mx2 = g.maxOffset ** 2, mv2 = g.maxSpeed ** 2;
    let any = false;
    for (let i = 0; i < n; i++) {
      const j = i * 3;
      let x = pos[j], y = pos[j + 1], z = pos[j + 2], u = vel[j], v = vel[j + 1], w = vel[j + 2];
      if (x === 0 && y === 0 && z === 0 && u === 0 && v === 0 && w === 0) continue;
      u += (-g.stiffness * x - g.damping * u) * invM * dt;
      v += (-g.stiffness * y - g.damping * v) * invM * dt;
      w += (-g.stiffness * z - g.damping * w) * invM * dt;
      x += u * dt; y += v * dt; z += w * dt;
      const p2 = x * x + y * y + z * z;
      if (p2 > mx2) {                      // at the limit: keep inside and drop the outward velocity
        const s = g.maxOffset / Math.sqrt(p2); x *= s; y *= s; z *= s;
        const nx = x / g.maxOffset, ny = y / g.maxOffset, nz = z / g.maxOffset;
        const out = u * nx + v * ny + w * nz;
        if (out > 0) { u -= out * nx; v -= out * ny; w -= out * nz; }
      }
      const s2 = u * u + v * v + w * w;
      if (s2 > mv2) { const s = g.maxSpeed / Math.sqrt(s2); u *= s; v *= s; w *= s; }
      if (x * x + y * y + z * z <= ro2 && u * u + v * v + w * w <= rs2) { x = y = z = u = v = w = 0; }
      else any = true;
      pos[j] = x; pos[j + 1] = y; pos[j + 2] = z; vel[j] = u; vel[j + 1] = v; vel[j + 2] = w;
    }
    for (let p = pulses.length - 1; p >= 0; p--) {
      pulses[p].age += dt;
      if (pulses[p].age * g.pulseSpeed - g.pulseWidth / 2 > g.pulseMaxRadius) pulses.splice(p, 1);
    }
    moving = any;
  }

  function reset() {
    pos.fill(0); vel.fill(0); pulses.length = 0;
    acc = 0; prevStamp = null; lastPulseMs = -Infinity; moving = false;
  }

  const gust = {
    get count() { return n; },
    get offsets() { return pos; }, get velocities() { return vel; },
    get pulseCount() { return pulses.length; }, get accumulator() { return acc; },
    get reducedMotion() { return reduced; },
    // No reset: an ongoing push is a damped spring that settles by itself; zeroing it would make drones jump.
    setReducedMotion(value) { reduced = Boolean(value); },
    reset,
    // Advance by dtSec of wall time in fixed steps. Returns the steps taken.
    step(dtSec) {
      if (!(dtSec > 0) || !Number.isFinite(dtSec)) return 0;
      acc += dtSec;
      let steps = 0;
      while (acc >= g.step - 1e-9 && steps < g.maxSteps) { acc -= g.step; integrate(); steps++; }
      if (acc >= g.step - 1e-9) acc = 0;   // backlog beyond 8 steps is dropped, not caught up later
      if (acc < 0) acc = 0;
      return steps;
    },
    // Same as step, from a timestamp in ms. The first call after reset only records the stamp.
    advance(nowMs) {
      if (!Number.isFinite(nowMs)) return 0;
      const last = prevStamp; prevStamp = nowMs;
      if (!moving && !pulses.length) { acc = 0; return 0; }   // idle: nothing to integrate
      return last === null ? 0 : gust.step((nowMs - last) / 1000);
    },
    // A tap. origin/normal: the point and the unit camera-forward vector frozen at tap time.
    // Returns { pushed, pulse }.
    tap({ origin, normal, basePositions, baseBrightness, nowMs = 0 }) {
      const [ox, oy, oz] = origin, [nx, ny, nz] = normal;
      // Starting from rest: time before the tap must not be integrated afterwards.
      if (!moving && !pulses.length) { prevStamp = nowMs; acc = 0; }
      const R = g.radius, norm = 1 / Math.hypot(1, g.forwardWeight);
      let pushed = 0;
      {
        const gain = reduced ? g.reducedImpulse : 1;
        for (let i = 0; i < n; i++) {
          const j = i * 3, bx = basePositions[j], by = basePositions[j + 1], bz = basePositions[j + 2];
          if (by < g.minHeight || !(baseBrightness[i] > g.minBrightness)) continue;
          const dx = bx - ox, dy = by - oy, dz = bz - oz, along = dx * nx + dy * ny + dz * nz;
          const px = dx - along * nx, py = dy - along * ny, pz = dz - along * nz;
          const r = Math.hypot(px, py, pz);
          if (r >= R) continue;
          const s = r / R, a = 1 - s * s, w = a * a;        // value and slope both zero at R
          const ramp = Math.min(1, r / g.centerRamp), inv = r > 1e-6 ? ramp / r : 0;
          const speed = g.peakSpeed * gain * w * norm * invM;
          vel[j] += speed * (px * inv + g.forwardWeight * nx);
          vel[j + 1] += speed * (py * inv + g.forwardWeight * ny);
          vel[j + 2] += speed * (pz * inv + g.forwardWeight * nz);
          pushed++;
        }
        if (pushed) {
          for (let i = 0; i < n; i++) {                      // clamp velocity; bounds then hold in integrate
            const j = i * 3, s2 = vel[j] ** 2 + vel[j + 1] ** 2 + vel[j + 2] ** 2;
            if (s2 > g.maxSpeed ** 2) { const s = g.maxSpeed / Math.sqrt(s2); vel[j] *= s; vel[j + 1] *= s; vel[j + 2] *= s; }
          }
          moving = true;
        }
      }
      let pulse = false;
      if (nowMs - lastPulseMs >= g.pulseGap) {
        if (pulses.length >= g.maxPulses) pulses.shift();
        pulses.push({ ox, oy, oz, nx, ny, nz, age: 0 });
        lastPulseMs = nowMs; pulse = true;
      }
      return { pushed, pulse };
    },
    active() { return moving || pulses.length > 0; },
    // Render arrays = base + offset, base * pulse gain. Never writes to the base arrays.
    // Optional: baseScales/outScales (size boost) and baseColors/outColors (whitening, not in reduced motion).
    compose(basePositions, baseBrightness, outPositions, outBrightness, baseScales = null, outScales = null, baseColors = null, outColors = null) {
      const gainMax = reduced ? g.pulseGainReduced : g.pulseGain, half = g.pulseWidth / 2;
      for (let k = 0; k < n * 3; k++) outPositions[k] = basePositions[k] + pos[k];
      const sizeMax = reduced ? g.pulseSizeReduced : g.pulseSize, white = reduced ? 0 : g.pulseWhite;
      if (!pulses.length) {
        for (let i = 0; i < n; i++) outBrightness[i] = baseBrightness[i];
        if (outScales) outScales.set(baseScales);
        if (outColors) outColors.set(baseColors);
        return;
      }
      for (let i = 0; i < n; i++) {
        const j = i * 3, bx = basePositions[j], by = basePositions[j + 1], bz = basePositions[j + 2];
        let gain = 1, lvl = 0;
        for (const p of pulses) {
          const dx = bx - p.ox, dy = by - p.oy, dz = bz - p.oz, along = dx * p.nx + dy * p.ny + dz * p.nz;
          const r = Math.hypot(dx - along * p.nx, dy - along * p.ny, dz - along * p.nz);
          const ring = p.age * g.pulseSpeed, t = Math.abs(r - ring) / half;
          if (t >= 1) continue;
          const bump = (1 - t * t) ** 2;                     // smooth up and down, zero slope at the edges
          const amp = smooth(p.age / g.pulseRise) * (1 - smooth((ring - g.pulseFadeStart) / (g.pulseMaxRadius - g.pulseFadeStart)));
          lvl = Math.max(lvl, bump * amp);
          gain = Math.max(gain, 1 + (gainMax - 1) * bump * amp);
        }
        outBrightness[i] = baseBrightness[i] * gain;
        if (outScales) outScales[i] = baseScales[i] * (1 + sizeMax * lvl);
        if (outColors) for (let a = j; a < j + 3; a++) outColors[a] = baseColors[a] + (1 - baseColors[a]) * white * lvl;
      }
    },
  };
  return gust;
}
