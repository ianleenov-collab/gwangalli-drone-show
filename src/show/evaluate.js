// Pure show state of one program. No camera, DOM, or wall clock. Reuses every buffer and sample in out.
import { show } from '../config/show.js';
import { cueIndexAt } from './score.js';
import { clamp01, eases } from './math.js';
import { spinAngle } from './spin.js';

const sample = () => ({index:0,sec:0,localSec:0,cue:null,cueIndex:0,sector:'',layer:'',part:null,x:0,y:0,z:0});
export function allocFrame() {
  const n=show.counts.drones;
  return {
    positions:new Float32Array(3*n),colors:new Float32Array(3*n),
    brightness:new Float32Array(n),scales:new Float32Array(n),
    // Yaw (radians) applied by the drone's spin group this frame; 0 when it does not turn.
    yaw:new Float32Array(n),
    program:null,toPose:'',cue:{index:0,id:'',localSec:0},sec:0,cameraPreset:'',laser:false,
    sample:sample(),lightSample:{r:0,g:0,b:0,brightness:0},
    previousSample:sample(),previousLight:{r:0,g:0,b:0,brightness:0},
    spinTurns:new Float64Array(0),
    motionInfo:{sec:0,cue:null,cueIndex:0,cueStart:0,cueEnd:0,moveEnd:0,fromPose:'',toPose:''},
    // Crossfade scratch: the previous cue's pose with its motion at the current second (frame positions stay intact).
    previousPositions:new Float32Array(3*n),
    previousMotionInfo:{sec:0,cue:null,cueIndex:0,cueStart:0,cueEnd:0,moveEnd:0,fromPose:'',toPose:''},
  };
}
export function evaluateShow(program,sec,out=allocFrame()) {
  const {cues,poses,meta,poseParts,spin}=program;
  sec=Number.isFinite(sec)?Math.max(0,Math.min(program.durationSec,sec)):0;
  const ci=cueIndexAt(program,sec),cue=cues[ci],localSec=sec-cue.startSec;
  const from=poses[cue.fromPose],to=poses[cue.toPose];
  const ease=eases[cue.ease],progress=cue.moveSec===0?1:clamp01(localSec/cue.moveSec);
  const stagger=cue.moveSec===0?null:cue.stagger,u=ease(progress);
  const layers=meta.layers?.[cue.toPose],parts=meta.parts?.[cue.toPose],sizes=poseParts[cue.toPose];
  const ctx=out.sample,light=out.lightSample;
  // Spin groups in priority order: [angle, cos, sin] each; the first turning group a drone belongs to wins.
  if(out.spinTurns.length<spin.length*3) out.spinTurns=new Float64Array(spin.length*3);
  const turns=out.spinTurns;
  for(let g=0;g<spin.length;g++) {
    const a=(spinAngle(spin[g].curve,sec)%360)*Math.PI/180;
    turns[g*3]=a; turns[g*3+1]=Math.cos(a); turns[g*3+2]=Math.sin(a);
  }
  const mix=cue.fadeSec===0?1:clamp01(localSec/cue.fadeSec);
  const previous=ci>0&&mix<1?cues[ci-1]:null;
  const prev=out.previousSample,prevLight=out.previousLight;
  let previousPose=null,previousLayers=null,previousParts=null;
  if(previous) {
    prev.sec=previous.endSec;prev.localSec=previous.endSec-previous.startSec;
    prev.cue=previous;prev.cueIndex=ci-1;
    previousPose=poses[previous.toPose];previousLayers=meta.layers?.[previous.toPose];previousParts=meta.parts?.[previous.toPose];
    // With motion, the fading-out light sees where the previous cue's drones are now (its pose plus its motion at sec),
    // not the bare pose. The light pattern itself stays frozen at the previous cue's end second (prev.sec).
    if(program.motion) {
      out.previousPositions.set(previousPose);previousPose=out.previousPositions;
      const pi=out.previousMotionInfo;
      pi.sec=sec; pi.cue=previous; pi.cueIndex=ci-1; pi.cueStart=previous.startSec; pi.cueEnd=previous.endSec;
      pi.moveEnd=previous.startSec+previous.moveSec; pi.fromPose=previous.fromPose; pi.toPose=previous.toPose;
      program.motion(pi,previousPose);
    }
  }
  const n=show.counts.drones,pos=out.positions;
  for(let i=0;i<n;i++) {
    const j=i*3;
    const ui=stagger?ease(clamp01((progress-stagger.delays[i]*stagger.spread)/(1-stagger.spread))):u;
    pos[j]=from[j]+(to[j]-from[j])*ui; pos[j+1]=from[j+1]+(to[j+1]-from[j+1])*ui; pos[j+2]=from[j+2]+(to[j+2]-from[j+2])*ui;
  }
  // Optional program motion: edits the interpolated positions in place, before spin and lights.
  if(program.motion) {
    const info=out.motionInfo;
    info.sec=sec; info.cue=cue; info.cueIndex=ci; info.cueStart=cue.startSec; info.cueEnd=cue.endSec;
    info.moveEnd=cue.startSec+cue.moveSec; info.fromPose=cue.fromPose; info.toPose=cue.toPose;
    program.motion(info,pos);
  }
  ctx.sec=sec; ctx.localSec=localSec; ctx.cue=cue; ctx.cueIndex=ci;
  // Lights get post-motion, PRE-spin coordinates on purpose: patterns attached to a formation (rank, height,
  // sweep) turn with it instead of sliding across it. Only pos is rotated by the spin below.
  for(let i=0;i<n;i++) {
    const j=i*3,x=pos[j],y=pos[j+1],z=pos[j+2];
    let angle=0,c=1,s=0;
    for(let g=0;g<spin.length;g++) if(turns[g*3]!==0&&spin[g].members[i]) { angle=turns[g*3];c=turns[g*3+1];s=turns[g*3+2];break; }
    if(angle) { pos[j]=x*c+z*s; pos[j+2]=-x*s+z*c; }
    out.yaw[i]=angle;
    ctx.index=i; ctx.sector=meta.sectors[i]; ctx.layer=layers?layers[i]:'front';
    ctx.part=parts?.[i]??null;
    ctx.x=x; ctx.y=y; ctx.z=z;
    cue.light(ctx,light);
    if(previous) {
      prev.index=i;prev.sector=ctx.sector;prev.layer=previousLayers?previousLayers[i]:'front';
      prev.part=previousParts?.[i]??null;
      prev.x=previousPose[j];prev.y=previousPose[j+1];prev.z=previousPose[j+2];
      previous.light(prev,prevLight);
      light.r=prevLight.r+(light.r-prevLight.r)*mix;
      light.g=prevLight.g+(light.g-prevLight.g)*mix;
      light.b=prevLight.b+(light.b-prevLight.b)*mix;
      light.brightness=prevLight.brightness+(light.brightness-prevLight.brightness)*mix;
    }
    out.colors[j]=light.r; out.colors[j+1]=light.g; out.colors[j+2]=light.b;
    out.brightness[i]=light.brightness;
    // Part size follows the target pose, independent of color crossfades.
    out.scales[i]=sizes?.[ctx.part]?.size??1;
  }
  out.program=program; out.toPose=cue.toPose;
  out.sec=sec; out.cue.index=ci; out.cue.id=cue.id; out.cue.localSec=localSec;
  out.cameraPreset=cue.cameraPreset; out.laser=cue.laser;
  return out;
}
