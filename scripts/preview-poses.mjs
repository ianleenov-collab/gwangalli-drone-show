// Shape self-review: renders each deep-sea pose as white dots on black (800x500 PNG, no dependencies).
// Motion mode: node scripts/preview-poses.mjs --motion [22,24,28.5,...] renders evaluated show frames (motion and
// per-drone colours from src/show/deepsea) from the camera of each second's cue into <out>/motion/:
// left 390x844 phone, right 800x450 desktop, both fitted to the cue's lit envelope (scripts/lib/deepsea-view.mjs).
// Views: (a) beach eye (0,4,260) looking at (0,95,0), 60 deg vertical FOV;
//        (b) oblique camera, yaw -15 deg, pitch 14 deg, distance fitted to the lit points like the app.
// Spare (unlit) drones are drawn dark gray. Output: C:\dev\landingthon-preview\ (or argv[2]).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { join } from 'node:path';
import { show } from '../src/config/show.js';

const W = 800, H = 500, VFOV = 60 * Math.PI / 180, outDir = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'C:/dev/landingthon-preview';
const data = JSON.parse(readFileSync(new URL('../src/data/deepsea.json', import.meta.url), 'utf8'));
mkdirSync(outDir, { recursive: true });

const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = buf => { let c = 0xFFFFFFFF; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function chunk(type, body) {
  const len = Buffer.alloc(4), crc = Buffer.alloc(4), tb = Buffer.concat([Buffer.from(type, 'ascii'), body]);
  len.writeUInt32BE(body.length); crc.writeUInt32BE(crc32(tb)); return Buffer.concat([len, tb, crc]);
}
function png(gray) { // 8-bit grayscale
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 0;
  const raw = Buffer.alloc((W + 1) * H);
  for (let y = 0; y < H; y++) { raw[y * (W + 1)] = 0; for (let x = 0; x < W; x++) raw[y * (W + 1) + 1 + x] = gray[y * W + x]; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(...a); return a.map(v => v / l); };
function camera(eye, target, vfov = VFOV) {
  const f = norm(sub(target, eye)), r = norm(cross(f, [0, 1, 0])), u = cross(r, f);
  const tanV = Math.tan(vfov / 2), tanH = tanV * W / H;
  return p => {
    const d = sub(p, eye), z = dot(d, f); if (z < 1) return null;
    return { x: W / 2 + dot(d, r) / z / tanH * W / 2, y: H / 2 - dot(d, u) / z / tanV * H / 2, z, pxPerM: H / 2 / (z * tanV) };
  };
}
function render(points, values, cam, file) {
  const img = new Float32Array(W * H);
  points.forEach((p, i) => {
    const s = cam(p); if (!s) return;
    const rad = Math.max(1.1, Math.min(3, .9 * s.pxPerM)), v = values[i];
    for (let y = Math.floor(s.y - rad - 1); y <= Math.ceil(s.y + rad + 1); y++) for (let x = Math.floor(s.x - rad - 1); x <= Math.ceil(s.x + rad + 1); x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const a = Math.max(0, Math.min(1, rad + .5 - Math.hypot(x - s.x, y - s.y)));
      img[y * W + x] = Math.max(img[y * W + x], a * v);
    }
  });
  writeFileSync(join(outDir, file), png(Uint8Array.from(img, v => Math.round(v))));
  return file;
}
// Oblique distance: same fit rule as src/camera/rig.js fitEnvelope (60 deg FOV, 1.12 margin) for this aspect.
const center = [0, 95, 0], yaw = -15 * Math.PI / 180, pitch = 14 * Math.PI / 180;
function obliqueEye(lit) {
  const tanV = Math.tan(VFOV / 2), tanH = tanV * W / H, sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
  let distance = 60;
  for (const q of lit) {
    const x = q[0] - center[0], y = q[1] - center[1], z = q[2] - center[2], along = x * sy + z * cy;
    const px = x * cy - z * sy, py = y * cp - along * sp, pz = along * cp + y * sp;
    distance = Math.max(distance, Math.abs(px) * 1.12 / tanH + pz, Math.abs(py) * 1.12 / tanV + pz);
  }
  return { eye: [center[0] + distance * cp * Math.sin(yaw), center[1] + distance * sp, center[2] + distance * cp * Math.cos(yaw)], distance };
}
function pngRGB(rgb, w, h) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((3 * w + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (3 * w + 1)] = 0; for (let x = 0; x < 3 * w; x++) raw[y * (3 * w + 1) + 1 + x] = rgb[y * 3 * w + x]; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const motionAt = process.argv.indexOf('--motion');
if (motionAt >= 0) {
  const { buildDeepsea } = await import('../src/show/deepsea/program.js');
  const { evaluateShow, allocFrame } = await import('../src/show/evaluate.js');
  const { fitCameras, projector, cueEnvelopes } = await import('./lib/deepsea-view.mjs');
  const secs = (process.argv[motionAt + 1] || '22,24,28.5,29.6,31,34,40,41.4,51').split(',').map(Number);
  const { program } = buildDeepsea(), envs = cueEnvelopes(program), frame = allocFrame(), dir = join(outDir, 'motion');
  mkdirSync(dir, { recursive: true });
  const panels = [{ w: 390, h: 844, x0: 0, rMax: 2.5 }, { w: 800, h: 450, x0: 400, rMax: 3 }], IW = 1200, IH = 844, done = [];
  for (const sec of secs) {
    evaluateShow(program, sec, frame);
    const cue = program.cues[frame.cue.index], img = new Float32Array(IW * IH * 3);
    for (let k = 0; k < IW * IH; k++) { img[3 * k] = 7; img[3 * k + 1] = 11; img[3 * k + 2] = 20; }
    for (const pn of panels) {
      const cam = fitCameras(envs[cue.index], pn.w / pn.h)[cue.cameraPreset], proj = projector(cam, pn.w, pn.h);
      // Scenery reference (dim): horizon at eye level, bridge deck and tower lines (show.world.bridge).
      const Bw = show.world.bridge, seg = (a, b, g) => { for (let k = 0; k <= 400; k++) { const u = k / 400, q = proj(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u);
        if (!q) continue; const x = Math.round(q.x), y = Math.round(q.y); if (x >= 0 && y >= 0 && x < pn.w && y < pn.h) for (let c = 0; c < 3; c++) img[3 * (y * IW + pn.x0 + x) + c] = g; } };
      seg([-3e7, show.audience.eye, -1e7], [3e7, show.audience.eye, -1e7], 45);
      seg([-Bw.halfSpan, Bw.deckY, Bw.z], [Bw.halfSpan, Bw.deckY, Bw.z], 60);
      for (const x of [-Bw.towerX, Bw.towerX]) seg([x, 0, Bw.z], [x, Bw.towerH, Bw.z], 60);
      for (let i = 0; i < data.count; i++) {
        const b = frame.brightness[i]; if (b <= .01) continue;
        const s = proj(frame.positions[3 * i], frame.positions[3 * i + 1], frame.positions[3 * i + 2]); if (!s) continue;
        // Shader-like depth cue: near x1.15 .. far x0.25 over +-60 m around the focus depth.
        const t = (Math.max(-1, Math.min(1, (s.depth - s.focus) / 60)) + 1) / 2, gain = 1.15 + (.25 - 1.15) * t;
        const rad = Math.max(1, Math.min(pn.rMax, .9 * s.pxPerM)), v = Math.min(1.2, b * gain) * 255;
        for (let y = Math.floor(s.y - rad - 1); y <= Math.ceil(s.y + rad + 1); y++) for (let x = Math.floor(s.x - rad - 1); x <= Math.ceil(s.x + rad + 1); x++) {
          if (x < 0 || y < 0 || x >= pn.w || y >= pn.h) continue;
          const a = Math.max(0, Math.min(1, rad + .5 - Math.hypot(x - s.x, y - s.y))), o = 3 * (y * IW + pn.x0 + x);
          for (let c = 0; c < 3; c++) img[o + c] = Math.max(img[o + c], a * v * frame.colors[3 * i + c]);
        }
      }
      for (let y = 0; y < pn.h; y++) { const o = 3 * (y * IW + pn.x0 + pn.w); if (pn.x0 === 0) for (let c = 0; c < 3; c++) img[o + c] = 60; }
    }
    const file = 'motion_' + sec.toFixed(1).replace('.', '_') + '_' + cue.id + '_' + cue.cameraPreset + '.png';
    writeFileSync(join(dir, file), pngRGB(Uint8Array.from(img, v => Math.min(255, Math.round(v))), IW, IH));
    done.push(file);
  }
  console.log('Wrote to ' + dir + ':\n  ' + done.join('\n  '));
  process.exit(0);
}
const beach = camera([0, 4, 260], center);
const written = [];
for (const name of data.order) {
  const flat = data.poses[name], d = data.meta[data.meta[name].endOf ?? name].drone; // *_END poses share their base pose's metadata
  const pts = Array.from({ length: data.count }, (_, i) => flat.slice(i * 3, i * 3 + 3));
  const variants = [['', i => d.partId[i] === 'spare' ? 70 : 255]];
  if (name === 'P_SEA_WHALE') variants.push(['_silhouette', i => ['outline', 'finL', 'finR', 'tail'].includes(d.partId[i]) ? 255 : 0]);
  for (const [suffix, value] of variants) {
    const values = pts.map((_, i) => value(i));
    const lit = pts.filter((_, i) => values[i] > 100), ob = obliqueEye(lit);
    written.push(render(pts, values, beach, name + suffix + '_beach.png'));
    written.push(render(pts, values, camera(ob.eye, center), name + suffix + '_oblique.png') + ' (distance ' + ob.distance.toFixed(0) + ' m)');
    // Whale detail check only: same beach eye, aimed at the whale with a 26 deg FOV (not an app view).
    if (name === 'P_SEA_WHALE') written.push(render(pts, values, camera([0, 4, 260], [0, 45, 0], 26 * Math.PI / 180), name + suffix + '_beach_zoom.png'));
  }
}
console.log('Wrote to ' + outDir + ':\n  ' + written.join('\n  '));
