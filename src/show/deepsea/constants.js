// Deep-sea show constants shared by the runtime (src/show/deepsea/*) and the offline builder
// (scripts/build-deepsea.mjs). Seconds are absolute show seconds; meters as in deepsea.json.

// Cue boundaries (the shared takeoff ends at 7.5 s, so the opening is shifted vs the plan table).
export const T = Object.freeze({
  ground: 0, takeoff: 1.5, wave: 7.5, school: 12, toWhale: 17, swim: 20, breachRise: 27,
  breachFall: 29.8, dive: 32, toJelly: 35, jelly: 38, finale: 49, end: 54, duration: 60,
});
export const MOVE = Object.freeze({ takeoff: 6, wave: 1.8, school: 1.6, toWhale: 3, toJelly: 3, finale: 3 });
// Motion fades in after arrival and out before the next move (smoothstep, position and velocity continuous).
export const RAMP = 0.6;
// [start, end] of each motion scene. A scene whose motion ends displaced is baked into an *_END pose.
export const WINDOWS = Object.freeze({
  wave: [T.wave + MOVE.wave, T.school],
  school: [T.school + MOVE.school, T.toWhale],      // ends baked: P_SEA_SCHOOL_END
  whale: [T.swim, T.toJelly],                       // ends baked: P_SEA_WHALE_END
  jelly: [T.jelly, T.finale],                       // ends baked: P_SEA_JELLY_END
  final: [T.end, T.duration],                       // end cue: the final whale holds, tail/fin beat only
});

export const WAVE = Object.freeze({ amplitude: 6, wavelength: 80, period: 3 });

// Clusters travel counterclockwise (seen from the beach) along their own scaled orbit ellipse.
export const SCHOOL = Object.freeze({
  loopSec: 8,
  // Smooth swirl field of the local position: [axis, amplitude m, spatial freq on local x, on local y, time rad/s, phase]
  swirl: [[0, 1.6, 0, .11, 2.1, 0], [0, 1.2, .07, 0, -1.4, 1.1], [1, 1.6, .1, 0, 1.8, 2.3], [1, 1.2, 0, .08, 1.2, .4], [2, 1.4, .06, .06, 1.6, .8]],
});

export const WHALE = Object.freeze({
  baseShiftX: -66.5,             // builder: the whale pose sits 66.5 m left of centre and baseShiftY higher; the band does not move
  baseShiftY: 8,
  pivot: [-66.5, 54.05, 0],      // parts.whale pivot in deepsea.json (motion reads it from the json)
  swimSpeed: 6,                  // m/s from 20 s, eased in over RAMP, until keys[0]
  beatPeriod: 1.8, tailDeg: 30, finDeg: 14, finUp: .5, finPhase: .25, counterPitchDeg: 3,
  // Body flex: offset along the whale's local up = amp * A(u) * sin(beat - TAU * waves * u), A = smooth((u - from) / (uPeduncle - from)),
  // so the wave runs head -> tail and the head (u <= from) stays still. amp in m at swim scale (scaled with the final whale).
  flex: { amp: 7, from: .3, waves: .7 },
  breachJointScale: .3,          // joints and flex scaled down to this during the breach (smooth 26-27 s)
  breachJointFrom: 26, breachJointSec: 1,
  maxPitchDeg: 38,               // nose-up pitch at the steepest rise (<= 45; lower keeps the flukes clear of the sea while low)
  fallPitchRef: 27.64, diveFlatten: .45,           // fall after the apex: pitch = atan(vy / (fallPitchRef * F)), as before
  swimPitchScale: .3, pitchFrom: 23.6, pitchSec: 1.5, // pitch x .3 while swimming/dipping, full from the climb on
  bandY: 75.5,                   // parts.band pivot y: exit/entry events are measured against it
  // Root translation keys (offset from the base pose), quintic Hermite (position, velocity, acceleration), C2.
  // Before keys[0] the whale swims level at swimSpeed (eased in over RAMP from 20 s; x 4.2 at 21 s = 6 m/s * (1 - RAMP/2)).
  // 21-23.6 s it accelerates and dips 9.6 m, 23.6-26.5 s climbs to ~17 m/s and drives into the breach, apex at 29.6 s
  // (body centre y 105), then one fall through the band that decelerates to rest at 35 s (centre x +10, y 40, as before).
  keys: [
    { t: 21, p: [4.2, 0], v: [6, 0], a: [0, 0] },
    { t: 23.6, p: [26, -9.6], v: [11, 0], a: [2.5, 5] },
    { t: 26.5, p: [56, 12], v: [10, 14], a: [0, 8] },
    { t: 29.6, p: [72, 50.95], v: [1.6, 0], a: [-.8, -16] },
    { t: 35, p: [76.5, -14.05], v: [0, 0], a: [0, 0] },
  ],
});
export const WHALE_END_OFFSET = WHALE.keys.at(-1).p; // [dx, dy] of every whale drone at 35 s (pitch 0, joints 0)

export const BAND = Object.freeze({ amplitude: 8, decay: .9, speed: 60, wavelength: 30, splashRadius: 35, splashHeight: 24, splashSec: .9 });

export const JELLY = Object.freeze({ pulses: 4, period: 2.75, contraction: .18, risePerPulse: 6, tentacleDelay: .8, sway: 5 });
export const JELLY_END_RISE = JELLY.pulses * JELLY.risePerPulse;

// Ending: the whale again, side profile, scaled about its pivot and placed high and near so that from the beach
// it sits above the bridge and fills about half of a 16:9 frame. Band = dim surface line bandClearance above the
// highest point the whale reaches during its end-cue beat (builder samples the motion).
// finale cue: dim floor during the move, then a centre-outward reveal brightness = floor + (1 - floor) *
// smoothstep(0, revealWidth, R - radius), radius = distance from the body centre / half-length, R 0 -> revealMax.
// Former jelly spares light up only once their own staggered move starts (on by spareFade of their own progress).
export const FINAL = Object.freeze({
  scale: 1.25, centre: [0, 110, 70], bandClearance: 12, bandWidth: 260, jointScale: .6, spareFade: .3,
  dimFloor: .3, revealFrom: 51.5, revealTo: 54, revealMax: 1.1, revealWidth: .15,
});

export const COLORS = Object.freeze({
  deepBlue: '#2F6BFF', cyan: '#33E1FF', seaGreen: '#6FFFD2', silver: '#DCEBFF', jellyPurple: '#9B6BFF', jellyPink: '#FF6FD8',
});
