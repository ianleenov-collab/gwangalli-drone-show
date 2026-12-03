// Deep-sea lights, light(ctx, out) contract of src/show/lights.js. Pure functions of ctx.sec (absolute
// seconds), ctx.index and fixed data, so the evaluator's crossfade (previous cue at its end second) is exact.
// Palette: one main + one accent colour per scene; white-ish (silver) only for glints and splash.
// Depth: the drone shader already dims far drones (down to 0.25x), so back layers here stay >= 0.8 (one stage only).
import { hexToRgb } from '../../config/show.js';
import { hash01 } from '../math.js';
import { COLORS, T, FINAL, WINDOWS } from './constants.js';
import { smooth, jellyContraction } from './motion.js';

const C = Object.fromEntries(Object.entries(COLORS).map(([k, h]) => [k, hexToRgb(h)]));
const lerp3 = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);
const BAND_RGB = lerp3(C.deepBlue, C.cyan, .45), DEPTH_RGB = lerp3(C.cyan, C.deepBlue, .5), FLASH_RGB = lerp3(C.silver, [1, 1, 1], .6);
const clamp01 = x => x < 0 ? 0 : x > 1 ? 1 : x;
function set(out, c, b) { out.r = c[0]; out.g = c[1]; out.b = c[2]; out.brightness = b; }
function mix(out, a, c, t, b) { out.r = a[0] + (c[0] - a[0]) * t; out.g = a[1] + (c[1] - a[1]) * t; out.b = a[2] + (c[2] - a[2]) * t; out.brightness = b; }
const AIR_TOP = 141; // show.json P_AIR top row (45 + 24 * 4 m)

// Swim palette of a whale pose: lines cyan (front) -> blue (back), rings silver dimmer than the outline, eye silver,
// band blue-cyan at bandLevel. Returns role 4 for band drones so callers can add splash or dimming.
function whalePalette(meta, bandLevel) {
  const d = meta.drone;
  const role = Uint8Array.from(d.partId, p => p === 'band' ? 4 : p === 'ring' ? 2 : p === 'eye' ? 3 : 1);
  const layer = Uint8Array.from(d.layer, l => l === 'back' ? 2 : l === 'depth' ? 1 : 0);
  function paint(i, out) {
    const r = role[i], l = layer[i];
    if (r === 4) set(out, BAND_RGB, bandLevel);
    else if (r === 3) set(out, C.silver, 1);
    else if (r === 2) set(out, C.silver, l === 0 ? .6 : l === 1 ? .5 : .45);
    else if (l === 0) set(out, C.cyan, 1);
    else if (l === 1) set(out, DEPTH_RGB, .9);
    else set(out, C.deepBlue, .85);
    return r;
  }
  return paint;
}

export function createDeepseaLights(data, motion) {
  const M = data.meta;
  // School
  const sd = M.P_SEA_SCHOOL.drone, along = Float32Array.from(sd.along, v => v ?? 0), cluster = Int8Array.from(sd.clusterId, v => v ?? 0);
  // Whale scenes and the final whale
  const swimPaint = whalePalette(M.P_SEA_WHALE, .75), finalPaint = whalePalette(M.P_SEA_WHALE_FINAL, .45);
  const { splash, events } = motion.whale;
  // Final whale reveal radius: distance from the body centre / half-length, capped so that
  // every drone (fluke tips, band ends) is fully revealed when R reaches revealMax at 54 s.
  const fp = data.poses.P_SEA_WHALE_FINAL, fc = M.P_SEA_WHALE_FINAL.parts.whale.pivot, half = M.P_SEA_WHALE_FINAL.whale.length / 2;
  const cap = FINAL.revealMax - FINAL.revealWidth;
  const radius = Float32Array.from({ length: data.count }, (_, i) => Math.min(cap, Math.hypot(fp[3 * i] - fc[0], fp[3 * i + 1] - fc[1], fp[3 * i + 2] - fc[2]) / half));
  // Jelly: 1 bell, 2 rim, 3 tentacle, 0 spare
  const jd = M.P_SEA_JELLY.drone;
  const jrole = Uint8Array.from(jd.partId, p => p === 'bell' ? 1 : p === 'rim' ? 2 : p === 'tentacle' ? 3 : 0), ju = Float32Array.from(jd.u, v => v ?? 0);

  const ground = (_ctx, out) => set(out, C.deepBlue, .4);
  const takeoff = (ctx, out) => set(out, C.deepBlue, .4 + .6 * clamp01((ctx.y - .5) / (AIR_TOP - .5)));
  // Crest cyan, trough blue (same phase as the motion); sparse silver glints at crests, one hash per 0.4 s slot
  // (slots offset by 0.2 s so no cue boundary is a slot edge).
  function wave(ctx, out) {
    const h = motion.wave.height(ctx.index, ctx.sec), t = (h + 1) / 2;
    if (h > .8 && hash01(ctx.index, 'seaGlint', Math.floor((ctx.sec + .2) / .4)) < .3) { set(out, C.silver, 1); return; }
    mix(out, C.deepBlue, C.cyan, t, .55 + .45 * t);
  }
  // Sea green with a silver band running tail -> head along each cluster every 1.5 s.
  function school(ctx, out) {
    const i = ctx.index, x = (ctx.sec - T.school) / 1.5 + .25 * cluster[i], b = -1.3 + 2.6 * (x - Math.floor(x));
    // The band fades out past the head (|b| > 1) so its wrap back to the tail is seamless.
    const g = Math.exp(-(((along[i] - b) / .22) ** 2)) * (1 - smooth((Math.abs(b) - 1) / .3));
    mix(out, C.seaGreen, C.silver, g, .8 + .2 * g);
  }
  // Swim palette; the whale fades out over the last 1 s of the dive. Band splash drones flash towards white
  // (0.15 s up, 0.8 s down) at each band event.
  function whale(ctx, out) {
    const i = ctx.index, sec = ctx.sec;
    if (swimPaint(i, out) === 4) {
      let f = 0;
      for (let e = 0; e < 2; e++) {
        const w = splash[2 * i + e]; if (!w) continue;
        const tau = sec - events[e].t;
        if (tau > 0) f += w * (tau < .15 ? smooth(tau / .15) : clamp01(1 - (tau - .15) / .8));
      }
      f = Math.min(1, f);
      mix(out, BAND_RGB, FLASH_RGB, f, .75 + .25 * f);
      return;
    }
    out.brightness *= clamp01(T.toJelly - sec);
  }
  // Rim purple, inner bell pink (a little brighter when contracted), tentacles cyan flowing root -> tip (1 length / 1.5 s).
  function jelly(ctx, out) {
    const i = ctx.index, r = jrole[i];
    if (r === 0) { set(out, C.deepBlue, 0); return; }
    if (r === 2) { set(out, C.jellyPurple, 1); return; }
    if (r === 1) { set(out, C.jellyPink, .8 + .2 * jellyContraction(ctx.sec)); return; }
    const x = ju[i] - (ctx.sec - WINDOWS.jelly[0]) / 1.5;
    set(out, C.cyan, .35 + .65 * (.5 + .5 * Math.cos(2 * Math.PI * x)));
  }
  // Final whale: dim floor while it forms, then centre-outward reveal to the full swim palette.
  // Drones that were unlit jelly spares (same drone order in P_SEA_JELLY_END) stay off until their own staggered
  // move starts, then fade in over the first FINAL.spareFade of their own move progress (score.js stagger).
  function finale(ctx, out) {
    const i = ctx.index, R = FINAL.revealMax * clamp01((ctx.sec - FINAL.revealFrom) / (FINAL.revealTo - FINAL.revealFrom));
    finalPaint(i, out);
    out.brightness *= FINAL.dimFloor + (1 - FINAL.dimFloor) * smooth((R - radius[i]) / FINAL.revealWidth);
    if (jrole[i] === 0) {
      const st = ctx.cue.stagger, sp = st ? st.spread : 0;
      const own = clamp01((ctx.localSec / ctx.cue.moveSec - (st ? st.delays[i] * sp : 0)) / (1 - sp));
      out.brightness *= smooth(own / FINAL.spareFade);
    }
  }
  const end = (ctx, out) => { finalPaint(ctx.index, out); };
  return { ground, takeoff, wave, school, whale, jelly, finale, end, radius };
}
