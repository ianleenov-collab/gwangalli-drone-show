// Procedural night world: sky, sea, beach, bridge, far-shore city.
// Rough draft. All random choices come from one seeded generator (deterministic).
import * as THREE from 'three';
import { show, hexToRgb } from '../config/show.js';
import { createPointGeometry, createPointMaterial } from './drones.js';
import { background as BG } from '../config/background.js';

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createWorld(scene, shared) {
  const W = show.world, C = show.palette;
  const rnd = mulberry32(W.seed);
  const root = new THREE.Group();
  scene.add(root);
  scene.fog = new THREE.FogExp2(new THREE.Color(C.skyHorizon), W.fogDensity);

  // ---- sky: vertical gradient on a big sphere that follows the camera ----
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(W.skyRadius, 24, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { uTop: { value: new THREE.Vector3(...hexToRgb(C.skyTop)) }, uHor: { value: new THREE.Vector3(...hexToRgb(C.skyHorizon)) } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 uTop; uniform vec3 uHor; varying vec3 vDir; void main(){ float h = max(vDir.y, 0.0); gl_FragColor = vec4(mix(uHor, uTop, smoothstep(0.0, 0.55, h)), 1.0); }',
    }),
  );
  sky.renderOrder = -10;
  root.add(sky);

  // ---- sea: dark plane, no depth write so the mirrored light layer shows "in" the water ----
  const seaGeo = new THREE.PlaneGeometry(9000, 4600, 1, 8);
  seaGeo.rotateX(-Math.PI / 2);
  seaGeo.translate(0, 0, W.shoreZ - 2300);
  {
    const near = new THREE.Color(C.sea), far = new THREE.Color(C.seaFar);
    const col = [], pos = seaGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const k = Math.min(1, Math.max(0, (W.shoreZ - pos.getZ(i)) / 2300));
      const c = near.clone().lerp(far, k);
      col.push(c.r, c.g, c.b);
    }
    seaGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  }
  const sea = new THREE.Mesh(seaGeo, new THREE.MeshBasicMaterial({ vertexColors: true, depthWrite: false }));
  sea.renderOrder = -5;
  root.add(sea);

  // ---- beach: procedural sand (value noise, darker/wetter toward the water, lighter toward the promenade) ----
  {
    const S = BG.sand;
    const sandMat = new THREE.ShaderMaterial({
      fog: false,
      uniforms: {
        uSand: { value: new THREE.Vector3(...hexToRgb(C.sand)) },
        uStreet: { value: new THREE.Vector3(...hexToRgb(S.promenadeColor)) },
        uFogColor: { value: new THREE.Vector3(...hexToRgb(C.skyHorizon)) },
        uFogDensity: { value: W.fogDensity },
        uShoreZ: { value: W.shoreZ },
        uWater: { value: new THREE.Vector4(S.waterDark, S.waterFadeZ[0], S.waterFadeZ[1], S.wetBand) },
        uPromenade: { value: new THREE.Vector4(S.promenadeFrom, S.promenadeTo, S.promenadeGlow, S.streetPoolSpacing) },
        uNoise: { value: S.noise },
      },
      vertexShader: 'varying vec3 vW; varying float vD; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; vec4 mv = viewMatrix * w; vD = length(mv.xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: `
        uniform vec3 uSand; uniform vec3 uStreet; uniform vec3 uFogColor; uniform float uFogDensity; uniform float uShoreZ;
        uniform vec4 uWater; uniform vec4 uPromenade; uniform float uNoise;
        varying vec3 vW; varying float vD;
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
        void main(){
          vec2 p = vW.xz;
          float n = vn(p*0.045)*0.5 + vn(p*0.31)*0.3 + vn(p*1.7)*0.2;
          float zk = smoothstep(uWater.y, uWater.z, vW.z);
          float lum = mix(uWater.x, 1.0, zk) * (1.0 + (n - 0.5) * 2.0 * uNoise);
          float pk = smoothstep(uPromenade.x, uPromenade.y, vW.z);
          float pool = 0.55 + 0.45 * (0.5 + 0.5 * cos(p.x * 6.2831853 / uPromenade.w + vn(p*0.08) * 3.0));
          vec3 col = uSand * lum + uStreet * pk * uPromenade.z * pool * (0.65 + 0.7 * n);
          float wet = 1.0 - smoothstep(0.0, uWater.w, vW.z - uShoreZ);
          col = mix(col, col * vec3(0.7, 0.82, 1.1), wet * 0.8);
          float f = 1.0 - exp(-uFogDensity * uFogDensity * vD * vD);
          gl_FragColor = vec4(mix(col, uFogColor, f), 1.0);
        }`,
    });
    const sand = new THREE.Mesh(new THREE.PlaneGeometry(9000, 1400).rotateX(-Math.PI / 2).translate(0, 0, W.shoreZ + 700), sandMat);
    sand.name = 'sand';
    root.add(sand);
  }

  // helper: static light layer (+ mirrored copy for lights over the water)
  function addLights(list, worldSize, withMirror, gain=.28, name='windows') {
    const n = list.length;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), br = new Float32Array(n), sc = new Float32Array(n);
    list.forEach((l, i) => {
      pos.set(l.p, i * 3); col.set(l.c, i * 3); br[i] = (l.b ?? 1) * gain; sc[i] = l.s ?? 1;
    });
    const geo = createPointGeometry(n, { positions: pos, colors: col, brightness: br, scales: sc });
    geo.computeBoundingSphere();
    const pts = new THREE.Points(geo, createPointMaterial(shared, { worldSize, background: true }));
    pts.name=name;
    pts.frustumCulled = false; pts.renderOrder = 2;
    root.add(pts);
    if (withMirror) {
      const m = new THREE.Points(geo, createPointMaterial(shared, { worldSize, mirror: true, background: true }));
      m.frustumCulled = false; m.renderOrder = 1;
      root.add(m);
    }
  }

  // ---- bridge: double-deck suspension bridge far behind the formation (form and light placement only) ----
  {
    const b = W.bridge, B = BG.bridge;
    const bodyMat = new THREE.MeshBasicMaterial({ color: C.bridgeBody });
    for (const sx of [-1, 1]) {
      for (const lx of [-9, 9]) { // two legs per tower
        const leg = new THREE.Mesh(new THREE.BoxGeometry(6, b.towerH, 6), bodyMat);
        leg.position.set(sx * b.towerX + lx, b.towerH / 2, b.z);
        root.add(leg);
      }
      for (const y of [b.towerH * 0.55, b.towerH - 6]) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(30, 5, 5), bodyMat);
        bar.position.set(sx * b.towerX, y, b.z);
        root.add(bar);
      }
    }
    const deck = new THREE.Mesh(new THREE.BoxGeometry(b.halfSpan * 2, B.deckHeight, 18), bodyMat);
    deck.position.set(0, b.deckY, b.z);
    root.add(deck);

    // main cables: parabola between towers, gentle slope to the anchors
    const cableY = (x) => {
      const ax = Math.abs(x);
      if (ax <= b.towerX) return b.midY + (b.towerH - b.midY) * (x / b.towerX) ** 2;
      const k = (ax - b.towerX) / (b.halfSpan - b.towerX);
      return b.towerH + (b.anchorY - b.towerH) * k - 18 * Math.sin(Math.PI * k);
    };
    const lines = [], lights = [];
    const warm = hexToRgb(C.bridge), cool = hexToRgb(C.cool), street = hexToRgb(C.street);
    const bright = ([lo, hi]) => lo + (hi - lo) * rnd();
    // warm/cool white in runs of a few lights so it reads like strings of lamps, not noise
    const tint = (i, run) => ((Math.floor(i / run) * 2654435761) % 100) / 100 < B.warmShare ? warm : cool;
    for (const side of [-1, 1]) {
      let prev = null;
      for (let x = -b.halfSpan; x <= b.halfSpan + 1e-6; x += 15) {
        const p = [x, cableY(x), b.z + side * 8];
        if (prev) lines.push(...prev, ...p);
        prev = p;
        if (Math.abs(x) <= b.towerX + 150 && Math.round(x / 15) % 2 === 0) lines.push(x, cableY(x), b.z + side * 8, x, b.deckY, b.z + side * 8); // suspenders
      }
      let i = 0;
      for (let x = -b.halfSpan; x <= b.halfSpan + 1e-6; x += B.cableStep, i++) {
        lights.push({ p: [x, cableY(x), b.z + side * 8], c: (i === 0 && side === -1) ? warm : tint(i + (side > 0 ? 7 : 0), 5), b: bright(B.cableBright), s: 0.85 });
      }
    }
    // deck: two levels, lights along both outer edges of each level
    for (const [level, dy, dim] of [['upper', B.deckUpperY, 1], ['lower', B.deckLowerY, B.lowerDeckDim]]) {
      for (const side of [-1, 1]) {
        let i = 0;
        for (let x = -b.halfSpan; x <= b.halfSpan + 1e-6; x += B.deckStep, i++) {
          const c = level === 'upper' ? (i % 7 === 0 ? cool : warm) : (i % 5 === 0 ? street : warm);
          lights.push({ p: [x, b.deckY + dy, b.z + side * B.deckEdgeZ], c, b: bright(B.deckBright) * dim, s: 0.9 });
        }
      }
    }
    // towers: a column of lights up each leg (facing the audience), crossbar lights, beacons on top
    for (const sx of [-1, 1]) {
      for (const lx of [-9, 9]) {
        for (let y = 6, i = 0; y <= b.towerH; y += B.towerStep, i++) {
          lights.push({ p: [sx * b.towerX + lx, y, b.z + 3.4], c: i % 4 === 0 ? cool : warm, b: bright(B.towerBright), s: 0.9 });
        }
      }
      for (const y of [b.towerH * 0.55, b.towerH - 6]) {
        for (let lx = -12; lx <= 12; lx += 4) lights.push({ p: [sx * b.towerX + lx, y, b.z + 3], c: cool, b: bright(B.towerBright), s: 0.8 });
      }
      lights.push({ p: [sx * b.towerX, b.towerH + 4, b.z], c: hexToRgb(C.bridgeBeacon), b: .6, s: 1.4 });
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    root.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: C.bridgeCable })));
    addLights(lights, 8, true, B.gain, 'bridge-lights');
  }

  // ---- city on the far shore: dark blocks + varied window lights (density and color differ per block) ----
  {
    const c = W.city, K = BG.city, n = c.count * 2;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: C.city, fog: false }), n);
    mesh.name='city-bodies';
    const m = new THREE.Matrix4();
    const warmT = K.warmTints.map(hexToRgb), coolT = K.coolTints.map(hexToRgb), accents = K.accents.map(hexToRgb), white = hexToRgb(C.white);
    const lights = [];
    for (let i = 0; i < n; i++) {
      const side = i % 2 ? 1 : -1;
      const x = side * (c.xMin + rnd() * (c.xMax - c.xMin));
      const z = c.zMin + rnd() * (c.zMax - c.zMin);
      const w = 15 + rnd() * 35, d = 15 + rnd() * 25;
      const h = 10 + Math.pow(rnd(), 2) * 90 * (1 - Math.abs(x) / 4500 + 0.3);
      m.makeScale(w, h, d).setPosition(x, h / 2, z);
      mesh.setMatrixAt(i, m);
      // per-block character: how many windows are lit, and which tint dominates
      const occ = K.occupancy[0] + Math.pow(rnd(), 1.4) * (K.occupancy[1] - K.occupancy[0]);
      const mood = rnd(); // < .5 warm block, < .85 cool block, else mixed
      const cols = Math.max(2, Math.floor(w / 4)), rows = Math.max(2, Math.floor(h / 4));
      for (let k = 0; k < K.windowsPerBlock; k++) { // windows on a grid, face toward the sea/formation (+z)
        if (rnd() > occ) continue;
        const cx = Math.floor(rnd() * cols), cy = Math.floor(rnd() * rows);
        const r = rnd();
        let col;
        if (r < K.accentShare) col = accents[Math.floor(rnd() * accents.length)];
        else if (r < 0.08 + K.accentShare) col = white;
        else if (mood < 0.5 ? rnd() < 0.85 : mood < 0.85 ? rnd() < 0.2 : rnd() < 0.5) col = warmT[Math.floor(rnd() * warmT.length)];
        else col = coolT[Math.floor(rnd() * coolT.length)];
        lights.push({ p: [x + ((cx + 0.5) / cols - 0.5) * w * 0.9, 2 + ((cy + 0.5) / rows) * (h - 3), z + d / 2 + 0.5], c: col, b: 0.3 + rnd() * 0.7, s: 0.8 });
      }
      if (h > K.beaconMinH && rnd() < K.beaconShare) lights.push({ p: [x, h + 1.5, z + d / 2], c: hexToRgb(K.beacon), b: 0.9, s: 0.9 });
    }
    mesh.instanceMatrix.needsUpdate = true;
    root.add(mesh);
    addLights(lights, 4, true, K.gain);
  }

  // ---- beachfront behind the audience: dense blocks with window lights + street lights ----
  {
    const bf = W.beachfront;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: C.beachBlock, fog: false }), bf.count);
    mesh.name='beach-bodies';
    const m = new THREE.Matrix4();
    const winCols = [hexToRgb(C.warm), hexToRgb(C.cool), hexToRgb(C.white), hexToRgb(C.street)];
    const lights = [];
    for (let i = 0; i < bf.count; i++) {
      // rows of blocks from the street back to the hills; taller toward the back, a few gaps for side streets
      const z = bf.zMin + Math.pow(rnd(), 0.8) * (bf.zMax - bf.zMin);
      const x = (rnd() * 2 - 1) * bf.xMax;
      const w = bf.wMin + rnd() * (bf.wMax - bf.wMin), d = bf.dMin + rnd() * (bf.dMax - bf.dMin);
      const depthK = (z - bf.zMin) / (bf.zMax - bf.zMin);
      const h = bf.hMin + Math.pow(rnd(), 1.6) * (bf.hMax - bf.hMin) * (0.55 + 0.7 * depthK);
      m.makeScale(w, h, d).setPosition(x, h / 2, z);
      mesh.setMatrixAt(i, m);
      rnd();
      for (let k = 0; k < bf.windowsPerBlock; k++) { // windows on the face toward the sea (-z)
        if (rnd() < 0.3) continue;
        lights.push({ p: [x + (rnd() - 0.5) * w * 0.9, 3 + rnd() * (h - 4), z - d / 2 - 0.5], c: winCols[Math.floor(rnd() * winCols.length)], b: 0.5 + rnd() * 0.7, s: 0.75 });
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    root.add(mesh);
    for (const st of bf.streets) { // street lights along the beach road and a back street
      for (let x = -bf.xMax; x <= bf.xMax; x += st.step) lights.push({ p: [x + (rnd() - 0.5) * 2, 7 + rnd() * 2, st.z], c: hexToRgb(C.street), b: 1.1, s: 1.0 });
    }
    addLights(lights, 3, false, .24);
  }

  // ---- audience crowd: dark head-and-shoulder silhouettes on the sand, a few with phone screens ----
  {
    const K = BG.crowd;
    const people = [];
    const free = (x, z) => {
      if (Math.hypot(x - K.camera.x, z - K.camera.z) < K.cameraClear) return false;
      for (const q of people) if (Math.hypot(q.x - x, q.z - z) < K.minGap) return false;
      return true;
    };
    for (let tries = 0; people.length < K.count && tries < K.count * 30; tries++) {
      const r = rnd();
      let x, z;
      if (r < K.share.front) {
        // people stand in small groups (1-4), not as an even scatter that reads like pier posts
        const gx = (rnd() + rnd() - 1) * K.front.xHalf, gz = K.front.zMin + rnd() * (K.front.zMax - K.front.zMin);
        const size = 1 + Math.floor(rnd() * 4);
        for (let k = 0; k < size && people.length < K.count; k++) {
          const mx = gx + (rnd() - 0.5) * 1.8, mz = gz + (rnd() - 0.5) * 1.1;
          if (!free(mx, mz)) continue;
          people.push({ x: mx, z: mz, h: K.headMin + rnd() * (K.headMax - K.headMin), yaw: (rnd() - 0.5) * 0.9 + (rnd() < 0.12 ? (rnd() - 0.5) * 4 : 0), wid: 0.9 + rnd() * 0.3 });
        }
        continue;
      } else if (r < K.share.front + K.share.side) {
        x = (rnd() < 0.5 ? -1 : 1) * (K.side.xMin + rnd() * (K.side.xMax - K.side.xMin)); z = K.side.zMin + rnd() * (K.side.zMax - K.side.zMin);
      } else {
        x = (rnd() + rnd() - 1) * K.behind.xHalf; z = K.behind.zMin + rnd() * (K.behind.zMax - K.behind.zMin);
      }
      if (!free(x, z)) continue;
      people.push({ x, z, h: K.headMin + rnd() * (K.headMax - K.headMin), yaw: (rnd() - 0.5) * 0.9 + (rnd() < 0.12 ? (rnd() - 0.5) * 4 : 0), wid: 0.9 + rnd() * 0.3 });
    }
    // body outline (radius, height in m, chin at 1.56): legs, hips, chest, sloped shoulders, neck
    const BODY_TOP = 1.56;
    const bodyGeo = new THREE.LatheGeometry([
      [0, 0], [0.13, 0.02], [0.12, 0.45], [0.15, 0.85], [0.14, 1.0], [0.18, 1.25],
      [0.21, 1.4], [0.17, 1.47], [0.06, 1.52], [0.05, BODY_TOP], [0, BODY_TOP],
    ].map(([r, y]) => new THREE.Vector2(r, y)), 10);
    const headGeo = new THREE.SphereGeometry(0.105, 8, 6);
    const crowdMat = new THREE.ShaderMaterial({
      fog: false,
      uniforms: {
        uBody: { value: new THREE.Vector3(...hexToRgb(K.body)) },
        uRim: { value: new THREE.Vector3(...hexToRgb(K.rim)) },
        uWarm: { value: new THREE.Vector3(...hexToRgb(K.warm)) },
        uRimPow: { value: K.rimPower }, uRimStrength: { value: K.rimStrength }, uStreet: { value: K.streetLight },
      },
      vertexShader: `varying vec3 vN; varying vec3 vWN; varying vec3 vV;
        void main(){ vec4 lp = vec4(position, 1.0); vec3 n = normal;
          #ifdef USE_INSTANCING
            lp = instanceMatrix * lp; n = mat3(instanceMatrix) * n;
          #endif
          vec4 mv = modelViewMatrix * lp;
          vN = normalize(normalMatrix * n); vWN = normalize(mat3(modelMatrix) * n); vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uBody; uniform vec3 uRim; uniform vec3 uWarm; uniform float uRimPow; uniform float uRimStrength; uniform float uStreet;
        varying vec3 vN; varying vec3 vWN; varying vec3 vV;
        void main(){
          float f = pow(1.0 - clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0), uRimPow);
          float sky = clamp(vWN.y * 0.5 + 0.5, 0.0, 1.0);
          float back = clamp(vWN.z, 0.0, 1.0);            // faces the promenade street lights behind the audience
          vec3 col = uBody * (0.7 + 0.5 * sky) + uRim * (f * uRimStrength * (0.5 + 0.5 * sky)) + uWarm * back * uStreet;
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    const n = people.length;
    const bodies = new THREE.InstancedMesh(bodyGeo, crowdMat, n);
    const heads = new THREE.InstancedMesh(headGeo, crowdMat, n);
    bodies.name = 'crowd-bodies'; heads.name = 'crowd-heads';
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const phones = [], phoneList = [];
    const phoneCols = K.phoneColors.map(hexToRgb);
    people.forEach((pp, i) => {
      q.setFromAxisAngle(up, pp.yaw);
      const bh = (pp.h - 0.21) / BODY_TOP; // body to chin; head sits on top
      m.compose(pos.set(pp.x, 0, pp.z), q, sc.set(1.15 * pp.wid, bh, 0.65 * pp.wid)); // shoulders wider than deep
      bodies.setMatrixAt(i, m);
      m.compose(pos.set(pp.x, pp.h - 0.105, pp.z), q, sc.set(1, 1.1, 1));
      heads.setMatrixAt(i, m);
      if (rnd() < K.phoneShare) {
        const y = K.phoneY[0] + rnd() * (K.phoneY[1] - K.phoneY[0]);
        const ox = (rnd() - 0.5) * 0.3, oz = -0.3;
        const cs = Math.cos(pp.yaw), sn = Math.sin(pp.yaw);
        const px = pp.x + ox * cs + oz * sn, pz = pp.z - ox * sn + oz * cs;
        const col = phoneCols[Math.floor(rnd() * phoneCols.length)];
        phones.push({ x: px, y, z: pz, yaw: pp.yaw, col });
        phoneList.push({ p: [px, y, pz], c: col, b: K.glowBrightness * (0.7 + rnd() * 0.5), s: 0.5 });
      }
    });
    bodies.instanceMatrix.needsUpdate = heads.instanceMatrix.needsUpdate = true;
    bodies.frustumCulled = heads.frustumCulled = false;
    root.add(bodies, heads);
    if (phones.length) {
      const phoneMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(K.phoneSize[0], K.phoneSize[1]), new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false, side: THREE.DoubleSide }), phones.length);
      phoneMesh.name = 'crowd-phones';
      const e = new THREE.Euler(), col = new THREE.Color();
      phones.forEach((ph, i) => {
        e.set(-0.25, ph.yaw, 0, 'YXZ'); q.setFromEuler(e);
        m.compose(pos.set(ph.x, ph.y, ph.z), q, sc.set(1, 1, 1));
        phoneMesh.setMatrixAt(i, m);
        col.setRGB(ph.col[0] * K.phoneLevel, ph.col[1] * K.phoneLevel, ph.col[2] * K.phoneLevel);
        phoneMesh.setColorAt(i, col);
      });
      phoneMesh.instanceMatrix.needsUpdate = true; phoneMesh.instanceColor.needsUpdate = true;
      phoneMesh.frustumCulled = false;
      root.add(phoneMesh);
      addLights(phoneList, 0.5, false, 0.3, 'phone-glow');
    }
  }

  // ---- sea glints: faint twinkles near the shore and under the bridge lights ----
  const glintUniforms = { uTime: { value: 0 } };
  {
    const G = BG.glints, b = W.bridge;
    const list = [];
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const shoreC = G.shoreColors.map(hexToRgb), bridgeC = G.bridgeColors.map(hexToRgb);
    for (let i = 0; i < G.shoreCount; i++) {
      const z = G.shoreZ[0] + Math.pow(rnd(), 0.8) * (G.shoreZ[1] - G.shoreZ[0]);
      list.push({ p: [(rnd() + rnd() - 1) * G.shoreXHalf, 0.2, z], c: pick(shoreC), b: G.brightMin + rnd() * (G.brightMax - G.brightMin) * 0.7 });
    }
    // a glint on the water appears under a bridge light when x' = x * (camZ - z') / (camZ - bridgeZ); line them up
    const camZ = BG.crowd.camera.z, span = camZ - G.bridgeLightZ;
    for (let i = 0; i < G.bridgeCount; i++) {
      const bx = (rnd() + rnd() - 1) * G.bridgeXHalf;
      const z = G.bridgeZ[0] + Math.pow(rnd(), 0.6) * (G.bridgeZ[1] - G.bridgeZ[0]);
      const x = bx * (camZ - z) / span + (rnd() - 0.5) * 6;
      list.push({ p: [x, 0.2, z], c: pick(bridgeC), b: G.brightMin + rnd() * (G.brightMax - G.brightMin) });
    }
    const n = list.length;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), br = new Float32Array(n), ph = new Float32Array(n), sp = new Float32Array(n), sz = new Float32Array(n);
    list.forEach((l, i) => {
      pos.set(l.p, i * 3); col.set(l.c, i * 3); br[i] = l.b; ph[i] = rnd() * 6.2832;
      sp[i] = G.speed[0] + rnd() * (G.speed[1] - G.speed[0]); sz[i] = G.sizeMul[0] + rnd() * (G.sizeMul[1] - G.sizeMul[0]);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aBrightness', new THREE.BufferAttribute(br, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(sp, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sz, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    // uMirror / uMinPx / uMaxPx follow the same names as the shared point material so tooling sees the same contract
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...glintUniforms, uMirror: { value: 0 }, uMinPx: shared.uBackgroundMinPx, uMaxPx: shared.uBackgroundMaxPx, uWorldSize: { value: 0.5 } },
      vertexShader: `uniform float uTime; uniform float uMinPx; attribute vec3 aColor; attribute float aBrightness; attribute float aPhase; attribute float aSpeed; attribute float aSize;
        varying vec3 vColor; varying float vAlpha;
        void main(){
          float s = sin(uTime * aSpeed + aPhase) * 0.5 + 0.5;
          float s2 = sin(uTime * aSpeed * 0.37 + aPhase * 2.1) * 0.5 + 0.5;
          float tw = pow(s * s2, 2.0);                       // mostly dark, brief flashes
          vAlpha = aBrightness * (0.12 + 0.88 * tw) * 1.8;
          vColor = aColor;
          gl_PointSize = uMinPx * aSize;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec3 vColor; varying float vAlpha;
        void main(){ vec2 c = (gl_PointCoord - 0.5) * 2.0; float d = length(c); if (d > 1.0) discard;
          float a = exp(-d * d * 3.0) * (1.0 - smoothstep(0.7, 1.0, d)) * vAlpha; gl_FragColor = vec4(vColor, min(a, 1.0)); }`,
      transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending,
    });
    const glints = new THREE.Points(geo, mat);
    glints.name = 'sea-glints'; glints.frustumCulled = false; glints.renderOrder = 1;
    root.add(glints);
  }

  return {
    update(camera) {
      sky.position.copy(camera.position);
      glintUniforms.uTime.value = performance.now() / 1000;
    },
  };
}

