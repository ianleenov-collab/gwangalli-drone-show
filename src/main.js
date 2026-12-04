// Wiring: the clock owns show time; camera/input and rendering remain independent.
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './styles/tokens.css';
import './styles/experience.css';
import './landing/landing.css';
import * as THREE from 'three';
import { mountLanding } from './landing/landing.js';
import copyLanding from './config/copy.landing.js';
import { copy } from './config/copy.js';
import { show } from './config/show.js';
import { evaluateShow, allocFrame } from './show/evaluate.js';
import { createClock, applyDebugTime } from './time/clock.js';
import { createProgramSelection } from './time/selection.js';
import { programs, programFromSearch } from './show/programs.js';
import { createStageInput } from './input/stage.js';
import { createGust } from './interaction/gust.js';
import { createGustControl } from './interaction/tap-target.js';
import { createWorld } from './scene/world.js';
import { createDrones, createPointUniforms, updatePointUniforms } from './scene/drones.js';
import { createGustRing } from './scene/gust-ring.js';
import { createOffscreenPause } from './time/offscreen-pause.js';
import { createLasers } from './scene/lasers.js';
import { createCamera } from './scene/camera.js';
import { createRig, allocCameraPose } from './camera/rig.js';
import { createTitle } from './ui/title.js';
import { createPanel } from './ui/panel.js';
import { createNextShowCard } from './ui/next-show.js';
import { schedule } from './config/schedule.js';

const $=s=>document.querySelector(s);
const section=$('#experience'),stage=$('#stage'),canvas=$('#gl'),hero=$('#hero'),dock=$('#dock');
for(const node of document.querySelectorAll('[data-copy]')) {
  const v=node.dataset.copy.split('.').reduce((o,k)=>o?.[k],copy);
  if(typeof v==='string') node.textContent=v;
}
// The landing section always mounts, including when WebGL is unavailable.
mountLanding($('#landing'),copyLanding);
function failGl() {
  section.classList.add('no-gl');hero.hidden=false;
  $('#gl-fail').textContent=copy.noGl;$('#gl-fail').hidden=false;
}
let renderer=null;
try {
  renderer=new THREE.WebGLRenderer({canvas,antialias:false,powerPreference:'high-performance'});
  if(!renderer.getContext()) throw new Error('no context');
} catch(err) {console.warn('WebGL unavailable:',err);failGl();}
if(renderer&&!section.classList.contains('no-gl')) start();

function start() {
  const coarse=window.matchMedia('(pointer: coarse)').matches;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,coarse?show.points.pixelRatioCap.touch:show.points.pixelRatioCap.desktop));
  renderer.setClearColor(show.palette.skyTop,1);
  const scene=new THREE.Scene(),shared=createPointUniforms(renderer);
  const world=createWorld(scene,shared),drones=createDrones(scene,shared,{reducedMotion:window.matchMedia('(prefers-reduced-motion: reduce)').matches}),cam=createCamera();
  const lasers=createLasers(scene);
  // ?show picks the program first, so ?t is read against its length.
  const clock=createClock({program:programFromSearch(window.location.search)}),buffers=allocFrame(),pose=allocCameraPose();
  applyDebugTime(clock,window.location.search);
  const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
  const rig=createRig({reducedMotion:motion.matches});
  let pending=null,width=0,height=0,contextLost=false;
  function invalidate() {
    if(pending===null&&!contextLost) pending=requestAnimationFrame(render);
  }
  // Gust: offsets live in world space on top of the evaluated frame, which is never modified.
  const gust=createGust({count:show.counts.drones,reducedMotion:motion.matches}),ring=createGustRing(scene,{reducedMotion:motion.matches});
  const renderFrame={positions:new Float32Array(3*show.counts.drones),brightness:new Float32Array(show.counts.drones),scales:new Float32Array(show.counts.drones),colors:new Float32Array(3*show.counts.drones)};
  const gustControl=createGustControl({gust,canvas,camera:cam.camera,getFrame:()=>buffers,onChange:invalidate,onGust:t=>ring.spawn(t)});
  // Keyboard wind: Enter or Space on the focused canvas taps the formation center as seen on screen.
  const centerTap=new THREE.Vector3();
  canvas.addEventListener('keydown',e=>{
    if(e.key!=='Enter'&&e.key!==' ') return;
    const c=buffers.program?.camera.center;if(!c) return;
    e.preventDefault();centerTap.set(c[0],c[1],c[2]).project(cam.camera);
    const r=canvas.getBoundingClientRect();
    gustControl.tapAt(r.left+(centerTap.x+1)/2*r.width,r.top+(1-centerTap.y)/2*r.height);
  });
  if(import.meta.env.DEV) window.__dbg={gust,gustControl,clock,cam,getFrame:()=>buffers,canvas,scene,ring,renderer,render};
  motion.addEventListener('change',e=>{rig.setReducedMotion(e.matches);gust.setReducedMotion(e.matches);drones.setReducedMotion(e.matches);ring.setReducedMotion(e.matches);invalidate();});
  clock.onJump(()=>{gust.reset();ring.reset();invalidate();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){gust.reset();ring.reset();}});
  $('#look-btn').hidden=!coarse; // a mouse already rotates by dragging; the button is touch-only
  const input=createStageInput({canvas,stage,section,button:$('#look-btn'),hint:$('#look-hint'),rig,onChange:invalidate,onTap:e=>gustControl.tapAt(e.clientX,e.clientY)});
  const title=createTitle(hero,$('#hero-line'),copy.hero.title);title.setProgram(programs.find(p=>p.id===clock.program.id)?.label);
  const nextShow=createNextShowCard($('#next-show'),{schedule,officialUrl:copyLanding.visit.linkHref});
  nextShow.track(()=>[clock.program,clock.sec]); // timer-driven refresh: the card stays current when the render loop is stopped
  $('#next-show').addEventListener('click',e=>{if(e.target.closest('a'))input.release();});
  const selection=createProgramSelection({programs,clock,rig,input});
  const panel=createPanel({root:stage,clock,rig,input,landing:$('#landing'),selection,reducedMotion:motion.matches,onChange:invalidate});
  // First-screen show buttons: pick a show and start it (the already shown one just starts playing).
  const heroShows=[...document.querySelectorAll('[data-hero-program]')];
  const syncHeroShows=()=>{for(const b of heroShows) b.setAttribute('aria-pressed',String(b.dataset.heroProgram===selection.programId));};
  // The first-screen panel hides on play, so focus moves to the play button instead of vanishing with it.
  for(const b of heroShows) b.addEventListener('click',()=>{if(!selection.selectProgram(b.dataset.heroProgram)&&!clock.playing) clock.toggle();panel.update();invalidate();$('#play-btn').focus({preventScroll:true});});
  // Scrolling the stage fully out of view pauses the show; coming back resumes only a pause made here.
  const offscreen=createOffscreenPause({clock,canResume:()=>!contextLost&&!document.hidden});
  if(typeof IntersectionObserver!=='undefined') new IntersectionObserver(entries=>offscreen.onEntries(entries),{threshold:0}).observe(section);
  syncHeroShows();
  selection.onProgramChange(()=>{title.setProgram(selection.program.label);gust.reset();ring.reset();syncHeroShows();panel.update();invalidate();});
  $('.hero-link').addEventListener('click',()=>input.release());
  // Reserve actual dock height so the title never intersects the dock.
  function updateDockHeight() {
    stage.style.setProperty('--dock-height',dock.getBoundingClientRect().height+'px');
  }
  const layout=new ResizeObserver(updateDockHeight);
  layout.observe(dock);
  function resize() {
    const w=stage.clientWidth,h=stage.clientHeight||window.innerHeight;
    if(w===width&&h===height) return;
    width=w;height=h;
    renderer.setSize(width,height,false);updatePointUniforms(shared,renderer);invalidate();
  }
  window.addEventListener('resize',resize);
  const observer=new ResizeObserver(resize);observer.observe(stage);
  canvas.addEventListener('webglcontextlost',e=>{
    e.preventDefault();input.release();contextLost=true;offscreen.cancel();clock.pause();
    if(pending!==null) cancelAnimationFrame(pending);pending=null;failGl();
  });
  // Until the first play or seek, the stage shows a formed preview scene instead of the drones resting on the sand.
  let started=false;
  function updateStarted() {
    if(!started&&(clock.playing||clock.sec>0)) {started=true;gust.reset();ring.reset();dock.hidden=false;updateDockHeight();} // wind from the preview must not carry into playback
  }
  clock.onChange(updateStarted); // reveal synchronously, before the hero buttons hand focus to play
  function render() {
    pending=null;
    if(contextLost) return;
    updateStarted();
    const previewSec=started?null:(show.preview.sec[clock.program.id]??null);
    const f=evaluateShow(clock.program,previewSec??clock.sec,buffers);
    if(previewSec!==null) for(let i=0;i<f.brightness.length;i++) f.brightness[i]*=show.preview.dim;
    rig.update(f,width/Math.max(1,height),pose);
    cam.apply(pose,width/Math.max(1,height));
    // Preview only: shift the drawn view up (projection offset), so the formed scene clears the title panel.
    const lift=previewSec===null?0:(height>width?show.preview.lift.portrait:show.preview.lift.landscape),view=cam.camera.view;
    if(lift>0) {
      const y=Math.round(height*lift);
      if(!view?.enabled||view.offsetY!==y||view.fullWidth!==width||view.fullHeight!==height) cam.camera.setViewOffset(width,height,0,y,width,height);
    } else if(view?.enabled) cam.camera.clearViewOffset();
    gust.advance(performance.now());gust.compose(f.positions,f.brightness,renderFrame.positions,renderFrame.brightness,f.scales,renderFrame.scales,f.colors,renderFrame.colors);
    drones.update(f,panel.state.temperature,cam.camera,renderFrame);world.update(cam.camera);
    lasers.update(f,panel.state.laser);
    const ringOn=ring.update(performance.now());
    renderer.render(scene,cam.camera);
    title.update({sec:clock.sec},clock.playing);nextShow.update(clock.program,clock.sec);panel.update();
    if(clock.playing||rig.blending||gust.active()||ringOn) invalidate();
  }
  resize();
}

