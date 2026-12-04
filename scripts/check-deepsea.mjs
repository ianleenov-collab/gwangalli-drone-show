// Deep-sea program checks (node scripts/check-deepsea.mjs). Exit code 1 on any failure; flags are reported only.
import { evaluateShow, allocFrame } from '../src/show/evaluate.js';
import { buildDeepsea } from '../src/show/deepsea/program.js';
import { deepsea } from '../src/show/deepsea/data.js';
import { WINDOWS, T, BAND, FINAL } from '../src/show/deepsea/constants.js';
import { show } from '../src/config/show.js';
import { fitCameras, projector, cueEnvelopes } from './lib/deepsea-view.mjs';
import { formationDistance } from '../src/camera/rig.js';
import { programById } from '../src/show/programs.js';

const { program, motion } = buildDeepsea();
const N = deepsea.count, failures = [], report = [];
const fail = m => failures.push(m), note = m => report.push(m);
const snap = (t, f = allocFrame()) => { evaluateShow(program, t, f); return { p: Float64Array.from(f.positions), b: Float64Array.from(f.brightness), c: Float64Array.from(f.colors), cue: f.cue.id }; };
const maxDiff = (a, b) => { let m = 0; for (let k = 0; k < a.length; k++) m = Math.max(m, Math.abs(a[k] - b[k])); return m; };

// 1. Purity: same second -> same output after arbitrary prior calls and after seeking backwards.
{
  const shared = allocFrame(), times = [4, 11, 15.5, 22.3, 28.1, 29.6, 31.9, 33.7, 40.2, 47.5, 52, 58];
  const order = [...times, ...times.slice().reverse(), 0, 60, 35, 17, 49, ...times];
  let worst = 0;
  for (const t of order) { const a = snap(t, shared), b = snap(t); worst = Math.max(worst, maxDiff(a.p, b.p), maxDiff(a.b, b.b), maxDiff(a.c, b.c)); }
  for (const t of times) { snap(59.9, shared); const back = snap(t, shared), fresh = snap(t); worst = Math.max(worst, maxDiff(back.p, fresh.p), maxDiff(back.b, fresh.b)); }
  (worst === 0 ? note : fail)('purity: max difference ' + worst);
}
// 2. Continuity at every cue boundary, motion window edge and splash start/end (position and velocity, eps 0.1 ms).
{
  const e = 1e-4, edges = new Set(program.cues.slice(1).map(c => c.startSec));
  for (const w of Object.values(WINDOWS)) edges.add(w[0]).add(w[1]);
  for (const ev of motion.whale.events) edges.add(ev.t).add(ev.t + BAND.splashSec);
  edges.add(T.dive); edges.delete(Infinity); // T.duration stays: the clock stops there (held frame after it)
  let worstP = [0], worstV = [0];
  for (const b of [...edges].sort((x, y) => x - y)) {
    const a2 = snap(b - 2 * e).p, a1 = snap(b - e).p, b1 = snap(b + e).p, b2 = snap(b + 2 * e).p;
    let dp = 0, dv = 0;
    for (let k = 0; k < 3 * N; k++) {
      const vl = (a1[k] - a2[k]) / e, vr = (b2[k] - b1[k]) / e;
      dp = Math.max(dp, Math.abs(a1[k] + vl * e - (b1[k] - vr * e))); dv = Math.max(dv, Math.abs(vl - vr));
    }
    if (dp > worstP[0]) worstP = [dp, b]; if (dv > worstV[0]) worstV = [dv, b];
    if (dp > .02 || dv > 1.5) fail(`continuity at ${b} s: position gap ${dp.toFixed(4)} m, velocity jump ${dv.toFixed(3)} m/s`);
  }
  note(`continuity: ${edges.size} edges, worst position gap ${worstP[0].toFixed(4)} m at ${worstP[1]} s, worst velocity jump ${worstV[0].toFixed(3)} m/s at ${worstV[1]} s`);
}
// 2b. Lights continuous at every cue boundary (colour x brightness, +/-0.1 ms; crossfades start from the previous light).
{
  let worst = [0, ''];
  for (const c of program.cues.slice(1)) {
    const a = snap(c.startSec - 1e-4), b = snap(c.startSec + 1e-4); let d = 0;
    for (let i = 0; i < N; i++) for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(a.c[3 * i + k] * a.b[i] - b.c[3 * i + k] * b.b[i]));
    if (d > worst[0]) worst = [d, c.id];
    if (d > .02) fail(`light jump ${d.toFixed(3)} at ${c.id} (${c.startSec} s)`);
  }
  note(`light continuity: ${program.cues.length - 1} cue boundaries, worst colour x brightness jump ${worst[0].toFixed(4)} (${worst[1]})`);
}
// 2c. The registered program is this one; the oblique framing is already widened for the breach before 27 s.
{
  const registered = programById('deepsea');
  if (registered.id !== 'deepsea' || registered.cues.map(c => c.id).join() !== program.cues.map(c => c.id).join()) fail('programs.js deepsea is not the deep-sea score');
  for (const aspect of [16 / 9, 390 / 844]) {
    const swim = formationDistance(registered, aspect, 26.9), breach = Math.max(...[27.5, 28.5, 29.6].map(t => formationDistance(registered, aspect, t)));
    (swim >= breach - 1e-6 ? note : fail)(`oblique distance at 26.9 s ${swim.toFixed(0)} m >= breach ${breach.toFixed(0)} m (aspect ${aspect.toFixed(2)})`);
  }
}
// 3. Baked ends: motion end state == *_END pose.
for (const [scene, pose, at] of [['school', 'P_SEA_SCHOOL_END', WINDOWS.school[1]], ['whale', 'P_SEA_WHALE_END', WINDOWS.whale[1]], ['jelly', 'P_SEA_JELLY_END', WINDOWS.jelly[1]]]) {
  const base = deepsea.poses[pose.replace('_END', '')], out = Float64Array.from(base);
  motion[scene].apply(at, out);
  const d = maxDiff(out, deepsea.poses[pose]);
  (d < 1e-3 ? note : fail)(`${scene} motion at ${at} s vs ${pose}: max difference ${d.toExponential(2)} m`);
}
// 3b. Final whale (finale/end): scale and placement, band clearance and no travel over the end-cue beat,
// beachFront framing on 1280x720 and 390x844 (whale above the bridge and the horizon), live joints, lights.
{
  const F = deepsea.meta.P_SEA_WHALE_FINAL, fp = deepsea.poses.P_SEA_WHALE_FINAL, kind = motion.final.kind;
  const scale = F.whale.length / deepsea.meta.P_SEA_WHALE.whale.length;
  let x0 = Infinity, x1 = -Infinity; for (let i = 0; i < N; i++) if (kind[i] && kind[i] !== 5) { x0 = Math.min(x0, fp[3 * i]); x1 = Math.max(x1, fp[3 * i]); }
  const others = [...kind].filter(k => k === 0).length;
  (Math.abs(scale - FINAL.scale) < 1e-3 && Math.abs((x0 + x1) / 2) < 1 && F.whale.headX > F.whale.tailTipX && F.whale.headDirection[0] === 1 ? note : fail)
    (`final whale: scale ${scale.toFixed(3)}, x ${x0.toFixed(1)}..${x1.toFixed(1)} m (centre ${((x0 + x1) / 2).toFixed(2)}), head +x, ${N - others} drones in whale/band, ${others} spares`);
  let gap = Infinity, low = Infinity, travel = 0, spareLit = 0;
  for (let t = T.end; t <= T.duration + 1e-9; t += .05) {
    const f = snap(Math.min(t, T.duration)); let top = -Infinity, band = Infinity;
    for (let i = 0; i < N; i++) {
      const y = f.p[3 * i + 1];
      if (kind[i] === 5) band = Math.min(band, y); else if (kind[i]) { top = Math.max(top, y); low = Math.min(low, y); }
      // No travel: body drones only flex along local up (y; the final whale has no pitch), band drones do not move.
      if (kind[i] === 1 || kind[i] === 5) travel = Math.max(travel, Math.abs(f.p[3 * i] - fp[3 * i]), kind[i] === 5 ? Math.abs(y - fp[3 * i + 1]) : 0, Math.abs(f.p[3 * i + 2] - fp[3 * i + 2]));
      if (!kind[i] && f.b[i] > .01) spareLit++;
    }
    gap = Math.min(gap, band - top);
  }
  (gap >= FINAL.bandClearance && travel < 1e-6 && !spareLit ? note : fail)
    (`end hold: band >= ${gap.toFixed(2)} m above the whale top (need ${FINAL.bandClearance}), body x/z and band travel ${travel.toExponential(1)} m, lit spares ${spareLit}, lowest whale y ${low.toFixed(1)} m`);
  const envs = cueEnvelopes(program), end = program.cues.find(c => c.id === 'end').index, B = show.world.bridge;
  for (const [W, H] of [[1280, 720], [390, 844]]) {
    const cam = fitCameras(envs[end], W / H).beachFront, proj = projector(cam, W, H);
    let sx0 = Infinity, sx1 = -Infinity, sy0 = Infinity, sy1 = -Infinity, wy1 = -Infinity;
    for (const t of [T.end, 54.65, 55.3, 55.95, 57.25, 58.55, 59.2, T.duration]) {
      const f = snap(t);
      for (let i = 0; i < N; i++) if (f.b[i] > .01) {
        const q = proj(f.p[3 * i], f.p[3 * i + 1], f.p[3 * i + 2]);
        sx0 = Math.min(sx0, q.x); sx1 = Math.max(sx1, q.x); sy0 = Math.min(sy0, q.y); sy1 = Math.max(sy1, q.y);
        if (kind[i] !== 5) wy1 = Math.max(wy1, q.y);
      }
    }
    // Whale screen width from the rest pose (whale drones only).
    let wx0 = Infinity, wx1 = -Infinity; for (let i = 0; i < N; i++) if (kind[i] && kind[i] !== 5) { const q = proj(fp[3 * i], fp[3 * i + 1], fp[3 * i + 2]); wx0 = Math.min(wx0, q.x); wx1 = Math.max(wx1, q.x); }
    const tower = Math.min(...[-B.towerX, B.towerX].map(x => proj(x, B.towerH, B.z).y)), deck = proj(0, B.deckY, B.z).y, horizon = proj(0, show.audience.eye, -1e7).y;
    const margin = Math.min(sx0, W - sx1, sy0, H - sy1) / Math.min(W, H), width = (wx1 - wx0) / W;
    const ok = margin > .02 && wy1 < Math.min(tower, deck, horizon) - .03 * H && (W < H || (width > .4 && width < .65));
    (ok ? note : fail)(`final framing beachFront ${W}x${H} (vfov ${(cam.vfov * 180 / Math.PI).toFixed(0)} deg): whale width ${(width * 100).toFixed(0)}% of frame, min edge margin ${(margin * 100).toFixed(1)}%, whale bottom y ${wy1.toFixed(0)} px vs bridge tower tops ${tower.toFixed(0)} / deck ${deck.toFixed(0)} / horizon ${horizon.toFixed(0)} px`);
    if (W < H) {
      const far = (k, pv) => { let best = -1, bd = -1; for (let i = 0; i < N; i++) if (kind[i] === k) { const d = Math.hypot(fp[3 * i] - pv[0], fp[3 * i + 1] - pv[1], fp[3 * i + 2] - pv[2]); if (d > bd) { bd = d; best = i; } } return best; };
      const tips = { 2: far(2, F.parts.tail.pivot), 3: far(3, F.parts.finR.pivot), 4: far(4, F.parts.finL.pivot) };
      const out = new Float64Array(3 * N), r = {};
      for (const [k, i] of Object.entries(tips)) { let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
        for (let t = 55; t <= 59; t += .02) { out.set(fp); motion.final.apply(t, out); const q = proj(out[3 * i], out[3 * i + 1], out[3 * i + 2]); lo = [Math.min(lo[0], q.x), Math.min(lo[1], q.y)]; hi = [Math.max(hi[0], q.x), Math.max(hi[1], q.y)]; }
        r[k] = Math.hypot(hi[0] - lo[0], hi[1] - lo[1]); }
      (r[2] >= 8 ? note : fail)(`end joint tip motion beachFront ${W}x${H}: tail ${r[2].toFixed(1)} px, finR ${r[3].toFixed(1)} px, finL ${r[4].toFixed(1)} px`);
    }
  }
}
// 3c. Clock stop at 60 s: the end-cue beat has ramped out, so joint drones have ~zero velocity at the last frame.
{
  const kind = motion.final.kind, h = 1e-4, a = snap(T.duration - h).p, b = snap(T.duration).p; // backward difference, 0.1 ms
  let v = 0, peak = 0;
  for (let i = 0; i < N; i++) if (kind[i] >= 2 && kind[i] <= 4) v = Math.max(v, Math.hypot(b[3 * i] - a[3 * i], b[3 * i + 1] - a[3 * i + 1], b[3 * i + 2] - a[3 * i + 2]) / h);
  for (let t = 58; t < T.duration; t += .05) { const p = snap(t).p, q = snap(t + h).p; for (let i = 0; i < N; i++) if (kind[i] >= 2 && kind[i] <= 4) peak = Math.max(peak, Math.hypot(q[3 * i] - p[3 * i], q[3 * i + 1] - p[3 * i + 1], q[3 * i + 2] - p[3 * i + 2]) / h); }
  (v < .05 ? note : fail)(`clock stop: joint drone speed at ${T.duration} s ${v.toExponential(1)} m/s (need < 0.05; peak in 58-60 s ${peak.toFixed(1)} m/s)`);
}
// 3d. Finale: former jelly spares (unlit in P_SEA_JELLY_END) stay dark until their own staggered move starts.
{
  const cue = program.cues.find(c => c.id === 'finale'), st = cue.stagger, spare = deepsea.meta.P_SEA_JELLY.drone.partId.map(p => p === 'spare');
  let waiting = 0, worst = 0, lit = 0;
  for (let t = cue.startSec; t <= cue.startSec + cue.moveSec + 1e-9; t += 1 / 24) {
    const f = snap(t), pr = (t - cue.startSec) / cue.moveSec;
    for (let i = 0; i < N; i++) if (spare[i]) {
      const own = (pr - st.delays[i] * st.spread) / (1 - st.spread);
      if (own <= 0) { waiting++; worst = Math.max(worst, f.b[i]); } else if (f.b[i] > .01) lit++;
    }
  }
  (worst === 0 && waiting > 0 && lit > 0 ? note : fail)(`finale spares: ${spare.filter(Boolean).length} former jelly spares, ${waiting} not-yet-moving samples in ${cue.startSec}-${cue.startSec + cue.moveSec} s, max brightness ${worst} (need 0); ${lit} lit samples once moving`);
}
// 4-6. Whole show sampled every 1/12 s: finite coordinates, sea clearance, flashing, min distance.
const STEP = 1 / 12, frames = [];
for (let k = 0; k * STEP <= T.duration + 1e-9; k++) frames.push(snap(Math.min(T.duration, k * STEP)));
{
  let bad = 0, minY = [Infinity];
  frames.forEach((f, k) => { for (let i = 0; i < N; i++) { const y = f.p[3 * i + 1]; if (!Number.isFinite(f.p[3 * i]) || !Number.isFinite(y) || !Number.isFinite(f.p[3 * i + 2])) bad++; if (k * STEP > T.wave && y < minY[0]) minY = [y, k * STEP, f.cue]; } });
  (bad ? fail : note)('finite coordinates: ' + (bad ? bad + ' non-finite' : 'all finite') + ` (${frames.length} frames)`);
  (minY[0] >= 2 ? note : fail)(`lowest drone y ${minY[0].toFixed(2)} m at ${minY[1].toFixed(2)} s (${minY[2]}); after takeoff; must stay >= 2 m above the sea`);
}
{
  const ev = motion.whale.events;
  (ev.length === 2 && ev[0].kind === 'exit' && ev[1].kind === 'entry' && ev[0].t < ev[1].t ? note : fail)
    (`band events: ${ev.map((e, n) => `${e.kind} t ${e.t.toFixed(3)} s x ${e.x.toFixed(1)} m, ${[...Array(N).keys()].filter(i => motion.whale.splash[2 * i + n] > 0).length} splash drones`).join('; ')}`);
}
{
  let worst = [0];
  for (let k = 0; k < frames.length; k++) for (let d = 1; d <= 4 && k + d < frames.length; d++) {
    const a = frames[k].b, b = frames[k + d].b; let lit = 0, big = 0;
    for (let i = 0; i < N; i++) { if (Math.max(a[i], b[i]) > .05) lit++; if (Math.abs(a[i] - b[i]) > .5) big++; }
    const share = lit ? big / lit : 0;
    if (share > worst[0]) worst = [share, k * STEP, d * STEP];
  }
  (worst[0] < .25 ? note : fail)(`flashing: max share of lit drones changing > 0.5 within 1/3 s = ${(worst[0] * 100).toFixed(1)}% at ${worst[1].toFixed(2)} s`);
  // Same metric on the countdown show (report; it has to stay under 25 % too).
  const cd = programById('countdown'), f = allocFrame(), bs = [];
  for (let k = 0; k * STEP <= cd.durationSec + 1e-9; k++) { evaluateShow(cd, Math.min(cd.durationSec, k * STEP), f); bs.push(Float64Array.from(f.brightness)); }
  let cw = [0, 0];
  for (let k = 0; k < bs.length; k++) for (let d = 1; d <= 4 && k + d < bs.length; d++) {
    let lit = 0, big = 0; for (let i = 0; i < N; i++) { if (Math.max(bs[k][i], bs[k + d][i]) > .05) lit++; if (Math.abs(bs[k][i] - bs[k + d][i]) > .5) big++; }
    if (lit && big / lit > cw[0]) cw = [big / lit, k * STEP];
  }
  // Report only: the countdown is not this script's show (its worst is a one-off switch-on at the 29 s burst, not a repeated flash).
  note(`flashing (countdown, same metric, report only): max share ${(cw[0] * 100).toFixed(1)}% at ${cw[1].toFixed(2)} s${cw[0] < .25 ? '' : ' WARN >= 25%'}`);
}
{
  const per = new Map();
  for (let k = 0; k < frames.length; k += 1) {
    const p = frames[k].p; let m = Infinity;
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) { const d = (p[3 * i] - p[3 * j]) ** 2 + (p[3 * i + 1] - p[3 * j + 1]) ** 2 + (p[3 * i + 2] - p[3 * j + 2]) ** 2; if (d < m) m = d; }
    const cue = frames[k].cue, cur = per.get(cue);
    if (!cur || Math.sqrt(m) < cur[0]) per.set(cue, [Math.sqrt(m), k * STEP]);
  }
  note('min distance per cue (every 1/12 s; flag < 0.8 m): ' + [...per].map(([c, [d, t]]) => `${c} ${d.toFixed(2)}${d < .8 ? ' FLAG' : ''} @${t.toFixed(2)}`).join(', '));
}
// 7. Tail, fin tip and body-flex screen motion from the joints and flex alone (root transform removed), 390x844 portrait.
{
  const envs = cueEnvelopes(program), swim = program.cues.find(c => c.id === 'swim').index, W = 390, H = 844;
  const cams = { oblique: fitCameras(envs[swim], W / H).formationOblique, beach: fitCameras(envs[swim], W / H).beachFront };
  const kind = motion.whale.kind, base = deepsea.poses.P_SEA_WHALE, parts = deepsea.meta.P_SEA_WHALE.parts;
  const far = (k, pivot) => { let best = -1, bd = -1; for (let i = 0; i < N; i++) if (kind[i] === k) { const d = Math.hypot(base[3 * i] - pivot[0], base[3 * i + 1] - pivot[1], base[3 * i + 2] - pivot[2]); if (d > bd) { bd = d; best = i; } } return best; };
  // flex = the outline drone nearest the peduncle (largest u of the rigid-body kind): its motion is the body wave alone.
  let ped = -1; for (let i = 0; i < N; i++) if (kind[i] === 1 && (ped < 0 || motion.whale.flexU[i] > motion.whale.flexU[ped])) ped = i;
  const tips = { tail: far(2, parts.tail.pivot), finR: far(3, parts.finR.pivot), finL: far(4, parts.finL.pivot), flex: ped };
  // Tail tip peak-to-peak before W1 (tail 22 deg, 2.6 s beat, rigid body; same 390x844 framings): must grow >= 1.3x.
  const OLD_TAIL = { oblique: 22.9, beach: 19.8 };
  const withJ = new Float64Array(3 * N), noJ = new Float64Array(3 * N);
  for (const [name, cam] of Object.entries(cams)) {
    const proj = projector(cam, W, H), r = {};
    for (const key of Object.keys(tips)) r[key] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let t = 21; t <= 26.5; t += .02) {
      motion.whale.apply(t, withJ); motion.whale.apply(t, noJ, false);
      for (const [key, i] of Object.entries(tips)) {
        const a = proj(withJ[3 * i], withJ[3 * i + 1], withJ[3 * i + 2]), b = proj(noJ[3 * i], noJ[3 * i + 1], noJ[3 * i + 2]);
        const dx = a.x - b.x, dy = a.y - b.y, q = r[key];
        q[0] = Math.min(q[0], dx); q[1] = Math.max(q[1], dx); q[2] = Math.min(q[2], dy); q[3] = Math.max(q[3], dy);
      }
    }
    const txt = Object.entries(r).map(([k, q]) => {
      const pp = Math.hypot(q[1] - q[0], q[3] - q[2]);
      if (name === 'oblique' && pp < 8) fail(`${k} tip moves ${pp.toFixed(1)} px < 8 px`);
      if (k === 'tail' && pp < 1.3 * OLD_TAIL[name]) fail(`${name} tail tip ${pp.toFixed(1)} px < 1.3 x old ${OLD_TAIL[name]} px`);
      return `${k} ${pp.toFixed(1)} px` + (k === 'tail' ? ` (old ${OLD_TAIL[name]}, x${(pp / OLD_TAIL[name]).toFixed(2)})` : k === 'flex' ? ' (old 0, rigid body)' : '');
    });
    note(`joint tip motion, swim framing ${name} ${W}x${H} (vfov ${(cam.vfov * 180 / Math.PI).toFixed(0)} deg${cam.distance ? ', distance ' + cam.distance.toFixed(0) + ' m' : ''}): ${txt.join(', ')}`);
  }
}
console.log(report.map(r => '  ok   ' + r).join('\n'));
if (failures.length) { console.log(failures.map(f => '  FAIL ' + f).join('\n')); process.exit(1); }
console.log('check-deepsea: all checks passed');
