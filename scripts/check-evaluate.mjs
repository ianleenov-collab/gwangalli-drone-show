// Regression checks for the offline data, pure evaluator, clock, and render boundary.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { evaluateShow as evaluateProgram, allocFrame } from '../src/show/evaluate.js';
import { poses, meta } from '../src/data/show.js';
import { cueIndexAt as cueIndexOf, validateProgram, createProgram, cue as makeCue } from '../src/show/score.js';
import { show, poseParts, hexToRgb } from '../src/config/show.js';
import { eases, hash01 } from '../src/show/math.js';
import { spinAngle as spinCurve, prepareSpin } from '../src/show/spin.js';
import { solid, composeLight } from '../src/show/lights.js';
import { programs, programById, programFromSearch, DEFAULT_PROGRAM_ID } from '../src/show/programs.js';
import { createCountdownProgram } from '../src/show/countdown.js';
import { createClock as createProgramClock, applyDebugTime } from '../src/time/clock.js';
import { createProgramSelection } from '../src/time/selection.js';
import { createOffscreenPause } from '../src/time/offscreen-pause.js';
import { cameraPose, allocCameraPose, createRig, formationDistance as distanceOf, programFits } from '../src/camera/rig.js';
import { createCamera } from '../src/scene/camera.js';
import { createDrones, createPointUniforms } from '../src/scene/drones.js';
import { createWorld } from '../src/scene/world.js';
import { createStageInput } from '../src/input/stage.js';
import { createPanel } from '../src/ui/panel.js';
import { displayedColor } from '../src/scene/temperature.js';
import { createTitle } from '../src/ui/title.js';
import { createLasers, laserAngles, laserVisible } from '../src/scene/lasers.js';
import { mountLanding } from '../src/landing/landing.js';
import copyLanding from '../src/config/copy.landing.js';
import { copy } from '../src/config/copy.js';
import * as THREE from 'three';

// Countdown-only checks use these bindings; shared checks loop over every registered program.
const countdown=programById('countdown'),score=countdown.cues;
const evaluateShow=(sec,out)=>evaluateProgram(countdown,sec,out);
const cueIndexAt=sec=>cueIndexOf(countdown,sec);
const validateScore=cues=>validateProgram(countdown,cues);
const spinAngle=(sec,group)=>spinCurve(countdown.spin.find(g=>g.name===group).curve,sec);
const formationDistance=(aspect,sec)=>distanceOf(countdown,aspect,sec);
const createClock=options=>createProgramClock({program:countdown,...options});
let passed=0,failed=0;
function check(name,test) {
  try { test();passed++;console.log('PASS '+name); }
  catch(error) { failed++;console.error('FAIL '+name+': '+error.message); }
}
const arrays=['positions','colors','brightness','scales'];
const samples=[0,1,1.5,3,4.25,5.5,7,7.25,8,8.01,10,11,12,15,17,19,21,23,24,26,28.5,29,30,32,37,40,42,44.5,45,47.5,50,60];
const snapshot=f=>arrays.map(key=>Array.from(f[key]));
const wakeStart=score.find(c=>c.id==='wake').startSec,origin=show.counts.wakeOriginIndex;
function titleFixture() {
  const hero={classes:new Set(),classList:{toggle:(name,on)=>on?hero.classes.add(name):hero.classes.delete(name)}};
  const line={classes:new Set(),textContent:'',classList:{toggle:(name,on)=>on?line.classes.add(name):line.classes.delete(name)}};
  return {hero,line,title:createTitle(hero,line,copy.hero.title)};
}
check('same second -> identical positions/colors/brightness/scales; different evaluation orders',()=>{
  const reference=new Map(samples.map(t=>[t,snapshot(evaluateShow(t))]));
  const out=allocFrame(),buffers=arrays.map(k=>out[k]),cue=out.cue,ctx=out.sample;
  for(const t of [...samples,...samples.toReversed(),...samples.filter((_,i)=>i%2)]) {
    assert.deepEqual(snapshot(evaluateShow(t,out)),reference.get(t));
    arrays.forEach((k,i)=>assert.equal(out[k],buffers[i]));
    assert.equal(out.cue,cue);assert.equal(out.sample,ctx);
  }
});
check('score: 11 cues, 0..60, no gaps/overlaps, [start,end), final end included',()=>{
  assert.equal(validateScore(),true);assert.equal(score.length,11);
  score.forEach((c,i)=>{
    assert.equal(cueIndexAt(c.startSec),i);
    assert.equal(cueIndexAt(c.endSec-1e-7),i);
    assert.equal(evaluateShow(c.startSec).cue.id,c.id);assert.equal(c.laser,i>=9);
  });
  assert.equal(evaluateShow(60).cue.id,'outro');
  for(const offset of [-.1,.1]) {
    const invalid=score.map(c=>({...c}));invalid[4].startSec+=offset;
    assert.throws(()=>validateScore(invalid));
  }
});
let maxBoundaryJump=0;
check('every program: cue continuity, [start,end) lookup, end second included, lasers from its laser cue list',()=>{
  assert.equal(DEFAULT_PROGRAM_ID,'countdown');assert.equal(new Set(programs.map(p=>p.id)).size,programs.length);
  assert.ok(programs.length>=2&&programs.every(p=>typeof p.label==='string'&&p.label.length>0));
  for(const program of programs) {
    const cues=program.cues;
    assert.equal(validateProgram(program),true);assert.ok(Object.isFrozen(program)&&Object.isFrozen(cues));
    assert.equal(cues[0].startSec,0);assert.equal(cues.at(-1).endSec,program.durationSec);
    cues.forEach((c,i)=>{
      assert.ok(Object.isFrozen(c));assert.equal(c.index,i);
      if(i>0){assert.equal(c.startSec,cues[i-1].endSec);assert.equal(c.fromPose,cues[i-1].toPose);}
      assert.equal(cueIndexOf(program,c.startSec),i);assert.equal(cueIndexOf(program,c.endSec-1e-7),i);
      const f=evaluateProgram(program,c.startSec);
      assert.equal(f.cue.id,c.id);assert.equal(f.toPose,c.toPose);assert.equal(f.program,program);
      assert.equal(c.laser,program.laserCues.includes(c.id),program.id+'/'+c.id);
    });
    assert.equal(evaluateProgram(program,program.durationSec).cue.id,cues.at(-1).id);
    const gap=cues.map(c=>({...c}));gap[1].startSec+=.1;assert.throws(()=>validateProgram(program,gap));
  }
});
check('every program: finite positions, colors, brightness, scales and yaw at each cue start, middle and end',()=>{
  for(const program of programs) {
    for(const p of Object.values(program.poses)){assert.equal(p.length,show.counts.drones*3);assert.ok(p.every(Number.isFinite));}
    const out=allocFrame();
    for(const c of program.cues) for(const t of [c.startSec,(c.startSec+c.endSec)/2,c.endSec-1e-3]) {
      evaluateProgram(program,t,out);
      for(const k of [...arrays,'yaw'])assert.ok(out[k].every(Number.isFinite),program.id+'/'+c.id+'/'+k);
    }
  }
});
check('every program: positions continuous at every cue boundary: +/-1ms max jump < 0.2 m',()=>{
  for(const program of programs) for(const c of program.cues.slice(1)) {
    const a=evaluateProgram(program,c.startSec-.001),b=evaluateProgram(program,c.startSec+.001);
    for(let i=0;i<meta.count;i++) maxBoundaryJump=Math.max(maxBoundaryJump,
      Math.hypot(a.positions[i*3]-b.positions[i*3],a.positions[i*3+1]-b.positions[i*3+1],a.positions[i*3+2]-b.positions[i*3+2]));
  }
  assert.ok(maxBoundaryJump<.2,'max jump '+maxBoundaryJump);
});
console.log('Cue boundary max jump: '+maxBoundaryJump.toFixed(9)+' m');
check('every pose: 3N finite numbers; every parked ID has coordinates',()=>{
  assert.equal(Object.keys(poses).length,7);
  for(const p of Object.values(poses)) {
    assert.equal(p.length,3000);assert.ok(p.every(Number.isFinite));
    for(const i of meta.sectorIndices.PARK) assert.ok([0,1,2].every(k=>Number.isFinite(p[i*3+k])));
  }
  const all=Object.values(meta.sectorIndices).flat();
  assert.equal(all.length,1000);assert.equal(new Set(all).size,1000);
  for(const [sector,ids] of Object.entries(meta.sectorIndices)) for(const i of ids) assert.equal(meta.sectors[i],sector);
  for(const name of ['P_2026','P_HOURGLASS','P_BURST','P_SUN','P_2027']) for(const i of meta.sectorIndices.PARK)
    for(let k=0;k<3;k++) assert.equal(poses[name][i*3+k],poses.P_2026[i*3+k]);
});
check('wake origin = index 416 = upper-left of 7, front layer in P_2027',()=>{
  assert.equal(meta.wakeOriginIndex,416);assert.equal(show.counts.wakeOriginIndex,416);
  const angle=28*Math.PI/180,expected=[62*Math.cos(angle)+18*Math.sin(angle),130,-62*Math.sin(angle)+18*Math.cos(angle)];
  Array.from(poses.P_2027.slice(1248,1251)).forEach((v,k)=>assert.ok(Math.abs(v-expected[k])<1e-5));
  meta.wakeOriginCorner.forEach((v,k)=>assert.ok(Math.abs(v-expected[k])<1e-6));
  assert.deepEqual(meta.wakeOriginFinal,meta.wakeOriginCorner);
  assert.equal(meta.layers.P_2027[416],'front');assert.equal(meta.glyphs.P_2027[416],3);
});
const expected={5:'acdfg',4:'bcfg',3:'abcdg',2:'abdeg',1:'bc'};
check('LEFT/RIGHT masks contain exactly the expected 7-segment points for digits 5..1',()=>{
  for(const side of ['LEFT','RIGHT']) for(const d of [5,4,3,2,1]) {
    const expectedIds=meta.sectorIndices[side].filter(i=>expected[d].includes(meta.segmentOfDrone[i]));
    assert.deepEqual(meta.digitMasks[side][d],expectedIds);
    assert.deepEqual([...new Set(expectedIds.map(i=>meta.segmentOfDrone[i]))].sort(),[...expected[d]].sort());
    // Verify segment geometry independently of the stored mask names.
    const cx=side==='LEFT'?-170:170;
    for(const i of expectedIds) {
      // Side panels face the beach: no formation yaw.
      const x=poses.P_2026[i*3]-cx,z=poses.P_2026[i*3+2],y=poses.P_2026[i*3+1]-95,s=meta.segmentOfDrone[i];
      assert.ok(Math.abs(z)<1e-5);
      if('adg'.includes(s)) assert.equal(y,{a:25,d:-25,g:0}[s]);
      else assert.ok(Math.abs(x-('bc'.includes(s)?12.5:-12.5))<1e-5);
    }
  }
});
check('countdown digits 5,4,3,2,1 last exactly 1 second each on both panels',()=>{
  for(let slot=0;slot<5;slot++) {
    const d=5-slot;
    for(const sec of [24+slot,24+slot+.5,25+slot-1e-7]) {
      const frame=evaluateShow(sec);
      assert.equal(frame.cue.id,'countdown');
      for(const side of ['LEFT','RIGHT']) {
        const lit=meta.sectorIndices[side].filter(i=>frame.brightness[i]>0);
        assert.deepEqual(lit,meta.digitMasks[side][d]);
        for(const i of lit) assert.deepEqual(Array.from(frame.colors.slice(i*3,i*3+3)),[1,1,1]);
      }
    }
  }
  assert.equal(evaluateShow(29).cue.id,'burst');
});
check('P_SUN is an upper hemisphere surface, radius 75; fixed PARK remains dark',()=>{
  for(let i=0;i<meta.count;i++) {
    if(meta.sectors[i]==='PARK') continue;
    const p=poses.P_SUN,j=i*3;
    assert.ok(p[j+1]>15&&p[j+1]<90);
    assert.ok(Math.abs(Math.hypot(p[j],p[j+1]-15,p[j+2]+10)-75)<1e-5);
  }
  for(const t of samples) for(const i of meta.sectorIndices.PARK) assert.equal(evaluateShow(t).brightness[i],0);
});
check('wake origin full at wake start; 2026/2027 layer brightness; burst ends off; twinkle within ±15%',()=>{
  assert.equal(evaluateShow(wakeStart).brightness[origin],1);
  for(const [sec,pose] of [[18,'P_2026'],[41,'P_2027']]) {
    const f=evaluateShow(sec);
    for(let i=0;i<meta.count;i++) {
      const layer=meta.layers[pose]?.[i],active=pose==='P_2026'?meta.sectors[i]==='CENTER':layer!=='park';
      const b=!active?0:pose==='P_2026'?show.wireframe2026.parts[meta.parts.P_2026[i]].brightness:poseParts[pose][meta.parts[pose][i]].brightness;
      assert.ok(Math.abs(f.brightness[i]-b)<1e-6);
    }
  }
  const fade=evaluateShow(32-1e-7);
  assert.ok(fade.brightness.every(b=>b<1e-5));
  for(const sec of [42,43.25,47.5,49.99]) {
    const f=evaluateShow(sec);
    for(let i=0;i<meta.count;i++) if(f.brightness[i]>0) {
      const base=poseParts.P_2027[meta.parts.P_2027[i]].brightness;
      assert.ok(f.brightness[i]/base>=.85-1e-6&&f.brightness[i]/base<=1.15+1e-6);
    }
  }
});
check('evaluateShow, score and light modules contain no unseeded randomness or wall clock',()=>{
  for(const path of ['../src/show/evaluate.js','../src/show/score.js','../src/show/lights.js','../src/show/math.js','../src/show/spin.js','../src/show/countdown.js','../src/show/programs.js']) {
    const source=readFileSync(new URL(path,import.meta.url),'utf8').replace(/\/\/.*$/gm,'');
    assert.ok(!/Math\.random|\bDate\b|performance\s*\.\s*now/.test(source),path);
  }
});
check('camera presets keep evaluated arrays intact; GPU upload hides no drone',()=>{
  const frame=evaluateShow(44),before=snapshot(frame),look={yaw:0,pitch:0};
  const scene=new THREE.Scene();
  const shared={};const drones=createDrones(scene,shared);
  for(const name of ['beachFront','formationOblique']) {
    const pose=cameraPose(name,frame,look,16/9,allocCameraPose()),cam=createCamera();
    assert.ok(pose.position.every(Number.isFinite));assert.deepEqual(snapshot(frame),before);
    assert.deepEqual(Object.keys(pose).sort(),['fov','minHFov','pitch','position','yaw']);
    cam.apply(pose,16/9);drones.update(frame,4000,cam.camera);
    const a=scene.children[0].geometry.attributes;
    assert.deepEqual(Array.from(a.aBrightness.array),Array.from(frame.brightness));
    assert.deepEqual(Array.from(a.aScale.array),Array.from(frame.scales));
    assert.deepEqual(snapshot(frame),before);
  }
  const beach=cameraPose('beachFront',frame,look,16/9);
  assert.equal(show.audience.eye,4);
  assert.ok(Math.abs(beach.position[0])<1e-8&&Math.abs(beach.position[1]-4)<1e-8&&Math.abs(beach.position[2]-260)<1e-8);
  for(const aspect of [16/9,390/844]) for(const name of ['beachFront','formationOblique']) {
    const cam=createCamera(),pose=cameraPose(name,frame,look,aspect);
    cam.apply(pose,aspect);
    for(let i=0;i<meta.count;i++)if(frame.brightness[i]>.01) {
      const p=new THREE.Vector3(frame.positions[i*3],frame.positions[i*3+1],frame.positions[i*3+2]).project(cam.camera);
      assert.ok(Math.abs(p.x)<1&&Math.abs(p.y)<1,name+' does not fit '+aspect);
    }
  }
});
check('clock: paused at 0, elapsed time, 0.25s clamp, seek, cue jumps, visibility pause, stop at 60',()=>{
  let stamp=0,next=0;const callbacks=new Map(),listeners=new Map();
  const visibility={hidden:false,addEventListener:(k,cb)=>listeners.set(k,cb),removeEventListener:k=>listeners.delete(k)};
  const clock=createClock({now:()=>stamp,requestFrame:cb=>{callbacks.set(++next,cb);return next;},cancelFrame:id=>callbacks.delete(id),visibility});
  const step=ms=>{stamp+=ms;const tasks=[...callbacks.values()];callbacks.clear();for(const cb of tasks) cb(stamp);};
  let changes=0;clock.onChange(()=>changes++);
  assert.equal(clock.sec,0);assert.equal(clock.playing,false);
  clock.play();step(100);assert.equal(clock.sec,.1);step(5000);assert.equal(clock.sec,.35);
  clock.pause();step(1000);assert.equal(clock.sec,.35);
  clock.seek(23.5);clock.next();assert.equal(clock.sec,24);clock.prev();assert.equal(clock.sec,21);
  clock.toggle();assert.equal(clock.playing,true);visibility.hidden=true;listeners.get('visibilitychange')();
  assert.equal(clock.playing,false);const hiddenTime=clock.sec;step(4000);assert.equal(clock.sec,hiddenTime);
  visibility.hidden=false;clock.seek(59.9);clock.play();step(200);
  assert.equal(clock.sec,60);assert.equal(clock.playing,false);assert.equal(callbacks.size,0);assert.ok(changes>0);
  clock.dispose();
});
check('manual view choice persists through automatic cue changes, including an initial opening click',()=>{
  const rig=createRig({reducedMotion:true});
  // No view before the first frame names its program.
  assert.equal(rig.view,null);assert.equal(rig.select('formationOblique'),false);
  rig.update(evaluateShow(5),16/9);assert.equal(rig.automatic,true);assert.equal(rig.view,'beachFront');
  assert.equal(rig.select('formationOblique'),true);
  rig.update(evaluateShow(44),16/9);assert.equal(rig.view,'formationOblique');
  rig.select('beachFront');
  rig.update(evaluateShow(18),16/9);assert.equal(rig.view,'beachFront');
  rig.update(evaluateShow(0),16/9);assert.equal(rig.view,'beachFront');
  assert.equal(rig.automatic,false);assert.equal(rig.select('firstPerson'),false);assert.equal(rig.view,'beachFront');
});
check('title: shown at 0 s while paused, fades as soon as playback starts or time moves',()=>{
  const {hero,title}=titleFixture();
  for(const sec of [0,1,3,8,10.999999,11,22,27,30,36,49.99,60]) {
    title.update(evaluateShow(sec));assert.equal(hero.classes.has('is-faded'),sec>0);
  }
  title.update(evaluateShow(0),true);assert.equal(hero.classes.has('is-faded'),true);
  title.update(evaluateShow(0),false);assert.equal(hero.classes.has('is-faded'),false);
  const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  assert.ok(main.includes('title.update({sec:clock.sec},clock.playing)'));
});
check('title: collapsed line is shown exactly when the hero is faded and names the current program',()=>{
  const {hero,line,title}=titleFixture();
  for(const [sec,playing] of [[0,false],[0,true],[5,false],[0,false],[30,true]]) {
    title.update(evaluateShow(sec),playing);assert.equal(line.classes.has('is-shown'),hero.classes.has('is-faded'));
  }
  for(const program of programs) {
    title.setProgram(program.label);
    assert.ok(line.textContent.includes(program.label)&&line.textContent.startsWith(copy.hero.title));
  }
  const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  assert.ok(/onProgramChange\(\(\)=>\{title\.setProgram\(selection\.program\.label\)/.test(main));
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  assert.ok(/id="hero-line" aria-hidden="true"/.test(html));
  const css=readFileSync(new URL('../src/styles/experience.css',import.meta.url),'utf8');
  assert.ok(/\.no-gl[^{]*\.hero-line/.test(css)&&/prefers-reduced-motion[^}]*\.hero-line \{ transition: none/.test(css));
});
check('existing landing mounts its program table, visit information, and footer without WebGL',()=>{
  // Minimal element surface used by mountLanding; no browser package or server required.
  class Element {
    constructor(tag){this.tag=tag;this.children=[];this.attributes={};this.textContent='';
      this.classList={add:()=>{}};}
    setAttribute(k,v){this.attributes[k]=v;}
    appendChild(child){this.children.push(child);}
    querySelectorAll(selector){return this.children.flatMap(c=>c instanceof Element?
      [...(selector==='[data-reveal]'&&'data-reveal' in c.attributes?[c]:[]),...c.querySelectorAll(selector)]:[]);}
  }
  const previousDocument=globalThis.document,previousWindow=globalThis.window;
  try {
    globalThis.document={createElement:tag=>new Element(tag),createTextNode:text=>({textContent:text})};
    globalThis.window={matchMedia:()=>({matches:true})};
    const root=new Element('section');mountLanding(root,copyLanding);
    const nodes=[];const walk=node=>{nodes.push(node);for(const c of node.children||[]) walk(c);};walk(root);
    const bodies=nodes.filter(n=>n.tag==='tbody');
    assert.equal(bodies.length,2); // program table + info table
    assert.equal(bodies[0].children.length,copyLanding.program.rows.length);
    assert.ok(bodies[0].children.every(row=>row.children.length===3));
    assert.equal(bodies[1].children.length,copyLanding.check.items.length);
    assert.ok(bodies[1].children.every(row=>row.children.length===2));
    // header cells: 3 (program) + 2 (info columns) + one row header per info item
    assert.equal(nodes.filter(n=>n.tag==='th').length,3+copyLanding.check.columns.length+copyLanding.check.items.length);
    assert.ok(nodes.some(n=>n.textContent===copyLanding.program.title));
    assert.ok(nodes.some(n=>n.textContent===copyLanding.check.title));
    assert.equal(nodes.filter(n=>n.tag==='footer').length,1);
    const footer=nodes.find(n=>n.tag==='footer');
    assert.deepEqual(footer.children.map(column=>column.children.length),[1,2]);
    assert.equal(root.children[0].children.at(-1),footer);
    const footerNodes=[];const collect=node=>{footerNodes.push(node);for(const c of node.children||[]) collect(c);};collect(footer);
    const links=footerNodes.filter(n=>n.tag==='a');
    assert.deepEqual(links.map(n=>n.attributes.href),copyLanding.footer.sources.flat().filter(item=>typeof item!=='string').map(item=>item.href));
    assert.ok(links.every(n=>n.attributes.target==='_blank'&&n.attributes.rel==='noopener'));
    assert.equal(nodes.some(n=>n.attributes?.class==='landing__note'),false);
    const visit=nodes.find(n=>n.attributes?.class==='landing__visit');
    assert.equal(root.children[0].children[1].children.at(-1),visit);
    assert.equal(visit.children[0].attributes.href,copyLanding.visit.linkHref);
  } finally {globalThis.document=previousDocument;globalThis.window=previousWindow;}
});
check('nearest-pair minimum distance: independently recompute 40 shared-ease steps per transition',()=>{
  const n=meta.count,p=new Float64Array(n*3);
  for(const transition of meta.transitions) {
    const {from,to,ease,steps,minDistance}=transition;assert.equal(steps,40);
    let minimum=Infinity;
    for(let step=0;step<=steps;step++) {
      const u=eases[ease](step/steps);
      for(let k=0;k<p.length;k++) p[k]=poses[from][k]+(poses[to][k]-poses[from][k])*u;
      for(let i=0;i<n;i++) for(let j=i+1;j<n;j++) {
        const d=(p[i*3]-p[j*3])**2+(p[i*3+1]-p[j*3+1])**2+(p[i*3+2]-p[j*3+2])**2;
        if(d<minimum) minimum=d;
      }
    }
    const measured=Math.sqrt(minimum);
    assert.ok(Math.abs(measured-minDistance)<.0001,from+' -> '+to);
  }
});
// Minimal DOM/event surfaces: exercise the same registered handlers as the browser.
class Surface {
  constructor() {
    this.listeners=new Map();this.attributes={};this.style={};this.dataset={};this.captures=new Set();
    this.classes=new Set();this.clientHeight=800;this.hidden=false;this.textContent='';
    this.classList={toggle:(k,on)=>on?this.classes.add(k):this.classes.delete(k),add:k=>this.classes.add(k),remove:k=>this.classes.delete(k)};
  }
  addEventListener(k,cb){if(!this.listeners.has(k))this.listeners.set(k,new Set());this.listeners.get(k).add(cb);}
  removeEventListener(k,cb){this.listeners.get(k)?.delete(cb);}
  setAttribute(k,v){this.attributes[k]=v;}
  closest(){return null;}
  setPointerCapture(id){this.captures.add(id);}
  hasPointerCapture(id){return this.captures.has(id);}
  releasePointerCapture(id){this.captures.delete(id);this.emit('lostpointercapture',{pointerId:id});}
  emit(k,extra={}){
    const e={target:this,pointerId:1,pointerType:'touch',button:0,clientX:0,clientY:0,deltaY:0,deltaMode:0,
      prevented:false,preventDefault(){this.prevented=true;},...extra};
    for(const cb of this.listeners.get(k)||[])cb(e);return e;
  }
}
function inputFixture(coarse=false, actualRig=null) {
  const canvas=new Surface(),stage=new Surface(),button=new Surface(),hint=new Surface(),keyboard=new Surface();
  const rotations=[],zooms=[];let observeCallback,disconnected=false;
  const input=createStageInput({canvas,stage,button,hint,keyboard,coarse,
    rig:actualRig || {rotate:(...v)=>rotations.push(v),zoom:v=>{zooms.push(v);return v!==0;}},
    observe:cb=>{observeCallback=cb;return {observe(){},disconnect(){disconnected=true;}};}});
  return {canvas,stage,button,hint,keyboard,input,rotations,zooms,
    leave:()=>observeCallback([{isIntersecting:false}]),get disconnected(){return disconnected;}};
}
function panelFixture() {
  const nodes=new Map();
  const root={querySelectorAll:()=>[],querySelector:s=>{
    if(!nodes.has(s))nodes.set(s,new Surface());return nodes.get(s);
  }};
  const rig=createRig({reducedMotion:true}),f=inputFixture(true);
  let playing=false,prev=0,next=0,scrollOptions;
  const clock={get playing(){return playing;},toggle(){playing=!playing;},prev(){prev++;},next(){next++;},onChange(){}};
  const panel=createPanel({root,clock,rig,input:f.input,landing:{scrollIntoView:options=>{scrollOptions=options;}},reducedMotion:true});
  return {panel,root,nodes,rig,f,clock,get jumps(){return [prev,next];},get scrollOptions(){return scrollOptions;}};
}
const near=(a,b,epsilon=1e-6)=>assert.ok(Math.abs(a-b)<epsilon,`${a} != ${b}`);

check('rig: orbit yaw accumulates smoothly through both ±180 and multiple full turns',()=>{
  const rig=createRig({reducedMotion:true});rig.update(evaluateShow(18),16/9);rig.select('formationOblique');
  near(rig.state.yaw,-15*Math.PI/180);near(95+rig.state.distance*Math.sin(rig.state.pitch),show.camera.formationEye);
  for(const direction of [-1,1]) {
    for(let step=0;step<200;step++){
      const before=rig.state.yaw;rig.rotate(direction*15,0);near(rig.state.yaw-before,-direction*6*Math.PI/180);
    }
    if(direction===-1)assert.ok(rig.state.yaw>Math.PI*3);
  }
  near(rig.state.yaw,-15*Math.PI/180);
  for(let step=0;step<200;step++)rig.rotate(15,0);
  assert.ok(rig.state.yaw<-Math.PI*3);
});
check('rig: orbit pitch -60..85 with 3 m sea floor; beach gaze -80..85, FOV 15..90',()=>{
  const rig=createRig({reducedMotion:true}),frame=evaluateShow(41);rig.update(frame,16/9);
  rig.select('formationOblique');rig.zoom(-100);assert.equal(rig.state.distance,60);
  rig.rotate(0,-1e5);near(rig.state.pitch,-60*Math.PI/180);
  let p=rig.update(frame,16/9);assert.ok(p.position[1]>=3-1e-6);
  rig.rotate(0,1e5);near(rig.state.pitch,85*Math.PI/180);
  rig.zoom(100);assert.equal(rig.state.distance,900);
  // At 900 m the 3 m sea floor (asin(-92/900)) is higher than -60 degrees, and zooming out re-clamps.
  rig.rotate(0,-1e5);near(rig.state.pitch,Math.asin((3-95)/900));
  p=rig.update(frame,16/9);assert.ok(Math.abs(p.position[1]-3)<1e-6);
  rig.zoom(-100);rig.rotate(0,-1e5);near(rig.state.pitch,-60*Math.PI/180);
  rig.zoom(100);near(rig.state.pitch,Math.asin((3-95)/900));
  rig.select('beachFront');rig.rotate(0,-1e5);near(rig.state.pitch,-80*Math.PI/180);
  rig.rotate(0,1e5);near(rig.state.pitch,85*Math.PI/180);rig.rotate(-1e5,0);assert.ok(rig.state.yaw>Math.PI*2);
  rig.zoom(-100);assert.equal(rig.state.fov,15);rig.zoom(100);assert.equal(rig.state.fov,90);
});
check('rig: beach manual drag keeps the camera position fixed while the gaze turns; takeControl does not jump',()=>{
  const frame=evaluateShow(41);
  const seen=new Set();
  for(const sec of [0,4.25,9,18,31,41,44,55]) {
    const r=createRig({reducedMotion:true}),f=evaluateShow(sec);
    const before=r.update(f,16/9,allocCameraPose());seen.add(r.view);r.rotate(0,0);
    const after=r.update(f,16/9,allocCameraPose());
    for(let k=0;k<3;k++)near(after.position[k],before.position[k],1e-6);
    near(after.yaw,before.yaw);near(after.pitch,before.pitch);near(after.fov,before.fov,1e-6);
  }
  assert.deepEqual([...seen].sort(),['beachFront','formationOblique']);
  const r=createRig({reducedMotion:true});r.update(frame,16/9);r.select('beachFront');
  const start=r.update(frame,16/9,allocCameraPose());
  r.rotate(30,-20);const turned=r.update(frame,16/9,allocCameraPose());
  for(let k=0;k<3;k++)near(turned.position[k],start.position[k]);
  near(turned.yaw-start.yaw,-12*Math.PI/180);near(turned.pitch-start.pitch,-8*Math.PI/180);
  near(turned.position[0],show.audience.x);near(turned.position[1],show.audience.eye);near(turned.position[2],show.audience.z);
  const fov=turned.fov;r.zoom(-.3);const zoomed=r.update(frame,16/9,allocCameraPose());
  assert.ok(zoomed.fov<fov&&zoomed.fov>=15);near(zoomed.position[2],260);
});
const litNdc=(frame,pose,aspect,sector=null)=>{
  const cam=createCamera();cam.apply(pose,aspect);const out=[];
  for(let i=0;i<meta.count;i++)if(frame.brightness[i]>.01&&(!sector||frame.program.meta.sectors[i]===sector))
    out.push(new THREE.Vector3(frame.positions[i*3],frame.positions[i*3+1],frame.positions[i*3+2]).project(cam.camera));
  return out;
};
check('camera: automatic beach uses the 4 m promenade eye and gazes at the formation center; FOV is the cue fit',()=>{
  const frame=evaluateShow(44);
  for(const aspect of [16/9,390/844,320/932]) {
    const pose=cameraPose('beachFront',frame,{yaw:0,pitch:0},aspect);
    near(pose.position[0],0,1e-9);near(pose.position[1],4,1e-9);near(pose.position[2],260,1e-9);
    near(pose.yaw,0);near(pose.pitch,0.3366748193867272,1e-9);near(pose.pitch,Math.atan2(95-4,260),1e-12);
    assert.ok(pose.fov>=(aspect>=1?58:70)&&pose.fov<150);
    const rig=createRig({reducedMotion:true});rig.update(frame,aspect);
    near(rig.update(frame,aspect,allocCameraPose()).fov,pose.fov,1e-6);
  }
});
check('camera: formation defaults keep -15 deg yaw and a 4 m eye in front of the buildings, shared by the distance fit',()=>{
  assert.equal(show.camera.formationYawDeg,-15);assert.equal(show.camera.formationEye,4);
  const rig=createRig({reducedMotion:true});rig.update(evaluateShow(18),16/9);rig.select('formationOblique');
  near(rig.state.yaw,-15*Math.PI/180);near(95+rig.state.distance*Math.sin(rig.state.pitch),show.camera.formationEye);
  near(rig.state.distance,formationDistance(16/9,18));
  const pose=cameraPose('formationOblique',evaluateShow(18),undefined,16/9);
  near(pose.yaw,-15*Math.PI/180);near(pose.position[1],show.camera.formationEye);
  near(pose.pitch,Math.asin((95-show.camera.formationEye)/formationDistance(16/9,18)));
});
check('camera: portrait formation stays before beachfront with a bounded eye and lens, wide formation keeps the 4 m eye',()=>{
  const bf=show.world.beachfront,limit=bf.zMin-bf.dMax/2-65;
  for(const [id,sec] of [['countdown',30.4],['countdown',32.1],['deepsea',23.9],['deepsea',27],['deepsea',29.6]]) {
    const program=programById(id),frame=evaluateProgram(program,sec);
    for(const aspect of [375/812,320/932]) {
      const portrait=cameraPose('formationOblique',frame,undefined,aspect);
      assert.ok(portrait.position[2]<=limit+1e-6,id+'/'+sec+' sea-side camera');
      assert.ok(portrait.position[1]<=program.camera.center[1]-35+1e-6,id+'/'+sec+' bounded eye');
      assert.ok(portrait.fov<=98+1e-6,id+'/'+sec+' bounded lens');
    }
    for(const aspect of [1920/1080,844/390])near(cameraPose('formationOblique',frame,undefined,aspect).position[1],show.camera.formationEye);
  }
});
check('every program, rig: automatic and selected views frame every lit drone of the current cue, portrait and landscape',()=>{
  assert.ok(formationDistance(390/844,18)>formationDistance(16/9,18));
  for(const program of programs) for(const aspect of [16/9,390/844,320/932])for(const view of ['formationOblique','beachFront']){
    // Sample times are inside each cue; selection at cue end uses that cue's full fit.
    for(const cue of program.cues) {
      const t=cue.endSec-.5;
      const rig=createRig({reducedMotion:true});rig.update(evaluateProgram(program,t),aspect);rig.select(view);
      const frame=evaluateProgram(program,t),pose=rig.update(frame,aspect,allocCameraPose());
      for(const p of litNdc(frame,pose,aspect))assert.ok(Math.abs(p.x)<1&&Math.abs(p.y)<1&&p.z<1,`${program.id}/${view}/${cue.id}/${aspect}`);
      const auto=createRig({reducedMotion:true}),automatic=auto.update(frame,aspect,allocCameraPose());
      for(const p of litNdc(frame,automatic,aspect))assert.ok(Math.abs(p.x)<1&&Math.abs(p.y)<1&&p.z<1,`${program.id}/auto/${cue.id}/${aspect}`);
    }
  }
  const rig=createRig({reducedMotion:true});rig.update(evaluateShow(18),16/9);rig.select('formationOblique');
  const before=rig.state.distance;rig.update(evaluateShow(18),390/844);assert.ok(rig.state.distance>before);
});
check('camera: automatic formation/beach position and FOV are continuous at every same-view cue boundary (+/-1 ms)',()=>{
  let checked=0;
  for(const aspect of [16/9,390/844]) for(let ci=1;ci<score.length;ci++) {
    const t=score[ci].startSec,a=evaluateShow(t-.001),b=evaluateShow(t+.001);
    if(a.cameraPreset!==b.cameraPreset)continue;
    const pa=cameraPose(a.cameraPreset,a,undefined,aspect),pb=cameraPose(b.cameraPreset,b,undefined,aspect);
    assert.ok(Math.hypot(...pa.position.map((v,k)=>v-pb.position[k]))<.05,score[ci].id+' position');
    assert.ok(Math.abs(pa.fov-pb.fov)<.05,score[ci].id+' fov');
    near(Math.sin(pa.yaw),Math.sin(pb.yaw),1e-3);near(pa.pitch,pb.pitch,1e-3);checked++;
  }
  assert.equal(checked,2*8);
});
check('every program, rig: the automatic camera frames every lit drone every 0.05 s and at required seconds, through moves and 0.6 s view blends (16:9, 390x844)',()=>{
  for(const program of programs) for(const aspect of [16/9,390/844]) {
    let ms=0;const rig=createRig({now:()=>ms}),frame=allocFrame(),pose=allocCameraPose(),bad=[];
    const required=new Set((program.camera.requiredSec??[]).map(t=>Math.round(t*1000)));
    const times=[...new Set([...Array.from({length:program.durationSec*20+1},(_,k)=>k*50),...required])].sort((a,b)=>a-b);
    for(const stamp of times) {
      ms=stamp;evaluateProgram(program,stamp/1000,frame);rig.update(frame,aspect,pose,ms);
      if(litNdc(frame,pose,aspect).some(p=>!(Math.abs(p.x)<1&&Math.abs(p.y)<1&&p.z<1)))bad.push(stamp/1000);
    }
    assert.equal(bad.length,0,`${program.id} ${aspect.toFixed(2)}: ${bad.slice(0,8).join(', ')}`);
  }
});
check('every program: automatic camera position and FOV are continuous at every same-view cue boundary (+/-1 ms)',()=>{
  for(const program of programs) for(const aspect of [16/9,390/844]) for(const c of program.cues.slice(1)) {
    const a=evaluateProgram(program,c.startSec-.001),pa=cameraPose(a.cameraPreset,a,undefined,aspect);
    const b=evaluateProgram(program,c.startSec+.001);if(a.cameraPreset!==b.cameraPreset)continue;
    const pb=cameraPose(b.cameraPreset,b,undefined,aspect);
    assert.ok(Math.hypot(...pa.position.map((v,k)=>v-pb.position[k]))<.05&&Math.abs(pa.fov-pb.fov)<.05,program.id+'/'+c.id);
  }
});
check('camera: per-cue framing fills the screen (2026 >=55% width at 19 s, hourglass >=55% height at 26 s, 16:9)',()=>{
  const aspect=16/9;
  const f19=evaluateShow(19),w=litNdc(f19,cameraPose('formationOblique',f19,undefined,aspect),aspect).map(p=>p.x);
  const width=(Math.max(...w)-Math.min(...w))/2;assert.ok(width>=.55,'2026 width '+width);
  const f26=evaluateShow(26),h=litNdc(f26,cameraPose('formationOblique',f26,undefined,aspect),aspect,'CENTER').map(p=>p.y);
  const height=(Math.max(...h)-Math.min(...h))/2;assert.ok(height>=.55,'hourglass height '+height);
  console.log('Framing: 2026 width '+width.toFixed(3)+', hourglass height '+height.toFixed(3));
});
check('rig: a drag during a view blend or the scripted 29 s handover does not jump the displayed camera',()=>{
  const dist=(a,b)=>Math.hypot(...a.position.map((v,k)=>v-b.position[k]));
  // 대형 -> 해변 blend at 26 s and back, drag 0.3 s in (real-time blending on).
  for(const [from,to] of [['formationOblique','beachFront'],['beachFront','formationOblique']]) {
    let stamp=0;const rig=createRig({now:()=>stamp}),frame=evaluateShow(26);
    rig.update(frame,16/9);rig.select(from);stamp=1000;rig.update(frame,16/9);rig.select(to);rig.update(frame,16/9);
    stamp=1300;const before=rig.update(frame,16/9,allocCameraPose());assert.equal(rig.blending,true);
    rig.rotate(1,0);const after=rig.update(frame,16/9,allocCameraPose());
    assert.ok(dist(before,after)<1,from+'->'+to+' blend drag jump '+dist(before,after));
    assert.equal(rig.blending,true);
  }
  // Scripted beach -> formation handover at 29 s (burst): 1 px drag 0.1..0.5 s into the real-time blend.
  for(const [aspect,ms] of [[16/9,100],[16/9,300],[390/844,300],[16/9,500]]) {
    let stamp=0;const rig=createRig({now:()=>stamp});
    rig.update(evaluateShow(28.98),aspect);stamp=16;rig.update(evaluateShow(29),aspect);
    stamp=16+ms;const before=rig.update(evaluateShow(29+ms/1000),aspect,allocCameraPose());assert.equal(rig.blending,true);
    rig.rotate(1,0);const after=rig.update(evaluateShow(29+ms/1000),aspect,allocCameraPose());
    assert.ok(dist(before,after)<1,`handover ${ms} ms jump `+dist(before,after));
    assert.ok(Math.abs(after.fov-before.fov)<1);assert.equal(rig.view,'formationOblique');
  }
});
check('camera: at 24.0 and 24.5 s every lit drone (including the countdown panels) is on screen, 대형 and 해변, 16:9 and 390x844',()=>{
  for(const [w,h] of [[1280,720],[390,844]]) for(const sec of [24,24.5]) for(const name of ['formationOblique','beachFront']) {
    const frame=evaluateShow(sec),aspect=w/h;
    for(const p of litNdc(frame,cameraPose(name,frame,undefined,aspect),aspect))
      assert.ok(Math.abs(p.x)<=1&&Math.abs(p.y)<=1&&p.z<1,`${name}/${sec}/${w}x${h}`);
    const rig=createRig({reducedMotion:true});rig.update(evaluateShow(sec-.5),aspect);
    for(const p of litNdc(frame,rig.update(frame,aspect,allocCameraPose()),aspect))assert.ok(Math.abs(p.x)<=1&&Math.abs(p.y)<=1);
  }
});
check('rig: resizing a low manual orbit keeps the camera above the sea',()=>{
  const rig=createRig({reducedMotion:true}),frame=evaluateShow(41);rig.update(frame,16/9);
  rig.select('formationOblique');rig.rotate(0,-1e5);
  assert.ok(rig.update(frame,16/9,allocCameraPose()).position[1]>=3-1e-6);
  const pose=rig.update(frame,390/844,allocCameraPose());
  assert.ok(pose.position[1]>=3-1e-6,'camera y '+pose.position[1]);
});
check('rig: drag/zoom override cues; recommendation restores current and future scripted presets',()=>{
  for(const action of [rig=>rig.rotate(20,0),rig=>rig.zoom(.1)]) {
    const rig=createRig({reducedMotion:true});rig.update(evaluateShow(9),16/9);action(rig);
    rig.update(evaluateShow(31),16/9);assert.equal(rig.view,'beachFront');assert.equal(rig.automatic,false);
    rig.recommend();rig.update(evaluateShow(31),16/9);assert.equal(rig.view,'formationOblique');assert.equal(rig.automatic,true);
    rig.update(evaluateShow(44),16/9);assert.equal(rig.view,'beachFront');
    rig.update(evaluateShow(18),16/9);assert.equal(rig.view,'beachFront');
    rig.update(evaluateShow(31),16/9);assert.equal(rig.view,'formationOblique');
  }
});
check('rig: 0.6s view blending uses real time while show is paused; no evaluated data changes',()=>{
  let stamp=0;const rig=createRig({now:()=>stamp}),frame=evaluateShow(31),before=snapshot(frame);
  const start=rig.update(frame,16/9);rig.select('beachFront');
  assert.deepEqual(rig.update(frame,16/9).position,start.position);
  stamp=300;const middle=rig.update(frame,16/9);assert.equal(rig.blending,true);
  stamp=600;const end=rig.update(frame,16/9);assert.equal(rig.blending,false);
  end.position.forEach((v,i)=>near(middle.position[i],(start.position[i]+v)/2));
  near(end.position[0],0);near(end.position[1],show.audience.eye);near(end.position[2],260);
  assert.deepEqual(snapshot(frame),before);assert.equal(frame.sec,31);
  stamp=1000;rig.update(evaluateShow(9),16/9);rig.recommend();rig.update(evaluateShow(9),16/9);
  stamp=1600;rig.update(evaluateShow(9),16/9);assert.equal(rig.blending,false);
  rig.update(evaluateShow(28),16/9);assert.equal(rig.blending,false);
  // The scripted beach -> formation handover at 29 s (burst) blends in real time from the displayed beach pose.
  const beach=rig.update(evaluateShow(28.99),16/9,allocCameraPose());
  stamp=1616;const first=rig.update(evaluateShow(29.016),16/9,allocCameraPose());assert.equal(rig.blending,true);
  assert.ok(Math.hypot(...first.position.map((v,k)=>v-beach.position[k]))<5);assert.ok(Math.abs(first.fov-beach.fov)<1);
  const target=cameraPose('formationOblique',evaluateShow(29.616),undefined,16/9);
  stamp=2216;const settled=rig.update(evaluateShow(29.616),16/9,allocCameraPose());assert.equal(rig.blending,false);
  for(let k=0;k<3;k++)near(settled.position[k],target.position[k],1e-6);near(settled.fov,target.fov,1e-6);
});
check('rig: switching prefers-reduced-motion while viewing ends a running blend and later handovers follow the new setting',()=>{
  let stamp=0;const rig=createRig({now:()=>stamp});
  rig.update(evaluateShow(28.98),16/9);stamp=16;rig.update(evaluateShow(29),16/9);
  stamp=200;rig.update(evaluateShow(29.2),16/9);assert.equal(rig.blending,true);
  rig.setReducedMotion(true);assert.equal(rig.blending,false);
  stamp=300;rig.update(evaluateShow(36.98),16/9);stamp=316;rig.update(evaluateShow(37),16/9);assert.equal(rig.blending,false);assert.equal(rig.view,'beachFront');
  rig.setReducedMotion(false);rig.select('formationOblique');stamp=400;rig.update(evaluateShow(37.1),16/9);assert.equal(rig.blending,true);
});
check('rig: reduced motion hands over from the beach to the formation view instantly; zoom leaves evaluated positions intact',()=>{
  const rig=createRig({reducedMotion:true});
  for(const sec of [0,5,11.99,12,16,28,28.99,29,34,36.99,37,41,44]){
    const frame=evaluateShow(sec),before=snapshot(frame),pose=rig.update(frame,16/9,allocCameraPose());
    const expected=cameraPose(frame.cameraPreset,frame,undefined,16/9);
    assert.equal(rig.blending,false);assert.equal(rig.view,sec>=29&&sec<37?'formationOblique':'beachFront');
    for(let k=0;k<3;k++)near(pose.position[k],expected.position[k],1e-9);near(pose.fov,expected.fov,1e-9);
    assert.deepEqual(snapshot(frame),before);
  }
  rig.select('formationOblique');const d=rig.state.distance;rig.zoom(.1);near(rig.state.distance,d*Math.exp(.1));
  const frame=evaluateShow(41),before=snapshot(frame);rig.update(frame,16/9);assert.equal(rig.blending,false);
  assert.deepEqual(snapshot(frame),before);
});
check('input: desktop drag and wheel work outside look mode',()=>{
  const f=inputFixture();f.canvas.emit('pointerdown',{pointerType:'mouse'});
  f.canvas.emit('pointermove',{clientX:30,clientY:15});assert.deepEqual(f.rotations,[[26,11]]);
  const e=f.canvas.emit('wheel',{deltaY:200});assert.equal(e.prevented,true);assert.deepEqual(f.zooms,[.2]);
  f.canvas.emit('pointerup');assert.equal(f.input.pointerCount,0);assert.equal(f.canvas.captures.size,0);
});
check('input: coarse pointer scrolls by default; mode sets touch-action before pointerdown and enables ID-tracked pinch',()=>{
  const f=inputFixture(true);assert.equal(f.canvas.style.touchAction,'pan-y');
  f.canvas.emit('pointerdown');f.canvas.emit('pointermove',{clientY:20});assert.equal(f.input.pointerCount,0);
  f.button.emit('click');assert.equal(f.canvas.style.touchAction,'none');assert.equal(f.button.textContent,'끝');
  f.canvas.emit('pointerdown',{pointerId:10,clientX:10});
  f.canvas.emit('pointerdown',{pointerId:20,clientX:110});
  f.canvas.emit('pointermove',{pointerId:20,clientX:210});near(f.zooms[0],Math.log(.5));assert.equal(f.rotations.length,0);
  f.canvas.emit('pointerdown',{pointerId:30});assert.equal(f.input.pointerCount,2);
  f.canvas.emit('pointerup',{pointerId:10});f.canvas.emit('pointermove',{pointerId:20,clientX:220});
  assert.deepEqual(f.rotations,[[6,0]]);
});
check('input: shared release clears capture/pointers, ends mode and restores touch-action on every exit',()=>{
  for(const exit of [f=>f.input.release(),f=>f.keyboard.emit('keydown',{key:'Escape'}),
    f=>f.canvas.emit('webglcontextlost'),f=>f.leave(),f=>f.button.emit('click')]){
    const f=inputFixture(true);f.button.emit('click');
    f.canvas.emit('pointerdown',{pointerId:7});f.canvas.emit('pointerdown',{pointerId:9,clientX:50});exit(f);
    assert.equal(f.input.lookMode,false);assert.equal(f.input.pointerCount,0);assert.equal(f.canvas.captures.size,0);
    assert.equal(f.canvas.style.touchAction,'pan-y');assert.equal(f.stage.style.touchAction,'pan-y');
    assert.equal(f.button.textContent,'둘러보기');assert.equal(f.stage.classes.has('dragging'),false);
    f.input.release();f.input.dispose();assert.equal(f.disconnected,true);
  }
});
check('input: wheel deltaMode normalized; Ctrl/Meta wheel remains browser-owned even in look mode',()=>{
  const f=inputFixture();
  for(const [deltaMode,deltaY] of [[0,16],[1,1],[2,.02]]){
    const e=f.canvas.emit('wheel',{deltaMode,deltaY});assert.equal(e.prevented,true);
  }
  f.zooms.forEach(delta=>near(delta,.016));
  for(const key of ['ctrlKey','metaKey']){
    const e=f.canvas.emit('wheel',{deltaY:100,[key]:true});assert.equal(e.prevented,false);
  }
  assert.equal(f.zooms.length,3);
});
check('input: orbit distance and beach FOV release page scroll at both zoom limits',()=>{
  for(const view of ['formationOblique','beachFront']) {
    const rig=createRig({reducedMotion:true});rig.update(evaluateShow(41),16/9);rig.select(view);
    const f=inputFixture(false,rig),key=view==='formationOblique'?'distance':'fov';
    for(const [direction,limit] of [[1,view==='formationOblique'?900:90],[-1,view==='beachFront'?15:60]]) {
      assert.equal(f.canvas.emit('wheel',{deltaY:direction*100000}).prevented,true);
      assert.equal(rig.state[key],limit);
      assert.equal(f.canvas.emit('wheel',{deltaY:direction*100}).prevented,false);
      assert.equal(rig.state[key],limit);
      assert.equal(f.canvas.emit('wheel',{deltaY:-direction*10}).prevented,true);
    }
    const before=rig.state;
    for(const key of ['ctrlKey','metaKey'])assert.equal(f.canvas.emit('wheel',{deltaY:100,[key]:true}).prevented,false);
    assert.deepEqual(rig.state,before);
    assert.equal(f.canvas.emit('wheel',{deltaY:0}).prevented,false);
    assert.equal(f.input.lookMode,false);
  }
  const phone=inputFixture(true);phone.button.emit('click');
  assert.equal(phone.canvas.emit('wheel',{deltaY:100}).prevented,false);
  assert.deepEqual(phone.zooms,[]);assert.equal(phone.hint.hidden,false);assert.equal(phone.hint.textContent,copy.look.hintTouch);
  assert.equal(inputFixture().hint.textContent,copy.look.hint);
});
check('reflections: drone gain capped below 20%, soft vertical streaks, background reflections below drone lights',()=>{
  const renderer={getContext:()=>({ALIASED_POINT_SIZE_RANGE:1,getParameter:()=>[1,64]}),getPixelRatio:()=>1};
  const shared=createPointUniforms(renderer),scene=new THREE.Scene();createDrones(scene,shared);
  const material=scene.children[1].material,u=material.uniforms;
  assert.ok(u.uMirrorBright.value>0&&u.uMirrorBright.value<=.2);
  assert.ok(u.uStretch.value<.5);assert.ok(u.uMirrorSizeMul.value>=3);
  assert.ok(material.fragmentShader.includes('1.0 - smoothstep(0.65, 1.0, d)'));
  assert.ok(material.fragmentShader.includes('c.x /= uStretch'));
  const world=new THREE.Scene();createWorld(world,shared);
  world.traverse(node=>{
    if(!node.isPoints||!node.material.uniforms.uMirror.value)return;
    const gain=Math.max(...node.geometry.attributes.aBrightness.array)*node.material.uniforms.uMirrorBright.value;
    assert.ok(gain<1,'background reflection brighter than drone light');
  });
});
check('input: controls/panels/links cannot begin gestures; cancellation and capture loss clear tracked IDs',()=>{
  const f=inputFixture();
  for(const target of [new Surface(),{closest:()=>({})}]){
    f.canvas.emit('pointerdown',{target});assert.equal(f.input.pointerCount,0);
  }
  f.canvas.emit('pointerdown',{pointerType:'mouse',button:2});assert.equal(f.input.pointerCount,0);
  f.canvas.emit('pointerdown');f.canvas.emit('pointercancel');assert.equal(f.input.pointerCount,0);
  f.canvas.emit('pointerdown');f.canvas.releasePointerCapture(1);assert.equal(f.input.pointerCount,0);
});
check('panel: playback/cue buttons, the single view button and information release are wired; removed controls stay gone',()=>{
  const f=panelFixture(),frame=evaluateShow(41);f.rig.update(frame,16/9);f.panel.update(frame);
  const click=s=>f.root.querySelector(s).emit('click');
  click('#play-btn');f.panel.update(frame);assert.equal(f.root.querySelector('#play-btn').textContent,'일시정지');
  click('#prev-btn');click('#next-btn');assert.deepEqual(f.jumps,[1,1]);
  assert.equal(f.rig.automatic,true);
  // The one view button: 자동 -> the other view -> 자동, label follows.
  const cycle=f.root.querySelector('#view-cycle'),shown=f.rig.view;f.panel.update(frame);assert.equal(cycle.textContent,'시점: 자동');
  click('#view-cycle');assert.equal(f.rig.automatic,false);f.rig.update(frame,16/9);assert.notEqual(f.rig.view,shown);f.panel.update(frame);
  assert.equal(cycle.textContent,'시점: '+(f.rig.view==='beachFront'?'해변':'대형'));
  click('#view-cycle');assert.equal(f.rig.automatic,true);f.panel.update(frame);assert.equal(cycle.textContent,'시점: 자동');
  assert.deepEqual(f.panel.state,{temperature:4000,laser:false});   // fixed render defaults, no controls
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  for(const id of ['recommend-btn','zoom-out-btn','zoom-in-btn','effects-btn','effects-panel','temperature','laser-btn','laser-label'])assert.ok(!html.includes('id="'+id+'"'),id);
  assert.ok(!html.includes('data-view')&&!html.includes('effects-panel'));
  for(const id of ['play-btn','prev-btn','next-btn','view-cycle','info-btn','look-btn'])assert.ok(html.includes('id="'+id+'"'),id);
  assert.equal((html.match(/data-program="/g)||[]).length,2);
  const panelSource=readFileSync(new URL('../src/ui/panel.js',import.meta.url),'utf8'),css=readFileSync(new URL('../src/styles/experience.css',import.meta.url),'utf8');
  assert.ok(!/recommend-btn|zoom-in-btn|zoom-out-btn|effects|data-view|#temperature|laser-btn/.test(panelSource));
  assert.ok(!/effects-|temperature-ends|laser-row|data-view|recommend-btn/.test(css));
  assert.ok(!/[.]view-cycles*{s*display:s*none/.test(css),'#view-cycle is shown at every width');
  // 둘러보기 is touch-only: hidden from main.js unless the pointer is coarse.
  const mainSource=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  assert.ok(mainSource.includes("$('#look-btn').hidden=!coarse"));assert.ok(mainSource.includes("const coarse=window.matchMedia('(pointer: coarse)').matches"));
  assert.ok(!mainSource.includes('effects-panel')&&!mainSource.includes('--effects-height'));
  // Offscreen pause uses the latest observer entry and resumes only its own pause; the first-screen show buttons hand focus to play.
  const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  assert.ok(main.includes('createOffscreenPause({clock,canResume:()=>!contextLost&&!document.hidden})'));
  assert.ok(main.includes('offscreen.onEntries(entries)'));
  assert.ok(/contextLost=true;offscreen[.]cancel[(][)];clock[.]pause[(][)]/.test(main));
  assert.ok(main.includes('clock.onChange(updateStarted)'));
  assert.match(html,/<canvas id="gl"[^>]*role="button"[^>]*aria-label="대형 가운데에 바람 보내기 [(]Enter·Space[)]"/);
  assert.ok(main.includes("$('#play-btn').focus({preventScroll:true})"));
  f.f.button.emit('click');f.f.canvas.emit('pointerdown');click('#info-btn');assert.equal(f.f.input.lookMode,false);
  assert.equal(f.f.canvas.style.touchAction,'pan-y');assert.deepEqual(f.scrollOptions,{behavior:'instant',block:'start'});
});
check('offscreen pause: pauses and resumes only its own pause; cancel, manual pause, batches, canResume, ended',()=>{
  const mk=(canResume=()=>true)=>{
    const clock={playing:false,sec:5,program:{durationSec:60},play(){this.playing=true;},pause(){this.playing=false;}};
    return {clock,op:createOffscreenPause({clock,canResume})};
  };
  const out=[{isIntersecting:false}],inn=[{isIntersecting:true}];
  let t=mk();t.clock.playing=true;t.op.onEntries(out);assert.equal(t.clock.playing,false);t.op.onEntries(inn);assert.equal(t.clock.playing,true);
  t=mk();t.clock.playing=true;t.op.onEntries(out);t.op.cancel();t.op.onEntries(inn);assert.equal(t.clock.playing,false);
  t=mk();t.op.onEntries(out);t.op.onEntries(inn);assert.equal(t.clock.playing,false);
  t=mk();t.clock.playing=true;t.op.onEntries([out[0],inn[0]]);assert.equal(t.clock.playing,true);
  let ok=false;t=mk(()=>ok);t.clock.playing=true;t.op.onEntries(out);t.op.onEntries(inn);assert.equal(t.clock.playing,false);
  t=mk();t.clock.playing=true;t.op.onEntries(out);t.clock.sec=60;t.op.onEntries(inn);assert.equal(t.clock.playing,false);
});
check('temperature: the render temperature changes uploaded white only; evaluateShow arrays and non-white colors are unchanged',()=>{
  const frame=evaluateShow(41),before=snapshot(frame),scene=new THREE.Scene(),drones=createDrones(scene,{}),f=panelFixture();
  let warm,cool;
  for(const value of [2700,6500]){
    f.panel.state.temperature=value;drones.update(frame,f.panel.state.temperature);
    const colors=scene.children[0].geometry.attributes.aColor.array;
    if(value===2700)warm=Array.from(colors.slice(1248,1251));else cool=Array.from(colors.slice(1248,1251));
    assert.deepEqual(snapshot(frame),before);assert.deepEqual(snapshot(evaluateShow(41)),before);
    for(let i=0;i<meta.count;i++)if(meta.layers.P_2027[i]==='back'){
      assert.deepEqual(Array.from(colors.slice(i*3,i*3+3)),Array.from(frame.colors.slice(i*3,i*3+3)));
    }
  }
  assert.notDeepEqual(warm,cool);assert.ok(warm[0]>cool[0]&&warm[2]<cool[2]);
  for(const hex of ['#FFE9B8','#FFFFFF','#FFF1D6']){
    const rgb=hex.match(/[A-F0-9]{2}/gi).map(v=>parseInt(v,16)/255);
    assert.notDeepEqual(displayedColor(...rgb,2700),displayedColor(...rgb,6500));
  }
  for(const rgb of [[1,.4,.1],[.2,.9,.8]])assert.deepEqual(displayedColor(...rgb,2700),rgb);
});
check('render: warm white and teal front luminance match; 2027 back layers keep their configured dim level; sunrise gradient stays saturated',()=>{
  const scene=new THREE.Scene(),drones=createDrones(scene,{}),a=scene.children[0].geometry.attributes;
  const lum=(i)=>{
    const j=i*3,c=a.aColor.array;return (.2126*c[j]+.7152*c[j+1]+.0722*c[j+2])*a.aBrightness.array[i]*a.aGain.array[i];
  };
  drones.update(evaluateShow(18));const front=meta.sectorIndices.CENTER.find(i=>meta.parts.P_2026[i]==='front'),teal=lum(front);
  drones.update(evaluateShow(41));near(lum(416),teal);
  const back=meta.layers.P_2027.findIndex(layer=>layer==='back');near(lum(back)/lum(416),poseParts.P_2027.back.brightness);
  const sunrise=evaluateShow(35);drones.update(sunrise);
  assert.deepEqual(Array.from(a.aColor.array),Array.from(sunrise.colors));
  const active=meta.sectorIndices.CENTER,low=active.reduce((a,b)=>sunrise.positions[a*3+1]<sunrise.positions[b*3+1]?a:b);
  const high=active.reduce((a,b)=>sunrise.positions[a*3+1]>sunrise.positions[b*3+1]?a:b);
  assert.ok(a.aColor.array[low*3+2]<.2);assert.ok(a.aColor.array[high*3+2]>.7);
  assert.ok(scene.children[0].material.fragmentShader.includes('vec3 col = vColor;'));
});
check('world: dark sand and independent background point-size cap/dimming survive close camera views',()=>{
  const renderer={getContext:()=>({ALIASED_POINT_SIZE_RANGE:1,getParameter:()=>[1,64]}),getPixelRatio:()=>2};
  const shared=createPointUniforms(renderer),scene=new THREE.Scene();createWorld(scene,shared);
  const lights=[];scene.traverse(node=>{if(node.isPoints)lights.push(node);});assert.ok(lights.length>0);
  for(const node of lights){
    assert.equal(node.material.uniforms.uMaxPx,shared.uBackgroundMaxPx);
    assert.ok(node.material.uniforms.uMaxPx.value<shared.uMinPx.value);
    assert.ok(node.geometry.attributes.aBrightness.array.every(v=>v<(node.material.uniforms.uWorldSize.value===8?.7:.4)));
  }
  assert.equal(show.palette.sand,'#0A0D14');
});

function rawLight(cue,sec,index) {
  const frame=evaluateShow(sec),j=index*3,out={};
  cue.light({index,sec,localSec:sec-cue.startSec,cue,cueIndex:score.indexOf(cue),sector:meta.sectors[index],
    layer:meta.layers[cue.toPose]?.[index]||'front',part:meta.parts[cue.toPose]?.[index]??null,x:frame.positions[j],y:frame.positions[j+1],z:frame.positions[j+2]},out);
  return out;
}
check('crossfade: moving cues except burst/hourglass starts at previous end light, interpolates, and reaches current light',()=>{
  for(const cue of score.filter(c=>c.moveSec>0&&!['burst','hourglass'].includes(c.id))) {
    const previous=score[score.indexOf(cue)-1],fade=Math.min(cue.moveSec,1.5);
    const before=evaluateShow(cue.startSec-1e-7),start=evaluateShow(cue.startSec),middle=evaluateShow(cue.startSec+fade/2),end=evaluateShow(cue.startSec+fade);
    for(let i=0;i<meta.count;i++) {
      const prev=rawLight(previous,previous.endSec-1e-9,i);
      const target=rawLight(cue,cue.startSec+fade,i),mid=rawLight(cue,cue.startSec+fade/2,i);
      for(const [key,k] of [['r',0],['g',1],['b',2]]) {
        near(start.colors[i*3+k],before.colors[i*3+k]);near(start.colors[i*3+k],prev[key]);
        near(middle.colors[i*3+k],(prev[key]+mid[key])/2);near(end.colors[i*3+k],target[key]);
      }
      near(start.brightness[i],before.brightness[i]);near(start.brightness[i],prev.brightness);
      near(middle.brightness[i],(prev.brightness+mid.brightness)/2);near(end.brightness[i],target.brightness);
    }
    const reference=snapshot(middle),out=allocFrame();
    evaluateShow(59,out);evaluateShow(0,out);assert.deepEqual(snapshot(evaluateShow(cue.startSec+fade/2,out)),reference);
  }
});
check('crossfade exceptions: wake origin lights fully at the wake start, the rest stay dim; burst starts immediately and keeps fast motion',()=>{
  const wake=evaluateShow(wakeStart),glow=evaluateShow(wakeStart-1e-6);
  assert.equal(wake.brightness[origin],1);assert.ok(glow.brightness[origin]<.5);
  for(let i=0;i<meta.count;i++)if(i!==origin)near(wake.brightness[i],glow.brightness[i],1e-6);
  const burst=evaluateShow(29);assert.ok(burst.brightness[416]>.99);
  assert.equal(score[6].moveSec,1.4);
  assert.deepEqual(Array.from(evaluateShow(32).positions),Array.from(poses.P_BURST));
});
const takeoff=score.find(c=>c.id==='takeoff');
// Independent of the score: lower air rows lead, delay 0 (y = 45 m) .. 1 (y = 141 m).
const airDelay=i=>(poses.P_AIR[i*3+1]-45)/96;
const staggered=(sec,i)=>{
  const raw=Math.min(1,Math.max(0,(sec-takeoff.startSec)/takeoff.moveSec)),s=takeoff.stagger.spread;
  return eases[takeoff.ease]((raw-airDelay(i)*s)/(1-s));
};
check('opening: 1.5 s ground hold on the sand, then a staggered takeoff; every position follows its own eased progress',()=>{
  assert.deepEqual(score.slice(0,4).map(c=>[c.id,c.startSec,c.endSec,c.moveSec,c.cameraPreset]),
    [['ground',0,1.5,0,'beachFront'],['takeoff',1.5,7.5,6,'beachFront'],['wake',7.5,12,0,'beachFront'],['form2026',12,21,5,'beachFront']]);
  assert.equal(takeoff.stagger.spread,.4);
  for(let i=0;i<meta.count;i++) {
    near(takeoff.stagger.delays[i],airDelay(i),1e-6);
    assert.equal(poses.P_GROUND[i*3+1],show.ground.y);
  }
  assert.equal(show.ground.y,.5);
  for(const sec of [0,1,1.5,2,3.1,4.5,5.7,6.9,7.5,9]) {
    const frame=evaluateShow(sec);
    for(let i=0;i<meta.count;i++)for(let k=0;k<3;k++) {
      const u=sec<takeoff.startSec?0:staggered(sec,i),j=i*3+k;
      near(frame.positions[j],Math.fround(poses.P_GROUND[j]+(poses.P_AIR[j]-poses.P_GROUND[j])*u),2e-5);
    }
  }
});
check('opening: lit drones at 0, 1, mid-takeoff, 8 and 12 s; dim warm white before the wake wave, full as it passes, 45% once settled',()=>{
  const counts={},nonPark=meta.count-meta.sectorIndices.PARK.length;
  for(const sec of [0,1,(takeoff.startSec+takeoff.endSec)/2,8,12]) {
    const f=evaluateShow(sec),lit=Array.from(f.brightness).filter(v=>v>.01).length;
    assert.ok(lit>0,'no lit drone at '+sec);counts[sec]=lit;
  }
  for(let sec=0;sec<12;sec+=.25) {
    const f=evaluateShow(sec);
    for(let i=0;i<meta.count;i++) {
      if(meta.sectors[i]==='PARK'){assert.equal(f.brightness[i],0);continue;}
      assert.ok(f.brightness[i]>=.3&&f.brightness[i]<=1,`drone ${i} at ${sec}: ${f.brightness[i]}`);
      if(sec<wakeStart&&i!==origin)near(f.brightness[i],.35,1e-6);
      hexToRgb(show.palette.wake).forEach((v,k)=>near(f.colors[i*3+k],v));
    }
  }
  assert.equal(counts[0],nonPark);assert.equal(counts[12],nonPark);
  // Focus (E1): once the wave has passed, the whole grid rests at 45%; nothing stays bright before the 2026 shape.
  const settled=evaluateShow(12-1e-6);
  for(let i=0;i<meta.count;i++)if(meta.sectors[i]!=='PARK')near(settled.brightness[i],.45,1e-6);
  console.log('Opening lit drones: '+JSON.stringify(counts));
});
check('stagger: takeoff heights rise monotonically, positions are continuous inside the cue and at its boundaries, lower rows lead row by row',()=>{
  let previous=evaluateShow(takeoff.startSec-.001).positions.slice(),maxStep=0;
  for(let sec=takeoff.startSec-.001+.005;sec<=takeoff.endSec+.01;sec+=.005) {
    const p=evaluateShow(sec).positions;
    for(let i=0;i<meta.count;i++) {
      assert.ok(p[i*3+1]>=previous[i*3+1]-1e-4,`drone ${i} descends at ${sec}`);
      maxStep=Math.max(maxStep,Math.hypot(p[i*3]-previous[i*3],p[i*3+1]-previous[i*3+1],p[i*3+2]-previous[i*3+2]));
    }
    previous=p.slice();
  }
  assert.ok(maxStep<.5,'max 5 ms step '+maxStep);
  for(const t of [takeoff.startSec,takeoff.endSec]) {
    const a=evaluateShow(t-1e-4).positions,b=evaluateShow(t+1e-4).positions;
    for(let k=0;k<a.length;k++)near(a[k],b[k],.01);
  }
  for(const sec of [2,3.5,5,6.5]) {
    const f=evaluateShow(sec),progress=i=>(f.positions[i*3+1]-poses.P_GROUND[i*3+1])/(poses.P_AIR[i*3+1]-poses.P_GROUND[i*3+1]);
    const rows=new Map();
    for(let i=0;i<meta.count;i++) {
      const y=poses.P_AIR[i*3+1];if(!rows.has(y))rows.set(y,[]);rows.get(y).push(progress(i));
    }
    const ordered=[...rows.entries()].sort((a,b)=>a[0]-b[0]).map(([,v])=>v);
    assert.equal(ordered.length,25);
    for(const row of ordered)assert.ok(Math.max(...row)-Math.min(...row)<1e-4,'row moves as one line at '+sec);
    for(let r=1;r<ordered.length;r++)assert.ok(ordered[r][0]<=ordered[r-1][0]+1e-6,'upper row ahead at '+sec);
    assert.ok(ordered[0][0]>ordered[24][0]+.02,'no visible stagger at '+sec);
  }
  console.log('Takeoff max 5 ms step: '+maxStep.toFixed(4)+' m');
});
check('stagger: generic per-cue mechanism; only the takeoff uses it; invalid delays or spread are rejected; minimum separation holds',()=>{
  assert.deepEqual(score.filter(c=>c.stagger).map(c=>c.id),['takeoff']);
  assert.ok(Object.isFrozen(takeoff.stagger));assert.ok(takeoff.stagger.delays instanceof Float32Array);
  const delays=takeoff.stagger.delays;evaluateShow(4);evaluateShow(2);assert.equal(takeoff.stagger.delays,delays);
  assert.equal(Math.min(...delays),0);assert.equal(Math.max(...delays),1);
  for(const bad of [{delays:new Float32Array(meta.count).fill(1.5),spread:.4},{delays:new Float32Array(meta.count),spread:1},
    {delays:new Float32Array(meta.count-1),spread:.4},{delays:new Float32Array(meta.count),spread:-.1}]) {
    const invalid=score.map(c=>({...c}));invalid[1].stagger=bad;assert.throws(()=>validateScore(invalid));
  }
  const synced=score.map(c=>({...c}));synced[1].stagger=null;assert.equal(validateScore(synced),true);
  let minimum=Infinity;
  for(let step=0;step<=40;step++) {
    const p=evaluateShow(takeoff.startSec+takeoff.moveSec*step/40).positions;
    for(let i=0;i<meta.count;i++)for(let j=i+1;j<meta.count;j++) {
      const d=(p[i*3]-p[j*3])**2+(p[i*3+1]-p[j*3+1])**2+(p[i*3+2]-p[j*3+2])**2;if(d<minimum)minimum=d;
    }
  }
  assert.ok(Math.sqrt(minimum)>=1.4,'staggered takeoff min distance '+Math.sqrt(minimum));
  console.log('Staggered takeoff min distance: '+Math.sqrt(minimum).toFixed(6)+' m');
});
check('opening: warm-white wake propagates outward from the origin at the configured wave speed, brightening dim drones, then each settles to 45%',()=>{
  const start=poses.P_AIR.slice(origin*3,origin*3+3);
  for(const i of meta.sectorIndices.CENTER.filter(i=>i!==origin).slice(0,40)) {
    const distance=Math.hypot(...start.map((v,k)=>poses.P_AIR[i*3+k]-v)),arrival=wakeStart+distance/65;
    if(arrival+.2>=12)continue;
    near(evaluateShow(Math.max(wakeStart,arrival-.01)).brightness[i],.35,1e-6);
    assert.ok(evaluateShow(arrival+.1).brightness[i]>.49);
    near(evaluateShow(arrival+.21).brightness[i],1);
    assert.deepEqual(Array.from(evaluateShow(arrival+.21).colors.slice(i*3,i*3+3)),Array.from(evaluateShow(wakeStart).colors.slice(origin*3,origin*3+3)));
    // Full for 0.3 s after the wave, then an eased 1 s fall to 45% (never a step): at most 0.3 per 1/3 s.
    if(arrival+1.35>=12)continue;
    let previous=evaluateShow(arrival+.3).brightness[i];near(previous,1,1e-4);
    for(let t=arrival+.3+1/12;t<arrival+1.35;t+=1/12) {
      const b=evaluateShow(t).brightness[i];assert.ok(b<=previous+1e-6&&previous-b<.1,`settle step at ${t}`);previous=b;
    }
    near(evaluateShow(arrival+1.31).brightness[i],.45,1e-4);
  }
});
check('camera: the 0-12 s beach view frames every lit drone (automatic rig and preset, 1280x720, 390x844, 320x932); ground grid sits above the dock',()=>{
  for(const [w,h] of [[1280,720],[390,844],[320,932]]) {
    const aspect=w/h,rig=createRig({reducedMotion:true});
    for(let sec=0;sec<12;sec+=.1) {
      const frame=evaluateShow(sec),pose=rig.update(frame,aspect,allocCameraPose());
      assert.equal(rig.view,'beachFront');near(pose.position[1],show.audience.eye);
      for(const p of [...litNdc(frame,pose,aspect),...litNdc(frame,cameraPose('beachFront',frame,undefined,aspect),aspect)])
        assert.ok(Math.abs(p.x)<1&&Math.abs(p.y)<1&&p.z<1,`beach ${sec.toFixed(2)} s ${w}x${h}`);
    }
    const ground=litNdc(evaluateShow(0),cameraPose('beachFront',evaluateShow(0),undefined,aspect),aspect).map(p=>p.y);
    assert.ok(Math.min(...ground)>-.7,'ground grid too low '+Math.min(...ground));
    const air=litNdc(evaluateShow(11),cameraPose('beachFront',evaluateShow(11),undefined,aspect),aspect).map(p=>p.y);
    assert.ok(Math.max(...air)-Math.min(...air)>.3,'air grid too small');
  }
  assert.equal(evaluateShow(12).cameraPreset,'beachFront');assert.equal(evaluateShow(29).cameraPreset,'formationOblique');
});
check('camera: every scripted beach-view second after 12 s (2026, hourglass, countdown, 2027) frames every lit drone at 1280x720, 390x844, 320x932',()=>{
  const bad=[];
  for(const [w,h] of [[1280,720],[390,844],[320,932]]) {
    const aspect=w/h,rig=createRig({reducedMotion:true});
    for(let sec=12;sec<60;sec+=.25) {
      const frame=evaluateShow(sec);if(frame.cameraPreset!=='beachFront')continue;
      const pose=rig.update(frame,aspect,allocCameraPose());
      for(const p of litNdc(frame,pose,aspect)) if(!(Math.abs(p.x)<=1&&Math.abs(p.y)<=1&&p.z<1)){bad.push(`${sec.toFixed(2)} s ${w}x${h} x=${p.x.toFixed(2)} y=${p.y.toFixed(2)}`);break;}
    }
  }
  assert.equal(bad.length,0,bad.slice(0,8).join(' | '));
});
check('laser: default off; switch off always hides; switch on only permits hold2027 and outro',()=>{
  const scene=new THREE.Scene(),lasers=createLasers(scene),beams=scene.getObjectByName('bridge-lasers');
  assert.equal(beams.visible,false);
  for(const cue of score)for(const enabled of [false,true,false]) {
    const f=evaluateShow(cue.startSec+.2);lasers.update(f,enabled);
    assert.equal(beams.visible,enabled&&['hold2027','outro'].includes(f.cue.id));assert.equal(laserVisible(f,enabled),beams.visible);
  }
});
check('laser: 8 bridge-deck emitters, 900m beams, additive fading lines, same time gives identical sweep geometry',()=>{
  const scene=new THREE.Scene(),lasers=createLasers(scene),beams=scene.getObjectByName('bridge-lasers'),f=evaluateShow(48);
  lasers.update(f,true);const positions=Array.from(beams.geometry.attributes.position.array);
  assert.equal(positions.length,48);assert.equal(beams.material.blending,THREE.AdditiveBlending);
  assert.equal(beams.material.depthWrite,false);assert.ok(beams.material.fragmentShader.includes('1.0-vAlong'));
  for(let i=0;i<8;i++) {
    const p=positions.slice(i*6,i*6+6);near(p[0],-400+i*800/7,1e-4);near(p[1],show.world.bridge.deckY+2);near(p[2],show.world.bridge.z);
    near(Math.hypot(p[3]-p[0],p[4]-p[1],p[5]-p[2]),900,1e-4);assert.ok(p[4]>p[1]);
  }
  lasers.update(evaluateShow(55),true);lasers.update(f,true);
  assert.deepEqual(Array.from(beams.geometry.attributes.position.array),positions);
  assert.deepEqual(laserAngles(48),laserAngles(48));assert.notDeepEqual(laserAngles(48),laserAngles(49));
});
check('twinkle: seeded 1..2Hz oscillation stays within ±15% and varies by drone',()=>{
  const frequencies=new Set();
  for(let i=0;i<meta.count;i++) {
    const rate=1+hash01(i,'hold2027',1);assert.ok(rate>=1&&rate<2);frequencies.add(rate);
    const phase=hash01(i,'hold2027',0)*Math.PI*2;
    for(const sec of [42,42.1,43.2,46.789,49.99]) {
      const f=evaluateShow(sec),layer=meta.layers.P_2027[i];
      const base=meta.sectors[i]==='PARK'||layer==='park'?0:poseParts.P_2027[meta.parts.P_2027[i]].brightness;
      near(f.brightness[i],base*(1+.15*Math.sin((sec-42)*rate*2*Math.PI+phase)));
    }
  }
  assert.ok(frequencies.size>900);
});
check('input: 4 CSS-pixel dead zone once per gesture, free two-axis drag, exact 0.4 degrees/pixel, double-click recommends',()=>{
  for(const [x,y,expected] of [[20,10,[16,6]],[10,20,[6,16]],[-20,10,[-16,6]]]) {
    const f=inputFixture();f.canvas.emit('pointerdown');
    f.canvas.emit('pointermove',{clientX:3,clientY:4});assert.equal(f.rotations.length,0);
    f.canvas.emit('pointermove',{clientX:x,clientY:y});assert.deepEqual(f.rotations[0],expected);
    f.canvas.emit('pointermove',{clientX:x+30,clientY:y+40});assert.deepEqual(f.rotations[1],[30,40]);
    f.canvas.emit('pointerup');f.canvas.emit('pointerdown');f.canvas.emit('pointermove',{clientX:y,clientY:x});
    assert.deepEqual(f.rotations.at(-1),[y-Math.sign(y)*4,x-Math.sign(x)*4]);
  }
  const rig=createRig({reducedMotion:true});rig.update(evaluateShow(18),16/9);rig.select('formationOblique');
  const before=rig.state;rig.rotate(100,0);near(rig.state.yaw-before.yaw,-40*Math.PI/180);near(rig.state.pitch,before.pitch);
  const yaw=rig.state.yaw;rig.rotate(0,20);near(rig.state.yaw,yaw);near(rig.state.pitch-before.pitch,8*Math.PI/180);
  // A diagonal drag changes yaw and pitch in the same gesture, through the real rig.
  const live=createRig({reducedMotion:true});live.update(evaluateShow(18),16/9);live.select('formationOblique');
  const f=inputFixture(false,live),start=live.state;
  f.canvas.emit('pointerdown',{pointerType:'mouse'});
  f.canvas.emit('pointermove',{clientX:24,clientY:14});
  near(live.state.yaw-start.yaw,-20*.4*Math.PI/180);near(live.state.pitch-start.pitch,10*.4*Math.PI/180);
  f.canvas.emit('pointermove',{clientX:34,clientY:24});
  near(live.state.yaw-start.yaw,-30*.4*Math.PI/180);near(live.state.pitch-start.pitch,20*.4*Math.PI/180);
  f.canvas.emit('pointerup');
  // Double-click returns to the scripted camera, same as the button.
  const g=inputFixture(false,live);
  assert.equal(live.automatic,false);f.canvas.emit('dblclick');assert.equal(live.automatic,true);
  live.rotate(10,0);assert.equal(live.automatic,false);g.canvas.emit('dblclick',{target:new Surface()});assert.equal(live.automatic,false);
  g.canvas.emit('dblclick');assert.equal(live.automatic,true);
});
check('world: near-black fog-free building bodies, horizon haze, readable bridge lights above smaller/dimmer windows',()=>{
  const renderer={getContext:()=>({ALIASED_POINT_SIZE_RANGE:1,getParameter:()=>[1,64]}),getPixelRatio:()=>1};
  const scene=new THREE.Scene();createWorld(scene,createPointUniforms(renderer));
  for(const name of ['city-bodies','beach-bodies']) {
    const body=scene.getObjectByName(name);assert.equal(body.material.color.getHexString(),'0b0f18');assert.equal(body.material.fog,false);
    assert.equal(body.instanceColor,null);
  }
  assert.equal(show.palette.skyTop,'#010207');assert.equal(show.palette.skyHorizon,'#0B1226');
  const bridge=scene.getObjectByName('bridge-lights'),windows=[];
  scene.traverse(node=>{if(node.name==='windows')windows.push(node);});assert.equal(windows.length,2);
  const max=arr=>Math.max(...arr);
  for(const w of windows) {
    assert.ok(w.material.uniforms.uWorldSize.value<bridge.material.uniforms.uWorldSize.value);
    assert.ok(max(w.geometry.attributes.aBrightness.array)<max(bridge.geometry.attributes.aBrightness.array));
  }
  const color=bridge.geometry.attributes.aColor.array;
  near(color[0],1);near(color[1],226/255);near(color[2],184/255);
});
check('wireframes: counts by part, closed contours, every corner has five depth points, 36m extrusion and +28 deg yaw',()=>{
  const angle=28*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
  for(const year of ['2026','2027']) {
    const name='P_'+year,wf=meta['wireframe'+year],p=poses[name],parts=meta.parts[name];
    const point=i=>Array.from(p.slice(i*3,i*3+3));
    const local=i=>{const [x,y,z]=point(i);return [c*x-s*z,y-95,s*x+c*z];};
    const formed=parts.flatMap((part,i)=>['front','back','depth'].includes(part)?[i]:[]);
    assert.equal(wf.depth,36);assert.equal(wf.depthInterior,5);assert.equal(wf.yawDeg,28);
    assert.equal(wf.cornerEdges.length,year==='2026'?44:39);
    assert.equal(wf.contours.length,year==='2026'?12:10);
    for(let g=0;g<4;g++) {
      const ids=formed.filter(i=>meta.glyphs[name][i]===g);
      const counts=Object.fromEntries(['front','back','depth'].map(part=>[part,ids.filter(i=>parts[i]===part).length]));
      assert.deepEqual(counts,Object.fromEntries(['front','back','depth'].map(part=>[part,wf.counts[g][part]])));
      assert.equal(ids.length,wf.counts[g].total);
      const front=ids.filter(i=>parts[i]==='front').map(local);
      near(Math.max(...front.map(p=>p[0]))-Math.min(...front.map(p=>p[0])),44,2e-5);
      near(Math.min(...front.map(p=>p[0])),-106+g*56,2e-5);
      near(Math.min(...front.map(p=>p[1])),-35);near(Math.max(...front.map(p=>p[1])),35);
    }
    console.log(year+' counts: '+JSON.stringify(wf.counts));
    console.log(year+' parts: '+JSON.stringify(Object.fromEntries(['front','depth','back','park'].map(part=>[part,parts.filter(v=>v===part).length]))));
    const turns=new Set(),seen=new Set();
    for(const contour of wf.contours) {
      assert.equal(contour.ids.length,new Set(contour.ids).size);
      const front=contour.part==='front';
      contour.ids.forEach((i,k)=>{
        assert.equal(parts[i],contour.part);assert.ok(!seen.has(i));seen.add(i);
        const a=local(contour.ids[(k+contour.ids.length-1)%contour.ids.length]),b=local(i),d=local(contour.ids[(k+1)%contour.ids.length]);
        near(b[2],front?18:-18,1e-5);
        const distance=Math.hypot(d[0]-b[0],d[1]-b[1]);
        assert.ok(distance>=(front?3.5:4)-1e-5&&distance<=(front?4.25:6)+1e-5,'edge sample spacing '+distance);
        const cross=(b[0]-a[0])*(d[1]-b[1])-(b[1]-a[1])*(d[0]-b[0]);
        if(front&&Math.abs(cross)>.01)turns.add(i);
      });
    }
    assert.deepEqual([...turns].sort((a,b)=>a-b),wf.cornerEdges.map(e=>e.front).sort((a,b)=>a-b));
    for(const edge of wf.cornerEdges) {
      assert.equal(edge.interior.length,5);
      const a=point(edge.front),b=point(edge.back);
      near(a[0]-b[0],36*s,2e-5);near(a[2]-b[2],36*c,2e-5);near(a[1],b[1]);
      const la=local(edge.front);near(la[0],edge.local[0],2e-5);near(la[1],edge.local[1]);
      edge.interior.forEach((i,k)=>{
        assert.equal(parts[i],'depth');assert.ok(!seen.has(i));seen.add(i);
        const v=point(i);for(let axis=0;axis<3;axis++)near(v[axis],a[axis]+(b[axis]-a[axis])*(k+1)/6,2e-5);
      });
    }
    assert.equal(seen.size,formed.length);
    assert.equal(new Set(Array.from({length:meta.count},(_,i)=>point(i).join(','))).size,meta.count);
    assert.equal(wf.beadSpacing.length,meta.count);
    if(year==='2026') {
      assert.equal(meta.layers.P_2026,undefined);assert.equal(formed.length,meta.sectorIndices.CENTER.length);
      for(const i of [...meta.sectorIndices.LEFT,...meta.sectorIndices.RIGHT,...meta.sectorIndices.PARK])assert.equal(parts[i],null);
    }
  }
});
check('pose parts: exact palette/brightness/size for both wireframes and hourglass, including panel masks',()=>{
  for(const [sec,name] of [[18,'P_2026'],[23,'P_HOURGLASS'],[41.5,'P_2027']]) {
    const frame=evaluateShow(sec);
    for(let i=0;i<meta.count;i++) {
      const part=meta.parts[name][i],spec=poseParts[name][part];
      near(frame.scales[i],spec?.size??(name==='P_HOURGLASS'&&part===null?show.hourglass.digitSize:1));
      if(!spec||['sandBottom','stream','spare','park'].includes(part))continue;
      near(frame.brightness[i],spec.brightness);
      hexToRgb(show.palette[spec.color]).forEach((v,k)=>near(frame.colors[i*3+k],v));
    }
  }
  // Focus lighting (E1): the subject parts stay at 1; supporting strokes, glass and frame are dim. Colors and sizes unchanged.
  assert.deepEqual(show.wireframe2026.parts,{front:{color:'tealFront',brightness:1,size:1},depth:{color:'tealDepth',brightness:.25,size:.85},back:{color:'tealBack',brightness:.12,size:.75}});
  assert.deepEqual(show.wireframe2027.parts,{front:{color:'sunTop',brightness:1,size:1},depth:{color:'tealDepth',brightness:.25,size:.85},back:{color:'tealFront',brightness:.12,size:.75},park:{color:'tealBack',brightness:0,size:1}});
  assert.deepEqual(Object.fromEntries(Object.entries(show.hourglass.parts).map(([k,p])=>[k,[p.color,p.brightness,p.preBurst,p.size]])),
    {glass:['tealDepth',.35,.75,.9],frame:['sunMiddle',.5,.9,1],sandTop:['burstGold',1,undefined,.9],sandBottom:['burstGold',1,undefined,.9],stream:['burstGold',1,undefined,.7],spare:['tealBack',0,undefined,1]});
  for(const sec of [0,8,29,32,35])assert.ok(evaluateShow(sec).scales.every(v=>v===1));
  for(let digit=5;digit>=1;digit--) {
    const lit=Array.from(evaluateShow(29-digit).brightness).filter(v=>v>0).length;
    const counts=meta.hourglass.counts,stream=digit===5?0:counts.stream;
    assert.equal(lit,counts.glass+counts.frame+counts.sandTop+stream+meta.digitMasks.LEFT[digit].length+meta.digitMasks.RIGHT[digit].length);
    console.log('Hourglass countdown '+digit+': '+lit+' lit');
  }
});
// E1 focus lighting: in each scene only the subject is bright (> .6); supporting strokes are dim and leftovers off.
const BRIGHT=.6,litCounts=f=>{let lit=0,bright=0;for(const b of f.brightness){if(b>.05)lit++;if(b>BRIGHT)bright++;}return [lit,bright];};
// Sunrise subject, recomputed from P_SUN heights: rim (u < .07), rows every 15 degrees of elevation (+/-2.7), crown (u > .995).
const sunElevation=i=>Math.asin(Math.min(1,Math.max(0,(poses.P_SUN[i*3+1]-meta.sun.center[1])/meta.sun.radius)))*180/Math.PI;
const onSunRow=i=>{const e=sunElevation(i);return e<Math.asin(.07)*180/Math.PI||e>Math.asin(.995)*180/Math.PI||[15,30,45,60,75].some(d=>Math.abs(e-d)<2.7);};
check('focus: per scene the bright set (> .6) is the subject only; supporting strokes, glass and frame stay dim, leftovers off',()=>{
  const side=i=>meta.sectors[i]==='LEFT'||meta.sectors[i]==='RIGHT',park=i=>meta.sectors[i]==='PARK';
  // [label, seconds, subject, every subject drone must be bright, brightest non-subject drone]
  const scenes=[
    ['wake settled',[11,11.5,11.99],()=>false,false,.45],
    ['2026',[14,16,18,20.9],i=>meta.parts.P_2026[i]==='front',true,.25],
    ['hourglass/countdown',[22.6,23.5,24,25.5,26.5,27.9],i=>['sandTop','sandBottom','stream'].includes(meta.parts.P_HOURGLASS[i])||side(i),false,.5],
    ['sunrise',[33.5,35,36.9],i=>!park(i)&&onSunRow(i),true,.2],
    ['2027',[39,41.5,44,46,50,55,60],i=>meta.parts.P_2027[i]==='front',true,.25*1.15],
  ];
  const summary=[];
  for(const [label,times,subject,allBright,dimMax] of scenes) for(const sec of times) {
    const f=evaluateShow(sec);
    for(let i=0;i<meta.count;i++) {
      const b=f.brightness[i];
      if(subject(i)){if(allBright)assert.ok(b>BRIGHT,`${label} ${sec} s: subject drone ${i} only ${b}`);}
      else assert.ok(b<=dimMax+1e-6,`${label} ${sec} s: drone ${i} is not the subject but ${b}`);
    }
    if(sec===times[0])summary.push(label+' '+sec+' s '+litCounts(f).join('/'));
  }
  // The countdown digits are lit only through their mask; the hourglass sand sits at full brightness where it is.
  const f=evaluateShow(26.5);
  assert.ok(meta.digitMasks.LEFT[3].every(i=>f.brightness[i]===1)&&meta.digitMasks.RIGHT[3].every(i=>f.brightness[i]===1));
  console.log('Focus lit / bright: '+summary.join(', '));
});
check('focus: sunrise keeps at most 500 drones bright in one fixed set; about a quarter of the rest dim, the others off',()=>{
  const reference=Array.from(evaluateShow(33.5).brightness),nonPark=meta.count-meta.sectorIndices.PARK.length;
  const bright=reference.filter(b=>b>BRIGHT).length,dim=reference.filter(b=>b>.05&&b<=BRIGHT).length;
  assert.ok(bright>=300&&bright<=500,'sunrise bright '+bright);
  assert.ok(Math.abs(dim-(nonPark-bright)*.25)<=(nonPark-bright)*.06,'sunrise dim '+dim);
  assert.ok(reference.every(b=>b===0||Math.abs(b-.2)<1e-6||b===1));
  // Fixed per drone: identical brightness every 1/12 s from the end of the fade-in to the cue end (drones still move until 34.5 s).
  for(let t=33.5;t<37;t+=1/12)assert.deepEqual(Array.from(evaluateShow(t).brightness),reference,'sunrise flicker at '+t);
  for(let t=32;t<37;t+=.1)assert.ok(litCounts(evaluateShow(t))[1]<=500,'sunrise bright at '+t);
  console.log('Sunrise: '+bright+' bright, '+dim+' dim, '+(nonPark-bright-dim)+' off');
});
check('focus: lit counts (> .05, > .6) are deterministic for the same second, whatever ran before and on a freshly built program',()=>{
  const times=[5,10,19,22,26,30,35,40,46,55],fresh=createCountdownProgram(),reference=times.map(t=>litCounts(evaluateShow(t)));
  const out=allocFrame(),shuffled=[...times.filter((_,k)=>k%2),...times.filter((_,k)=>!(k%2))];
  for(const order of [times,times.toReversed(),shuffled]) for(const t of order) {
    assert.deepEqual(litCounts(evaluateShow(t,out)),reference[times.indexOf(t)],'shared buffer at '+t);
    assert.deepEqual(litCounts(evaluateProgram(fresh,t)),reference[times.indexOf(t)],'fresh program at '+t);
  }
  console.log('Lit counts (> .05 / > .6): '+times.map((t,k)=>t+' s '+reference[k].join('/')).join(', '));
});
check('focus: glass and frame ease up to their preBurst level over the countdown\'s last second, so the 29 s switch-on stays small',()=>{
  const parts=meta.parts.P_HOURGLASS;
  for(const part of ['glass','frame']) {
    const spec=poseParts.P_HOURGLASS[part],ids=meta.sectorIndices.CENTER.filter(i=>parts[i]===part);
    for(const sec of [24,26,28])for(const i of ids)near(evaluateShow(sec).brightness[i],spec.brightness);
    let previous=spec.brightness;
    for(let t=28+1/12;t<29;t+=1/12){const b=evaluateShow(t).brightness[ids[0]];assert.ok(b>=previous-1e-6&&b-previous<.1,part+' step at '+t);previous=b;}
    const end=evaluateShow(29-1e-6),burst=evaluateShow(29);
    for(const i of ids){near(end.brightness[i],spec.preBurst,1e-4);assert.ok(burst.brightness[i]-end.brightness[i]<=.25+1e-4);}
  }
});
check('photosensitive: no 1/3 s window changes > .5 on 25% of lit drones except the 29 s burst switch-on, which stays at its pre-E1 size',()=>{
  const STEP=1/12,out=allocFrame(),times=[],bs=[];
  for(let k=0;k*STEP<=60+1e-9;k++){times.push(Math.min(60,k*STEP));evaluateShow(times[k],out);bs.push(Float32Array.from(out.brightness));}
  const other=[0,0],burst=[0,0];
  for(let k=0;k<bs.length;k++)for(let d=1;d<=4&&k+d<bs.length;d++) {
    let lit=0,big=0;
    for(let i=0;i<meta.count;i++){const a=bs[k][i],b=bs[k+d][i];if(Math.max(a,b)>.05)lit++;if(Math.abs(a-b)>.5)big++;}
    const share=lit?big/lit:0,slot=times[k]<29&&times[k+d]>=29?burst:other;
    if(share>slot[0]){slot[0]=share;slot[1]=times[k];}
  }
  assert.ok(other[0]<.25,`flash share ${other[0]} at ${other[1]} s`);
  // Before E1 the burst switch-on measured 27.4% (glass and frame were at .75/.9 when it fired).
  assert.ok(burst[0]<=.275,`burst switch-on share ${burst[0]}`);
  console.log(`Flash share: worst ${(other[0]*100).toFixed(1)}% at ${other[1].toFixed(2)} s; burst switch-on ${(burst[0]*100).toFixed(1)}% at ${burst[1].toFixed(2)} s`);
});
check('beads: projected diameter / front spacing follows the depth cue (near larger, far smaller) at the real beach camera, sharp core/soft halo, energy compensation',()=>{
  const renderer={getContext:()=>({ALIASED_POINT_SIZE_RANGE:1,getParameter:()=>[1,64]}),getPixelRatio:()=>1};
  const shared=createPointUniforms(renderer),scene=new THREE.Scene(),drones=createDrones(scene,shared);
  const frame=evaluateShow(17),material=scene.children[0].material,a=scene.children[0].geometry.attributes;
  drones.update(frame);assert.equal(material.uniforms.uEdgeSized.value,1);
  assert.equal(material.uniforms.uMinPx,shared.uBeadMinPx);
  let minRatio=Infinity,maxRatio=0;
  for(const [width,height] of [[1280,720],[390,844]]) {
    const camera=createCamera();camera.apply(cameraPose('beachFront',frame,undefined,width/height),width/height);
    drones.update(frame,4000,camera.camera);
    const u=material.uniforms,viewDepth=v=>-v.clone().applyMatrix4(camera.camera.matrixWorldInverse).z;
    const focus=viewDepth(new THREE.Vector3(...show.formationCenter));
    // Same factor as the shader: near/far size mix, applied only to the central formation.
    const depthSize=(i,p)=>{
      const k=Math.max(-1,Math.min(1,(viewDepth(p)-focus)/u.uDepthRange.value)),t=(k+1)/2;
      const r=Math.hypot(frame.positions[i*3],frame.positions[i*3+2]),e=Math.max(0,Math.min(1,(r-118)/32)),cue=1-e*e*(3-2*e);
      return 1+(u.uNearSize.value+(u.uFarSize.value-u.uNearSize.value)*t-1)*cue;
    };
    const project=v=>v.clone().project(camera.camera).multiply(new THREE.Vector3(width/2,height/2,1));
    const sizeAt=(i,spacing,p)=>Math.max(show.points.beadMinPx,Math.min(show.points.maxPx,spacing*show.points.beadSpacingRatio*frame.scales[i]))*depthSize(i,p);
    for(const contour of meta.wireframe2026.contours.filter(c=>c.part==='front')) for(let k=0;k<contour.ids.length;k++) {
      const i=contour.ids[k],p=new THREE.Vector3(...frame.positions.slice(i*3,i*3+3)),screen=project(p);
      const neighbors=[contour.ids[(k+1)%contour.ids.length],contour.ids[(k+contour.ids.length-1)%contour.ids.length]];
      const distance=v=>Math.hypot(v.x-screen.x,v.y-screen.y);
      const actualSpacing=Math.min(...neighbors.map(j=>distance(project(new THREE.Vector3(...frame.positions.slice(j*3,j*3+3))))));
      const shaderSpacing=Math.min(...[a.aSpacingA,a.aSpacingB].map(attr=>distance(project(p.clone().add(new THREE.Vector3().fromBufferAttribute(attr,i))))));
      near(shaderSpacing,actualSpacing,2e-5);
      const ratio=sizeAt(i,shaderSpacing,p)/actualSpacing;
      // Depth cue range: ratio x far size (.7) .. ratio x near size (1.2), with the 0.5 px floor and 24 px cap.
      assert.ok(ratio>=show.points.beadSpacingRatio*.7-.02&&ratio<=show.points.beadSpacingRatio*1.2+.02,'diameter / spacing '+ratio);
      minRatio=Math.min(minRatio,ratio);maxRatio=Math.max(maxRatio,ratio);
    }
  }
  console.log('Bead diameter / projected front spacing: '+minRatio.toFixed(6)+'..'+maxRatio.toFixed(6));
  assert.ok(material.vertexShader.includes('pow(baseRaw / max(gl_PointSize, 0.001), 2.0)'));
  assert.ok(material.fragmentShader.includes('halo * 0.22 + core * 0.78'));
  // core widened by the reviewer so distant beads stay visible; energy compensation floored at 0.75
  assert.ok(material.fragmentShader.includes('1.0 - smoothstep(0.22, 0.48, d)'));
  assert.ok(material.vertexShader.includes('max(0.75, min(1.0, pow(baseRaw / max(gl_PointSize, 0.001), 2.0)))'));
  drones.update(evaluateShow(30));assert.equal(material.uniforms.uEdgeSized.value,0);
});
check('debug ?t=24 seeks to hourglass countdown and stays paused; absent/invalid values preserve normal start',()=>{
  let stamp=0;const visibility={hidden:false,addEventListener(){},removeEventListener(){}};
  const clock=createClock({now:()=>stamp,requestFrame:()=>1,cancelFrame(){},visibility});
  for(const query of ['', '?t=', '?t=wat', '?t=Infinity']) {assert.equal(applyDebugTime(clock,query),false);assert.equal(clock.sec,0);}
  clock.play();stamp=100;
  assert.equal(applyDebugTime(clock,'?t=24'),true);assert.equal(clock.sec,24);assert.equal(clock.playing,false);
  stamp=10000;assert.equal(clock.sec,24);assert.equal(evaluateShow(clock.sec).cue.id,'countdown');
  applyDebugTime(clock,'?t=-10');assert.equal(clock.sec,0);
  applyDebugTime(clock,'?t=100');assert.equal(clock.sec,60);assert.equal(clock.playing,false);
  clock.dispose();
  const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  assert.ok(main.includes('applyDebugTime(clock,window.location.search)'));
});
check('draft score: exact times, moves and presets from 12 s on are unchanged',()=>{
  // Beach view for the shapes the audience reads (2026, hourglass, countdown, 2027); 대형 view only for the burst and sunrise.
  const expected=[['form2026',12,21,5,'beachFront'],['hourglass',21,24,3,'beachFront'],['countdown',24,29,0,'beachFront'],['burst',29,32,1.4,'formationOblique'],['sunrise',32,37,2.5,'formationOblique'],['form2027',37,42,4,'beachFront']];
  for(const [id,start,end,move,preset] of expected) {
    const cue=score.find(c=>c.id===id);assert.equal(cue.startSec,start);assert.equal(cue.endSec,end);assert.equal(cue.moveSec,move);assert.equal(cue.cameraPreset,preset);
  }
  assert.deepEqual(score.slice(9).map(c=>[c.id,c.startSec,c.endSec,c.moveSec,c.cameraPreset]),[['hold2027',42,50,0,'beachFront'],['outro',50,60,0,'beachFront']]);
  assert.ok(score.every(c=>!('sheetStep' in c)));
});
check('sectors: total 1000, CENTER 858, sides 69 each, PARK 4; hourglass part counts fit CENTER',()=>{
  const counts=Object.fromEntries(Object.entries(meta.sectorIndices).map(([part,ids])=>[part,ids.length]));
  assert.deepEqual(counts,{CENTER:858,LEFT:69,RIGHT:69,PARK:4});assert.equal(Object.values(counts).reduce((a,b)=>a+b),1000);
  const parts=meta.parts.P_HOURGLASS;
  const hg=Object.fromEntries(Object.keys(show.hourglass.parts).map(part=>[part,parts.filter(v=>v===part).length]));
  assert.deepEqual(hg,meta.hourglass.counts);assert.equal(Object.values(hg).reduce((a,b)=>a+b),counts.CENTER);
  assert.ok(Math.abs(hg.sandTop-hg.sandBottom)<=2);assert.ok(hg.spare>0);
  console.log('Sectors: '+JSON.stringify(counts)+'; total 1000');console.log('Hourglass parts: '+JSON.stringify(hg));
});
check('hourglass: profile rings, twisted meridians, frame, interior lattice, ranks, hidden spares and fixed sides/PARK',()=>{
  const p=poses.P_HOURGLASS,parts=meta.parts.P_HOURGLASS,ranks=meta.hourglass.sandRanks;
  const radius=y=>{const h=Math.min(1,Math.abs(y)/60);return h<=.8?4+36*Math.sin(Math.min(1,h/.8)*Math.PI/2):40*(1-.15*((h-.8)/.2)**2);};
  const point=i=>[p[i*3],p[i*3+1]-95,p[i*3+2]];
  const ids=part=>meta.sectorIndices.CENTER.filter(i=>parts[i]===part);
  assert.equal(new Set(meta.sectorIndices.CENTER.map(i=>point(i).join(','))).size,858);
  for(const i of meta.sectorIndices.CENTER) {
    const [x,y,z]=point(i),r=Math.hypot(x,z),part=parts[i];
    assert.ok(y>=-66-1e-5&&y<=66+1e-5);
    if(part==='glass'){near(r,radius(y),.001);assert.ok(Math.abs(y)<=60.001);}
    if(part==='frame'){near(r,48,1e-4);assert.ok(Math.abs(y)<=66.001);}
    if(part==='sandTop'||part==='sandBottom') {
      assert.ok(r<=radius(y)-4+1e-4);assert.ok(ranks[i]>=0&&ranks[i]<=1);
      if(part==='sandTop')assert.ok(y>=3&&y<=36);
      else {assert.ok(y>=-58&&y<=-22);assert.ok(r<=32*(-22-y)/36+1e-4);}
    }
    if(part==='stream'){near(r,0);assert.ok(y<=0&&y>=-22);}
    if(part==='spare'){near(z,-70);assert.ok(y+95>=40&&y+95<=150);}
  }
  for(const sign of [-1,1])for(const h of [.15,.35,.55,.75,.92]) {
    const ring=ids('glass').filter(i=>Math.abs(point(i)[1]-sign*h*60)<1e-5);
    assert.ok(ring.length>=Math.round(2*Math.PI*radius(h*60)/meta.hourglass.spacing.ring)&&meta.hourglass.spacing.ring<=7.5&&meta.hourglass.spacing.meridian<=8);
  }
  const ringY=[0,...[-1,1].flatMap(sign=>[.15,.35,.55,.75,.92].map(h=>sign*h*60))];
  const ringPoints=ids('glass').filter(i=>ringY.some(y=>Math.abs(point(i)[1]-y)<1e-5));
  const meridians=ids('glass').filter(i=>!ringPoints.includes(i));
  assert.equal(ringPoints.length,264);assert.equal(meridians.length,98);
  for(const i of meridians) {
    const [x,y,z]=point(i),azimuth=Math.atan2(z,x)-y/120*Math.PI/3;
    near(Math.sin(azimuth*6),0,.001);
    for(const j of ringPoints)assert.ok(Math.hypot(...point(i).map((v,k)=>v-point(j)[k]))>=2.5-1e-4);
  }
  for(const y of [-60,60])assert.equal(meridians.filter(i=>Math.abs(point(i)[1]-y)<1e-4).length,6);
  for(const y of [-66,66])assert.equal(ids('frame').filter(i=>Math.abs(point(i)[1]-y)<1e-4).length,53);
  for(const i of ids('frame')) {
    const [x,y,z]=point(i);if(Math.abs(y)>=66-1e-4)continue;
    assert.ok([90,210,330].some(deg=>Math.abs(Math.sin((Math.atan2(z,x)-deg*Math.PI/180)/2))<1e-5));
  }
  for(const part of ['sandTop','sandBottom']) {
    const sorted=ids(part).sort((a,b)=>ranks[a]-ranks[b]);
    const value=i=>{const [x,y,z]=point(i);return y+(part==='sandTop'?-.6:.6)*Math.hypot(x,z);};
    for(let k=1;k<sorted.length;k++)assert.ok(part==='sandTop'?value(sorted[k])<=value(sorted[k-1])+1e-4:value(sorted[k])>=value(sorted[k-1])-1e-4);
  }
  for(const side of ['LEFT','RIGHT','PARK'])for(const i of meta.sectorIndices[side])for(let axis=0;axis<3;axis++)assert.equal(p[i*3+axis],poses.P_2026[i*3+axis]);
  // The hourglass crossfades from the 2026 colors over 1.5 s, then occupancy is exact.
  {const a=evaluateShow(21-1e-6),b=evaluateShow(21);for(let i=0;i<meta.count;i++){near(a.brightness[i],b.brightness[i],1e-3);near(a.colors[i*3],b.colors[i*3],1e-3);}}
  for(const sec of [22.5,23,23.999]) {
    const f=evaluateShow(sec);
    for(const part of ['sandBottom','stream','spare'])for(const i of ids(part))assert.equal(f.brightness[i],0);
    for(const i of ids('sandTop'))assert.equal(f.brightness[i],1);
  }
});
check('sand: p=0,.25,.5,.75,1 conserves lit count and light within +/-3%; endpoints darken the empty bulb',()=>{
  const parts=meta.parts.P_HOURGLASS,top=meta.sectorIndices.CENTER.filter(i=>parts[i]==='sandTop'),bottom=meta.sectorIndices.CENTER.filter(i=>parts[i]==='sandBottom');
  for(const p of [0,.25,.5,.75,1]) {
    const frame=evaluateShow(24+p*4.8),a=top.filter(i=>frame.brightness[i]>0).length,b=bottom.filter(i=>frame.brightness[i]>0).length;
    const energy=[...top,...bottom].reduce((sum,i)=>sum+frame.brightness[i],0);
    assert.ok(Math.abs(a+b-top.length)<=top.length*.03);assert.ok(Math.abs(energy-top.length)<=top.length*.03);
    if(p===0)assert.equal(b,0);if(p===1)assert.equal(a,0);
    for(const i of meta.sectorIndices.CENTER.filter(i=>parts[i]==='spare'))assert.equal(frame.brightness[i],0);
    console.log('Sand p='+p+': top '+a+' + bottom '+b+' = '+(a+b)+'; light '+energy.toFixed(3));
  }
  const stream=meta.sectorIndices.CENTER.filter(i=>parts[i]==='stream');
  for(const sec of [24,25.2,26.4,27.6,28.8])for(const i of stream) {
    const b=evaluateShow(sec).brightness[i];assert.ok(sec===24||sec===28.8?b===0:b>=.45&&b<=1);
  }
});
check('burst: CENTER including spares spreads onto a 95m full 3D sphere; later assignments exclude fixed PARK',()=>{
  const z=[];
  for(const i of meta.sectorIndices.CENTER) {
    const p=poses.P_BURST.slice(i*3,i*3+3);near(Math.hypot(p[0],p[1]-95,p[2]),95,1e-5);z.push(p[2]);
  }
  assert.ok(Math.min(...z)<-80&&Math.max(...z)>80);
  for(const pair of [['P_2026','P_HOURGLASS'],['P_HOURGLASS','P_BURST']])assert.ok(meta.transitions.some(t=>t.from===pair[0]&&t.to===pair[1]));
});
check('spin: configured keys, no overshoot, flat endpoints and continuous finite-difference velocity',()=>{
  assert.deepEqual(show.spin.center,[[12,0],[17,0],[21,-56],[29,-216],[32,-360]]);
  assert.deepEqual(show.spin.final,[[42,0],[44.5,-63],[47.5,7],[50,0]]);
  for(const sec of [12,17])near(spinAngle(sec,'center'),0);
  near(spinAngle(32,'center')%360,0);for(const sec of [42,50])near(spinAngle(sec,'final'),0);
  const delta=(a,b)=>((a-b+540)%360+360)%360-180,epsilon=.0001;
  for(const group of ['center','final']) {
    const keys=show.spin[group];
    assert.equal(spinAngle(keys[0][0]-1,group),0);assert.equal(spinAngle(keys.at(-1)[0]+1,group),0);
    for(const [sec,angle] of keys) {
      near(spinAngle(sec,group),angle);
      const left=delta(spinAngle(sec,group),spinAngle(sec-epsilon,group))/epsilon,right=delta(spinAngle(sec+epsilon,group),spinAngle(sec,group))/epsilon;
      assert.ok(Math.abs(left-right)<.02,group+' velocity discontinuity at '+sec+': '+left+' / '+right);
      if(sec===keys[0][0]||sec===keys.at(-1)[0])assert.ok(Math.abs(left)<.02&&Math.abs(right)<.02);
    }
    for(let k=0;k<keys.length-1;k++)for(let j=0;j<=100;j++) {
      const a=keys[k],b=keys[k+1],v=spinAngle(a[0]+(b[0]-a[0])*j/100,group);
      assert.ok(v>=Math.min(a[1],b[1])-1e-8&&v<=Math.max(a[1],b[1])+1e-8);
    }
  }
});
check('spin: all mutual group distances preserved after interpolation; nonmembers fixed; outro has zero rotation',()=>{
  for(const sec of [15,19,23,26,28.5,30,45,50,55]) {
    const frame=evaluateShow(sec),cue=score[frame.cue.index],u=cue.moveSec===0?1:eases[cue.ease](Math.min(1,(sec-cue.startSec)/cue.moveSec));
    const a=poses[cue.fromPose],b=poses[cue.toPose],base=Array.from(a,(v,k)=>v+(b[k]-v)*u);
    const group=sec<32?'center':'final',ids=Array.from({length:meta.count},(_,i)=>i).filter(i=>group==='center'?meta.sectors[i]==='CENTER':meta.parts.P_2027[i]!=='park'),members=new Set(ids);
    for(const i of ids)for(const j of ids)if(j>i) {
      const distance=p=>Math.hypot(p[i*3]-p[j*3],p[i*3+1]-p[j*3+1],p[i*3+2]-p[j*3+2]);
      near(distance(frame.positions),distance(base),4e-5);
    }
    for(let i=0;i<meta.count;i++)if(!members.has(i)||sec>=50)for(let axis=0;axis<3;axis++)near(frame.positions[i*3+axis],base[i*3+axis],1e-5);
  }
});
check('depth cue: main and mirror shader uniforms, camera focus depth, zero strength without a camera, pure evaluator',()=>{
  const scene=new THREE.Scene(),drones=createDrones(scene,{}),frame=evaluateShow(26),before=snapshot(frame);
  const camera=new THREE.PerspectiveCamera(60,16/9,.1,6000);camera.position.set(0,95,260);camera.lookAt(0,95,0);camera.updateMatrixWorld();
  for(const view of [camera,null,camera]) {
    drones.update(frame,4000,view);
    for(const layer of scene.children) {
      const u=layer.material.uniforms;
      for(const name of ['uFocusDepth','uDepthRange','uDepthCueStrength','uNearGain','uFarGain','uNearSize','uFarSize'])assert.ok(layer.material.vertexShader.includes('uniform float '+name));
      near(u.uFocusDepth.value,view?260:0);assert.equal(u.uDepthCueStrength.value,view?1:0);
      assert.equal(u.uDepthRange.value,60);assert.equal(u.uNearGain.value,1.15);assert.equal(u.uFarGain.value,.5);assert.equal(u.uNearSize.value,1.2);assert.equal(u.uFarSize.value,.85);
      assert.ok(layer.material.vertexShader.includes('mix(uNearGain, uFarGain, t)'));assert.ok(layer.material.vertexShader.includes('mix(uNearSize, uFarSize, t)'));
    }
    assert.deepEqual(snapshot(frame),before);
  }
  camera.position.z=320;camera.updateMatrixWorld();drones.update(frame,4000,camera);near(scene.children[0].material.uniforms.uFocusDepth.value,320);
  // The mirror layer focuses on the reflected center, at the beach and formation default pitches.
  const cam2=createCamera();
  for(const name of ['beachFront','formationOblique']) {
    cam2.apply(cameraPose(name,evaluateShow(26),undefined,16/9),16/9);cam2.camera.updateMatrixWorld(true);
    drones.update(frame,4000,cam2.camera);
    const depth=y=>-new THREE.Vector3(0,y,0).applyMatrix4(cam2.camera.matrixWorldInverse).z;
    const main=scene.children.find(l=>l.material.uniforms.uMirror.value===0),mirror=scene.children.find(l=>l.material.uniforms.uMirror.value===1);
    near(main.material.uniforms.uFocusDepth.value,depth(95),1e-4);near(mirror.material.uniforms.uFocusDepth.value,depth(-95),1e-4);
    assert.ok(Math.abs(depth(95)-depth(-95))>1,name+' mirror focus must differ');
  }
  const source=readFileSync(new URL('../src/show/evaluate.js',import.meta.url),'utf8');assert.ok(!/camera\.|matrixWorldInverse|viewDepth|uFocusDepth/.test(source.replace(/\/\/.*$/gm,'')));
  const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');assert.ok(main.includes('drones.update(f,panel.state.temperature,cam.camera,renderFrame)'));
});
check('removed: no first-person view, identity overlay, instruction sheet, reveal or decode cue remains in the app',()=>{
  for(const path of ['../src/ui/overlay.js','../src/ui/hud.js'])assert.equal(existsSync(new URL(path,import.meta.url)),false,path);
  const root=new URL('../src/',import.meta.url);
  const files=readdirSync(root,{recursive:true}).map(String).filter(f=>/\.(js|css|html)$/.test(f)).map(f=>new URL(f.replaceAll('\\','/'),root));
  files.push(new URL('../index.html',import.meta.url));assert.ok(files.length>15);
  const removed=/firstPerson|droneViewVisible|revealPose|'reveal'|sheetStep|sheet-height|hud-sheet|hud\.js|overlay\.js|identityVisible|decodeVisible|decodeWaypoints|decodeLegend|'decode'|heroIndex|hideHero|#0417|내 드론|가상 연출/;
  for(const url of files) {
    const code=readFileSync(url,'utf8').replace(/\/\*[\s\S]*?\*\//g,'').replace(/(^|\s)\/\/.*$/gm,'');
    const hit=code.match(removed);assert.equal(hit,null,url.pathname+': '+hit?.[0]);
  }
  assert.ok(!('sheetStep' in allocFrame())&&!('sheetStep' in evaluateShow(55)));
  assert.ok(score.every(c=>['beachFront','formationOblique'].includes(c.cameraPreset)));
  assert.equal('views' in copy,false);
  assert.equal(createRig().view,null);assert.equal(evaluateShow(0,allocFrame()).cameraPreset,'beachFront');
});

// A small synthetic program: its own length, light, spin group and motion hook; ground/air grids shared by reference.
function probeProgram(spy=null) {
  const n=show.counts.drones;
  const light=(ctx,out)=>{out.r=out.g=out.b=1;out.brightness=(ctx.x+500)/1000;};
  // Moves every drone 3 m along x and 5 m up, scaled by sin(sec).
  const motion=(info,positions)=>{
    spy?.({...info,first:[positions[0],positions[1],positions[2]],positions});
    const k=Math.sin(info.sec);
    for(let i=0;i<n;i++){positions[i*3]+=3*k;positions[i*3+1]+=5*k;}
  };
  return createProgram({
    id:'probe',label:'시험',durationSec:10,poses:{P_GROUND:poses.P_GROUND,P_AIR:poses.P_AIR},
    meta:{count:n,sectors:Array(n).fill('CENTER'),parts:{},layers:{}},
    cues:[
      makeCue('rise',0,4,'P_GROUND','P_AIR',4,'easeInOut',light,'beachFront'),
      makeCue('turn',4,10,'P_AIR','P_AIR',0,'easeInOut',composeLight({base:light}),'formationOblique'),
    ],
    spin:[{name:'all',curve:prepareSpin([[4,0],[6,90],[10,90]]),members:new Uint8Array(n).fill(1)}],
    laserCues:['turn'],temperature:{whites:[[255,255,255]],luminance:.5},camera:{center:[0,95,0]},motion,
  });
}
check('motion hook: called after interpolation and before spin with the documented info; lights see moved positions',()=>{
  assert.equal(countdown.motion,null);
  const calls=[],probe=probeProgram(info=>calls.push(info)),out=allocFrame();
  evaluateProgram(probe,2,out);
  const info=calls.at(-1);
  assert.deepEqual([info.sec,info.cueIndex,info.cueStart,info.cueEnd,info.moveEnd,info.fromPose,info.toPose],[2,0,0,4,4,'P_GROUND','P_AIR']);
  assert.equal(info.cue,probe.cues[0]);assert.equal(info.positions,out.positions);
  evaluateProgram(probe,8,out);
  const air=poses.P_AIR,k=Math.sin(8),last=calls.at(-1);
  assert.deepEqual(last.first,[air[0],air[1],air[2]]);assert.equal(last.cueIndex,1);assert.equal(last.moveEnd,4);
  for(const i of [0,416,999]) {
    const x=air[i*3]+3*k,y=air[i*3+1]+5*k,z=air[i*3+2];
    // 90 degree spin after the motion: (x, z) -> (z, -x).
    near(out.positions[i*3],z,1e-3);near(out.positions[i*3+1],y,1e-3);near(out.positions[i*3+2],-x,1e-3);
    near(out.yaw[i],Math.PI/2,1e-6);near(out.brightness[i],(x+500)/1000,1e-4);
  }
  assert.equal(out.laser,true);assert.equal(out.toPose,'P_AIR');
  // The drone layer runs on a program without edge-sized beads or the countdown white family.
  const scene=new THREE.Scene(),drones=createDrones(scene,{});drones.update(out);
  assert.equal(scene.children[0].material.uniforms.uEdgeSized.value,0);
});
check('evaluateShow is pure per program: the same second gives the same result whatever ran before, on any program',()=>{
  const all=[...programs,probeProgram()],keys=[...arrays,'yaw'];
  const times=p=>[0,1.7,p.durationSec/3,p.durationSec/2,p.durationSec-.3,p.durationSec];
  const reference=new Map(all.map(p=>[p,times(p).map(t=>keys.map(k=>Array.from(evaluateProgram(p,t)[k])))]));
  const out=allocFrame();
  for(let round=0;round<2;round++) for(const p of all) times(p).forEach((t,n)=>{
    for(const other of all) if(other!==p) evaluateProgram(other,other.durationSec*.37+round,out);
    evaluateProgram(p,t,out);
    assert.deepEqual(keys.map(k=>Array.from(out[k])),reference.get(p)[n],p.id+' at '+t);
    assert.equal(out.program,p);assert.equal(out.sec,t);
  });
});
check('rig cache is program -> aspect: filling other programs keeps the first program\'s fits',()=>{
  const other=programs.find(p=>p.id!==DEFAULT_PROGRAM_ID),probe=probeProgram();
  const a=programFits(countdown,16/9),b=programFits(countdown,390/844),c=programFits(other,16/9);
  for(let k=0;k<12;k++) programFits(probe,1+k/10);
  programFits(other,1.234);
  assert.equal(programFits(countdown,16/9),a);assert.equal(programFits(countdown,390/844),b);assert.equal(programFits(other,16/9),c);
  assert.notEqual(c,a);assert.equal(a.length,countdown.cues.length);assert.equal(c.length,other.cues.length);
  assert.equal(programFits(probe,16/9).length,probe.cues.length);
});
check('selectProgram: pause, release input, swap, clear camera manual and blend, seek 0, change hooks, play',()=>{
  let stamp=0,next=0;const callbacks=new Map(),log=[];
  const visibility={hidden:false,addEventListener(){},removeEventListener(){}};
  const clock=createClock({now:()=>stamp,requestFrame:cb=>{callbacks.set(++next,cb);return next;},cancelFrame:id=>callbacks.delete(id),visibility});
  const rig=createRig({now:()=>stamp}),input={release:()=>log.push('release')};
  for(const [target,keys] of [[clock,['pause','setProgram','seek','play']],[rig,['reset']]]) for(const key of keys) {
    const f=target[key];target[key]=(...v)=>{log.push(key);return f(...v);};
  }
  const other=programs.find(p=>p.id!==DEFAULT_PROGRAM_ID),selection=createProgramSelection({programs,clock,rig,input});
  assert.equal(selection.programId,DEFAULT_PROGRAM_ID);assert.equal(selection.programs,programs);
  clock.seek(30);clock.play();
  rig.update(evaluateProgram(clock.program,clock.sec),16/9);rig.select('formationOblique');rig.rotate(5,0);
  assert.equal(rig.automatic,false);assert.equal(rig.blending,true);
  let seen=null;
  selection.onProgramChange(p=>{log.push('change');seen={id:p.id,sec:clock.sec,playing:clock.playing,automatic:rig.automatic,blending:rig.blending,view:rig.view};});
  log.length=0;
  assert.equal(selection.selectProgram(other.id),true);
  assert.deepEqual(log,['pause','release','setProgram','reset','seek','change','play']);
  assert.deepEqual(seen,{id:other.id,sec:0,playing:false,automatic:true,blending:false,view:null});
  assert.equal(clock.program,other);assert.equal(selection.program,other);assert.equal(clock.sec,0);assert.equal(clock.playing,true);
  const frame=evaluateProgram(other,0),pose=rig.update(frame,16/9,allocCameraPose());
  assert.equal(rig.blending,false);assert.equal(rig.automatic,true);
  assert.equal(rig.view,frame.cameraPreset==='beachFront'?'beachFront':'formationOblique');
  assert.deepEqual(pose.position,cameraPose(frame.cameraPreset,frame,undefined,16/9).position);
  log.length=0;
  assert.equal(selection.selectProgram(other.id),false);assert.equal(selection.selectProgram('nope'),false);assert.deepEqual(log,[]);
  stamp+=100;for(const cb of [...callbacks.values()]){callbacks.clear();cb(stamp);}
  near(clock.sec,.1);
  assert.equal(selection.selectProgram(DEFAULT_PROGRAM_ID),true);assert.equal(clock.program,countdown);assert.equal(clock.sec,0);
  clock.dispose();
});
check('panel: [data-program] buttons take program labels, switch programs and mark the current one',()=>{
  const buttons=programs.map(p=>{const b=new Surface();b.dataset.program=p.id;return b;});
  const nodes=new Map(),root={querySelectorAll:s=>s==='[data-program]'?buttons:[],querySelector:s=>{
    if(!nodes.has(s))nodes.set(s,new Surface());return nodes.get(s);
  }};
  let current=programs[0],changes=0;const picked=[];
  const selection={programs,get programId(){return current.id;},selectProgram(id){picked.push(id);current=programById(id);return true;}};
  const clock={playing:false,toggle(){},prev(){},next(){},onChange(){}};
  const panel=createPanel({root,clock,rig:createRig({reducedMotion:true}),input:{release(){}},landing:{scrollIntoView(){}},selection,onChange:()=>changes++});
  buttons.forEach((b,i)=>assert.equal(b.textContent,programs[i].label));
  const pressed=()=>buttons.map(b=>b.attributes['aria-pressed']);
  panel.update();assert.deepEqual(pressed(),programs.map((_,i)=>String(i===0)));
  buttons[1].emit('click');assert.deepEqual(picked,[programs[1].id]);assert.ok(changes>0);
  panel.update();assert.deepEqual(pressed(),programs.map((_,i)=>String(i===1)));
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  for(const p of programs) assert.ok(html.includes(`data-program="${p.id}"`),p.id);
  assert.ok(!/<[^>]*data-program[^>]*style=/.test(html));
});
check('URL: ?show picks the program on load, then ?t applies to that program; unknown or missing id gives the default',()=>{
  const other=programs.find(p=>p.id!==DEFAULT_PROGRAM_ID);
  for(const search of ['','?show=nope','?show=','?t=5']) assert.equal(programFromSearch(search).id,DEFAULT_PROGRAM_ID,search);
  assert.equal(programFromSearch(`?t=30&show=${other.id}`),other);
  const visibility={hidden:false,addEventListener(){},removeEventListener(){}},deps={now:()=>0,requestFrame:()=>1,cancelFrame(){},visibility};
  for(const [search,id,sec] of [[`?show=${other.id}&t=30`,other.id,30],['?show=nope&t=999',DEFAULT_PROGRAM_ID,999],['?t=12',DEFAULT_PROGRAM_ID,12]]) {
    const clock=createProgramClock({program:programFromSearch(search),...deps});
    assert.equal(applyDebugTime(clock,search),true);assert.equal(clock.program.id,id);
    assert.equal(clock.sec,Math.min(sec,clock.program.durationSec));assert.equal(clock.playing,false);
  }
  // ?t is clamped to the selected program's own length.
  const probe=probeProgram(),clock=createProgramClock({program:probe,...deps});
  applyDebugTime(clock,'?t=30');assert.equal(clock.sec,probe.durationSec);
  assert.throws(()=>createProgramClock(deps));
  const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8'),at=main.indexOf('programFromSearch(window.location.search)');
  assert.ok(at>0&&at<main.indexOf('applyDebugTime(clock,window.location.search)'));
  assert.ok(main.includes('evaluateShow(clock.program,previewSec??clock.sec,buffers)'));
});
check('first-screen preview: every program has a formed preview second inside its length with most drones lit; main uses it only before the first play or seek',()=>{
  for(const program of programs) {
    const sec=show.preview.sec[program.id];assert.ok(sec>0&&sec<program.durationSec,program.id);
    const f=evaluateProgram(program,sec);let lit=0;for(const b of f.brightness)if(b>.3)lit++;
    assert.ok(lit>300,program.id+' lit '+lit);
    if(program.id==='countdown') {
      assert.equal(f.cue.id,'outro');near(spinAngle(sec,'final'),0);near(spinAngle(sec+.01,'final'),0);
      for(let i=0;i<meta.count;i++)if(meta.parts.P_2027[i]==='front')near(f.brightness[i],1);
    }
    if(program.id==='deepsea') {
      assert.equal(f.cue.id,'end');assert.ok(sec>=54);
      assert.deepEqual(Array.from(f.brightness),Array.from(evaluateProgram(program,54).brightness));
    }
  }
  assert.ok(show.preview.dim>=.9&&show.preview.dim<=1);
  const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  assert.ok(main.includes('if(!started&&(clock.playing||clock.sec>0)) {started=true;'));
});
// Run the actual main.js start transition and hero handlers with the shared clock, without WebGL.
function dockFixture() {
  const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const dock={hidden:/<div class="dock" id="dock" hidden>/.test(html),getBoundingClientRect(){return {height:this.hidden?0:88};}};
  const heights=[],stage={style:{setProperty:(name,value)=>heights.push([name,value])}};
  const visibility={hidden:false,addEventListener(){},removeEventListener(){}};
  const clock=createClock({now:()=>0,requestFrame:()=>1,cancelFrame(){},visibility});
  const resets=[0,0],gust={reset:()=>resets[0]++},ring={reset:()=>resets[1]++};
  const heightSource=main.match(/  function updateDockHeight\(\) \{[\s\S]*?\n  \}/)?.[0];
  const startSource=main.match(/  let started=false;\n  function updateStarted\(\) \{[\s\S]*?\n  clock.onChange\(updateStarted\);/)?.[0];
  assert.ok(heightSource&&startSource);
  assert.match(main,/function render\(\) \{\s*pending=null;\s*if\(contextLost\) return;\s*updateStarted\(\);/);
  const updateStarted=new Function('clock','dock','stage','gust','ring',heightSource+'\n'+startSource+'\nreturn updateStarted;')(clock,dock,stage,gust,ring);
  return {main,dock,clock,heights,resets,updateStarted};
}
check('dock: hidden before the first start, excluded from focus/accessibility, with zero reserved height and unchanged no-WebGL hiding',()=>{
  const f=dockFixture();f.updateStarted();
  assert.equal(f.dock.hidden,true);assert.deepEqual(f.resets,[0,0]);
  const css=readFileSync(new URL('../src/styles/experience.css',import.meta.url),'utf8');
  assert.match(css,/\[hidden\] \{ display: none !important; \}/);
  assert.match(css,/\.stage:has\(\.dock\[hidden\]\) \{ --dock-height: 0px; \}/);
  assert.match(css,/\.no-gl #gl, \.no-gl \.look-hint, \.no-gl \.hero-line, \.no-gl \.dock \{ display: none; \}/);
  f.clock.dispose();
});
check('dock: first play, scene advance or debug seek reveals synchronously and measures the visible height',()=>{
  for(const begin of [f=>f.clock.toggle(),f=>f.clock.next(),f=>{applyDebugTime(f.clock,'?t=5');f.updateStarted();}]) {
    const f=dockFixture();begin(f);
    assert.equal(f.dock.hidden,false);assert.deepEqual(f.heights,[['--dock-height','88px']]);
    assert.deepEqual(f.resets,[1,1]);f.clock.dispose();
  }
});
check('dock: remains visible after pausing, returning to 0 with previous scene and switching shows; preview resets only once',()=>{
  const f=dockFixture();f.clock.play();f.clock.pause();f.clock.next();f.clock.prev();
  assert.equal(f.clock.sec,0);assert.equal(f.dock.hidden,false);
  const selection=createProgramSelection({programs,clock:f.clock,rig:{reset(){}}});
  selection.selectProgram(programs.find(p=>p.id!==f.clock.program.id).id);f.clock.pause();f.updateStarted();
  assert.equal(f.clock.sec,0);assert.equal(f.dock.hidden,false);
  assert.deepEqual(f.resets,[1,1]);assert.equal(f.heights.length,1);f.clock.dispose();
});
check('dock: either hero show button reveals the dock before handing focus to play',()=>{
  for(const program of programs) {
    const f=dockFixture(),button=new Surface();button.dataset.heroProgram=program.id;
    const selection=createProgramSelection({programs,clock:f.clock,rig:{reset(){}}});
    let focused=0,updates=0;
    const play={focus:options=>{
      assert.equal(f.dock.hidden,false);assert.equal(f.clock.playing,true);
      assert.deepEqual(f.heights,[['--dock-height','88px']]);assert.deepEqual(options,{preventScroll:true});focused++;
    }};
    const handler=f.main.match(/  for\(const b of heroShows\) b.addEventListener\('click',[^\r\n]+/)?.[0];assert.ok(handler);
    new Function('heroShows','selection','clock','panel','invalidate','$',handler)([button],selection,f.clock,{update:()=>updates++},()=>{},selector=>{assert.equal(selector,'#play-btn');return play;});
    button.emit('click');assert.equal(f.clock.program.id,program.id);assert.equal(focused,1);assert.equal(updates,1);
    f.clock.dispose();
  }
});
check('modules take the program: only the program builders import show data or the countdown score',()=>{
  const allowed=['show/countdown.js','show/programs.js','data/show.js'];
  const root=new URL('../src/',import.meta.url);
  for(const file of readdirSync(root,{recursive:true}).map(f=>String(f).replaceAll('\\','/')).filter(f=>f.endsWith('.js'))) {
    if(allowed.includes(file)) continue;
    const source=readFileSync(new URL(file,root),'utf8');
    assert.ok(!/from '[^']*(data\/show|countdown)\.js'/.test(source),file);
  }
  const drones=readFileSync(new URL('../src/scene/drones.js',import.meta.url),'utf8');
  assert.ok(!/\bscore\b|spinAngle|meta\./.test(drones.replace(/\/\/.*$/gm,'')));
});

for(const t of meta.transitions) console.log(t.from+' -> '+t.to+': '+t.minDistance.toFixed(6)+' m');
console.log('Checks: '+passed+' passed, '+failed+' failed');
process.exitCode=failed?1:0;

