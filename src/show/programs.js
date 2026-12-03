// Selectable shows. Programs share only the drone count and the ground/air grid.
// Program object fields are listed at createProgram in score.js.
//
// Motion hook (optional): program.motion(info, positions) => void
//   info: { sec, cue, cueIndex, cueStart, cueEnd, moveEnd, fromPose, toPose }
//     sec: show seconds, clamped to 0..durationSec; cue: the frozen cue object; cueIndex: its index;
//     cueStart/cueEnd: the cue's bounds; moveEnd: cueStart + moveSec;
//     fromPose/toPose: pose ids, keys of program.poses.
//   positions: Float32Array(3 * drones), the eased (and staggered) interpolation of the cue.
//   Edit positions in place. evaluateShow calls the hook after interpolation and before spin;
//   lights and the camera envelopes see the edited positions. It must be pure: depend only on
//   info and program data, keep no state between calls, and not keep info (it is reused).
import { createCountdownProgram } from './countdown.js';
import { createDeepseaProgram } from './deepsea/program.js';

export const DEFAULT_PROGRAM_ID = 'countdown';
export const programs = Object.freeze([
  createCountdownProgram({ id: 'countdown', label: '2027 카운트다운' }),
  createDeepseaProgram({ id: 'deepsea', label: '심해' }),
]);
export function programById(id) {
  return programs.find(p => p.id === id) ?? programs.find(p => p.id === DEFAULT_PROGRAM_ID);
}
// ?show=<id> picks the program on load; an unknown or missing id gives the default.
export function programFromSearch(search) {
  return programById(new URLSearchParams(search).get('show'));
}
