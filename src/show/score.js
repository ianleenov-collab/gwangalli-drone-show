// Program building blocks. A program is an immutable object; nothing here holds show state.
import { show } from '../config/show.js';
import { eases } from './math.js';

const cameraPresets = ['beachFront','formationOblique'];
// Stagger: each drone's move starts delay*spread later and lasts (1-spread) of moveSec.
// key is a per-drone delay in 0..1 (array or function of the drone index), resolved once here.
function resolveStagger({key,spread}) {
  const delays=Float32Array.from({length:show.counts.drones},(_,i)=>typeof key==='function'?key(i):key[i]);
  return Object.freeze({delays,spread});
}
// fadeSec: light crossfade from the previous cue; zero-move cues switch immediately.
export function cue(id,startSec,endSec,fromPose,toPose,moveSec,ease,light,cameraPreset,{stagger=null,fadeSec=Math.min(moveSec,1.5)}={}) {
  return {id,startSec,endSec,fromPose,toPose,moveSec,ease,light,cameraPreset,fadeSec,stagger:stagger&&resolveStagger(stagger)};
}
function validStagger(s) {
  return s===null||(s.spread>=0&&s.spread<1&&s.delays.length===show.counts.drones&&s.delays.every(d=>d>=0&&d<=1));
}
export function validateProgram(program,cues=program.cues) {
  const {durationSec,poses}=program;
  if(!cues.length||cues[0].startSec!==0||cues.at(-1).endSec!==durationSec) throw new Error(`Score must cover 0..${durationSec}: ${program.id}`);
  for(const pose of Object.values(poses)) if(pose.length!==show.counts.drones*3) throw new Error('Pose size mismatch: '+program.id);
  const ids=new Set();
  for(let i=0;i<cues.length;i++) {
    const c=cues[i];
    if(ids.has(c.id)||!Number.isFinite(c.startSec)||!Number.isFinite(c.endSec)||
      c.endSec<=c.startSec||c.moveSec<0||c.moveSec>c.endSec-c.startSec||!(c.fadeSec>=0)||
      (i>0&&c.startSec!==cues[i-1].endSec)||!poses[c.fromPose]||!poses[c.toPose]||
      !eases[c.ease]||typeof c.light!=='function'||!cameraPresets.includes(c.cameraPreset)||
      !validStagger(c.stagger??null)) throw new Error('Invalid cue: '+c.id);
    if(i>0&&c.fromPose!==cues[i-1].toPose) throw new Error('Discontinuous pose chain: '+c.id);
    ids.add(c.id);
  }
  for(const id of program.laserCues) if(!ids.has(id)) throw new Error('Unknown laser cue: '+id);
  for(const group of program.spin) if(group.members.length!==show.counts.drones) throw new Error('Spin members size: '+group.name);
  if(program.motion!==null&&typeof program.motion!=='function') throw new Error('Motion hook must be a function: '+program.id);
  return true;
}
/**
 * Builds a frozen program. Fields:
 * id, label: strings; durationSec: number; cues: frozen cue list (index and laser added);
 * poses: { [pose]: Float32Array(3n) }; meta: { sectors, parts, layers, ... } per drone and per pose;
 * poseParts: { [pose]: { [part]: { color, brightness, size } } };
 * spin: [{ name, curve, members: Uint8Array(n) }] in priority order; laserCues: cue ids;
 * temperature: { whites: [[r,g,b] 0..255], luminance }; camera: { center: [x,y,z] };
 * beadSpacing: { [pose]: per-drone [ax,ay,az,bx,by,bz] } for edge-sized beads;
 * motion: optional (info, positions) => void, see programs.js.
 */
export function createProgram(spec) {
  const laserCues=Object.freeze([...(spec.laserCues??[])]),laser=new Set(laserCues);
  const cues=Object.freeze(spec.cues.map((c,index)=>Object.freeze({...c,index,laser:laser.has(c.id)})));
  const program=Object.freeze({
    id:spec.id,label:spec.label,durationSec:spec.durationSec,cues,poses:spec.poses,meta:spec.meta,
    poseParts:spec.poseParts??{},spin:Object.freeze([...(spec.spin??[])]),laserCues,
    temperature:spec.temperature,camera:spec.camera,beadSpacing:spec.beadSpacing??{},motion:spec.motion??null,
  });
  validateProgram(program);
  return program;
}
export function cueIndexAt(program,sec) {
  const cues=program.cues;
  for(let i=0;i<cues.length-1;i++) if(sec<cues[i].endSec) return i;
  return cues.length-1;
}
