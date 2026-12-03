// Deep-sea score as plain data (phase 2 turns each row into score.js cue(...)). light = key of createDeepseaLights,
// stagger.key = key of staggerKeys(data). *_OUT rows are zero-move cues inside a motion scene whose toPose is the
// baked motion end (*_END): positions there come from the motion, and the pose chain stays continuous.
import { T, MOVE } from './constants.js';

const row = (id, startSec, endSec, fromPose, toPose, moveSec, light, cameraPreset, stagger = null) =>
  Object.freeze({ id, startSec, endSec, fromPose, toPose, moveSec, ease: 'easeInOut', light, cameraPreset, stagger });
export const CUES = Object.freeze([
  row('ground', T.ground, T.takeoff, 'P_GROUND', 'P_GROUND', 0, 'ground', 'beachFront'),
  row('takeoff', T.takeoff, T.wave, 'P_GROUND', 'P_AIR', MOVE.takeoff, 'takeoff', 'beachFront', { key: 'airRow', spread: .4 }),
  row('wave', T.wave, T.school, 'P_AIR', 'P_SEA_WAVE', MOVE.wave, 'wave', 'formationOblique', { key: 'waveSx', spread: .35 }),
  row('school', T.school, 15, 'P_SEA_WAVE', 'P_SEA_SCHOOL', MOVE.school, 'school', 'formationOblique', { key: 'schoolCluster', spread: .3 }),
  row('schoolOut', 15, T.toWhale, 'P_SEA_SCHOOL', 'P_SEA_SCHOOL_END', 0, 'school', 'formationOblique'),
  row('toWhale', T.toWhale, T.swim, 'P_SEA_SCHOOL_END', 'P_SEA_WHALE', MOVE.toWhale, 'whale', 'formationOblique', { key: 'whaleU', spread: .35 }),
  row('swim', T.swim, T.breachRise, 'P_SEA_WHALE', 'P_SEA_WHALE', 0, 'whale', 'formationOblique'),
  row('breachRise', T.breachRise, T.breachFall, 'P_SEA_WHALE', 'P_SEA_WHALE', 0, 'whale', 'formationOblique'),
  row('breachFall', T.breachFall, T.dive, 'P_SEA_WHALE', 'P_SEA_WHALE', 0, 'whale', 'beachFront'),
  row('dive', T.dive, T.toJelly, 'P_SEA_WHALE', 'P_SEA_WHALE_END', 0, 'whale', 'beachFront'),
  row('toJelly', T.toJelly, T.jelly, 'P_SEA_WHALE_END', 'P_SEA_JELLY', MOVE.toJelly, 'jelly', 'beachFront', { key: 'whaleU', spread: .35 }),
  row('jelly', T.jelly, 46, 'P_SEA_JELLY', 'P_SEA_JELLY', 0, 'jelly', 'beachFront'),
  row('jellyOut', 46, T.finale, 'P_SEA_JELLY', 'P_SEA_JELLY_END', 0, 'jelly', 'beachFront'),
  row('finale', T.finale, T.end, 'P_SEA_JELLY_END', 'P_SEA_WHALE_FINAL', MOVE.finale, 'finale', 'beachFront', { key: 'finalU', spread: .2 }),
  row('end', T.end, T.duration, 'P_SEA_WHALE_FINAL', 'P_SEA_WHALE_FINAL', 0, 'end', 'beachFront'),
]);
export const LASER_CUES = Object.freeze(['finale', 'end']);

// Per-drone stagger delays in 0..1 (score.js: a drone starts delay * spread later, moves for (1 - spread) of moveSec).
export function staggerKeys(data) {
  const n = data.count, air = data.poses.P_AIR, wave = data.meta.P_SEA_WAVE.drone, school = data.meta.P_SEA_SCHOOL.drone, whale = data.meta.P_SEA_WHALE.drone, final = data.meta.P_SEA_WHALE_FINAL.drone;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { lo = Math.min(lo, air[3 * i + 1]); hi = Math.max(hi, air[3 * i + 1]); }
  return {
    // Same rows as the countdown takeoff: lower air rows lift first.
    airRow: Float32Array.from({ length: n }, (_, i) => (air[3 * i + 1] - lo) / (hi - lo)),
    waveSx: Float32Array.from(wave.sx),                                        // audience-left first
    schoolCluster: Float32Array.from(school.clusterId, c => c / 3),           // one cluster after another
    whaleU: Float32Array.from(whale.objectId, (o, i) => o === 'whale' ? whale.u[i] : whale.s[i]), // head first; band left first
    finalU: Float32Array.from(final.objectId, (o, i) => o === 'whale' ? final.u[i] : final.s[i]),
  };
}
