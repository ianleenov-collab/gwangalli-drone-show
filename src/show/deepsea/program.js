// The deep-sea program (60 s, 1,000 drones): score.js cues from cues.js, motion hook, lights, camera samples.
import { cue, createProgram } from '../score.js';
import { hexToRgb } from '../../config/show.js';
import { deepsea } from './data.js';
import { createDeepseaMotion } from './motion.js';
import { createDeepseaLights } from './lights.js';
import { CUES, LASER_CUES, staggerKeys } from './cues.js';
import { T, COLORS, WHALE, WINDOWS, JELLY } from './constants.js';

const luminance = c => .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
// Seconds the camera envelope must include besides every 0.5 s: breach apex, band exit/entry, tail and fin
// extremes, jelly full contraction and full relaxation, final-whale tail and fin extremes.
function requiredSec(motion) {
  const out = [WHALE.keys.find(k => k.p[1] === Math.max(...WHALE.keys.map(q => q.p[1]))).t, ...motion.whale.events.map(e => e.t)];
  const [w0, w1] = WINDOWS.whale, half = WHALE.beatPeriod / 2;
  for (let t = w0 + WHALE.beatPeriod / 4; t < w1; t += half) out.push(t);                       // tail extremes
  for (let t = w0 + WHALE.beatPeriod * (.25 - WHALE.finPhase); t < w1; t += half) if (t > w0) out.push(t); // fin extremes
  for (let t = WINDOWS.jelly[0]; t <= WINDOWS.jelly[1]; t += JELLY.period / 2) out.push(t);       // jelly relaxed / contracted
  for (let t = WINDOWS.final[0] + WHALE.beatPeriod / 4; t < WINDOWS.final[1]; t += half) out.push(t);  // final tail extremes
  for (let t = WINDOWS.final[0] + half; t < WINDOWS.final[1]; t += half) out.push(t);                         // final fin extremes
  return out.sort((a, b) => a - b);
}
// Program plus its motion and lights (checks and previews use them directly).
export function buildDeepsea({ id = 'deepsea', label = '심해', data = deepsea } = {}) {
  const motion = createDeepseaMotion(data), lights = createDeepseaLights(data, motion), keys = staggerKeys(data);
  const cues = CUES.map(c => cue(c.id, c.startSec, c.endSec, c.fromPose, c.toPose, c.moveSec, c.ease, lights[c.light], c.cameraPreset,
    { stagger: c.stagger && { key: keys[c.stagger.key], spread: c.stagger.spread } }));
  const program = createProgram({
    id, label, durationSec: T.duration, cues, poses: data.poses,
    meta: { sectors: new Array(data.count).fill('SEA') },
    spin: [],
    laserCues: LASER_CUES,
    // Silver glints/splash and white follow the temperature slider; reference luminance = the cyan main colour.
    temperature: { whites: [[220, 235, 255], [255, 255, 255]], luminance: luminance(hexToRgb(COLORS.cyan)) },
    camera: { center: [0, 95, 0], sampleStepSec: .5, requiredSec: requiredSec(motion) },
    // No neighbour links in these poses: default sprite size (drones.js treats a missing entry as not edge-sized).
    beadSpacing: {},
    motion: motion.hook,
  });
  return { program, motion, lights };
}
export const createDeepseaProgram = opts => buildDeepsea(opts).program;
