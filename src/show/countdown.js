// The 2027 countdown show. Each call builds a fresh program with its own light caches.
import { show, poseParts, hexToRgb } from '../config/show.js';
import { poses, meta } from '../data/show.js';
import { clamp01, hash01, easeInOut } from './math.js';
import { rgb, setColor, solid, partLight, wakeWave, heightGradient, twinkle, composeLight } from './lights.js';
import { cue, createProgram } from './score.js';
import { prepareSpin } from './spin.js';

const luminance = c => .2126 * c[0] + .7152 * c[1] + .0722 * c[2];

function countdownLights() {
  const n=meta.count;
  // Sand remains physically fixed; only ranked light occupancy changes.
  const hourglassParts=partLight(poseParts.P_HOURGLASS),ranks=meta.hourglass.sandRanks,glass=poses.P_HOURGLASS;
  const {drainSec,softEdgeSec}=show.hourglass,edge=softEdgeSec/drainSec;
  // Each edge eases over 0.15s on its own side of rank. Occupancies never overlap.
  const soft=x=>1-(1-clamp01(x/edge))**3;
  // Focus: sand and digits are the subject; the glass and frame stay dim until the countdown's last second,
  // when they ease up to their preBurst level so the 29 s burst switch-on is no bigger than before.
  const leadSec=1;
  function hourglass(ctx,out) {
    hourglassParts(ctx,out);
    const spec=poseParts.P_HOURGLASS[ctx.part];
    if(!spec)return;
    if(spec.preBurst!==undefined&&ctx.cue.id==='countdown') {
      const u=easeInOut((ctx.localSec-(ctx.cue.endSec-ctx.cue.startSec-leadSec))/leadSec);
      out.brightness=spec.brightness+(spec.preBurst-spec.brightness)*u;
    }
    const p=ctx.cue.id==='countdown'?clamp01(ctx.localSec/drainSec):0,rank=ranks[ctx.index];
    if(ctx.part==='sandTop')out.brightness=p===0?1:p===1?0:soft(rank-p);
    if(ctx.part==='sandBottom')out.brightness=p===1?1:p===0?0:soft(p-rank);
    if(ctx.part==='stream') {
      const y=glass[ctx.index*3+1]-95;
      const phase=(((-y-ctx.localSec*30)/9)%1+1)%1;
      out.brightness=p>0&&p<1?.45+.55*(.5+.5*Math.cos(phase*Math.PI*2)):0;
    }
  }
  const masks={LEFT:{},RIGHT:{}};
  for(const side of ['LEFT','RIGHT']) for(const digit of [5,4,3,2,1]) {
    const a=new Uint8Array(n);
    for(const i of meta.digitMasks[side][digit]) a[i]=1;
    masks[side][digit]=a;
  }
  // One digit per second on each side panel: 5, 4, 3, 2, 1.
  function countdownMask(ctx,out) {
    const d=5-Math.min(4,Math.floor(ctx.localSec));
    if(ctx.sector==='LEFT'||ctx.sector==='RIGHT') out.brightness*=masks[ctx.sector][d][ctx.index];
  }
  const centerOnly=(ctx,out)=>{ if(ctx.sector!=='CENTER') out.brightness=0; };
  const formedOnly=(ctx,out)=>{ if(ctx.layer==='park') out.brightness=0; };
  // Sunrise focus: the rim, five latitude rows (every 15 degrees of elevation, about 7 m wide) and the crown stay bright;
  // a fixed quarter of the rest glows dim, the others are off. Chosen once from each drone's P_SUN height
  // (not its moving position), so the set never changes during the move.
  const sun=poses.P_SUN,sunY=meta.sun.center[1],sunR=meta.sun.radius;
  const rowDeg=[15,30,45,60,75],rowHalfDeg=2.7,rim=.07,crown=.995,dimShare=.25,dim=.2;
  const sunLevel=Float32Array.from({length:n},(_,i)=>{
    const u=clamp01((sun[i*3+1]-sunY)/sunR),elevation=Math.asin(u)*180/Math.PI;
    return u<rim||u>crown||rowDeg.some(d=>Math.abs(elevation-d)<rowHalfDeg)?1:hash01(i,'sunrise',2)<dimShare?dim:0;
  });
  const sunFocus=(ctx,out)=>{ out.brightness*=sunLevel[ctx.index]; };
  // After the wake wave reaches a drone it stays full for holdSec, then eases down to the settle fraction over easeSec.
  function wakeSettle(pose,originIndex,speed,settle,holdSec,easeSec) {
    const o=originIndex*3;
    const arrival=Float32Array.from({length:n},(_,i)=>Math.hypot(pose[i*3]-pose[o],pose[i*3+1]-pose[o+1],pose[i*3+2]-pose[o+2])/speed);
    return (ctx,out)=>{ out.brightness*=1-(1-settle)*easeInOut((ctx.localSec-arrival[ctx.index]-holdSec)/easeSec); };
  }
  function burstFade(colorA,colorB,sec) {
    const a=rgb(colorA),b=rgb(colorB),side=rgb('burstSide');
    return (ctx,out)=>{
      const delay=hash01(ctx.index,ctx.cue.id,0)*.8;
      const t=clamp01((ctx.localSec-delay)/(sec-delay));
      if(ctx.sector==='CENTER') {
        const mix=clamp01(t*2);
        out.r=a[0]+(b[0]-a[0])*mix; out.g=a[1]+(b[1]-a[1])*mix; out.b=a[2]+(b[2]-a[2])*mix;
        out.brightness=1-clamp01((t-.5)*2);
      } else { setColor(out,side); out.brightness=1-t; }
    };
  }
  return {hourglass,countdownMask,centerOnly,formedOnly,burstFade,sunFocus,wakeSettle};
}

export function createCountdownProgram({id='countdown',label='2027 카운트다운'}={}) {
  const {hourglass,countdownMask,centerOnly,formedOnly,burstFade,sunFocus,wakeSettle}=countdownLights();
  // Fixed PARK identities remain unlit, even in the wake wave.
  const light=spec=>composeLight({...spec,dark:'PARK'});
  const teal=partLight(poseParts.P_2026),final=partLight(poseParts.P_2027);
  // Opening: lit dim from the first frame; the wake wave brings each drone to full brightness,
  // then the grid settles to 45% once the wave has passed (0.3 s hold, 1 s ease).
  const glow=.35,settle=.45;
  const wave=wakeWave(poses.P_AIR,meta.wakeOriginIndex,65,glow),afterWave=wakeSettle(poses.P_AIR,meta.wakeOriginIndex,65,settle,.3,1);
  const wake=(ctx,out)=>{ wave(ctx,out); afterWave(ctx,out); };
  // Lower air rows lift first, so the grid builds upward.
  const liftOrder=i=>(poses.P_AIR[i*3+1]-show.air.yMin)/((show.air.rows-1)*show.air.spacing);
  const cues=[
    cue('ground',0,1.5,'P_GROUND','P_GROUND',0,'easeInOut',light({base:solid('wake',glow)}),'beachFront'),
    cue('takeoff',1.5,7.5,'P_GROUND','P_AIR',6,'easeInOut',light({base:solid('wake',glow)}),'beachFront',{stagger:{key:liftOrder,spread:.4}}),
    cue('wake',7.5,12,'P_AIR','P_AIR',0,'easeInOut',light({base:solid('wake'),effect:wake}),'beachFront'),
    cue('form2026',12,21,'P_AIR','P_2026',5,'easeInOut',light({base:teal,mask:centerOnly}),'beachFront'),
    // The hourglass crossfades from the 2026 colors.
    cue('hourglass',21,24,'P_2026','P_HOURGLASS',3,'easeInOut',light({base:hourglass,mask:centerOnly}),'beachFront'),
    cue('countdown',24,29,'P_HOURGLASS','P_HOURGLASS',0,'easeInOut',light({base:hourglass,mask:countdownMask}),'beachFront'),
    cue('burst',29,32,'P_HOURGLASS','P_BURST',1.4,'easeOut',light({base:solid('burstGold'),effect:burstFade('burstGold','burstPink',3)}),'formationOblique',{fadeSec:0}),
    cue('sunrise',32,37,'P_BURST','P_SUN',2.5,'easeInOut',light({base:solid('sunBottom'),gradient:heightGradient([
      {height:15,color:'sunBottom'},{height:52.5,color:'sunMiddle'},{height:90,color:'sunTop'},
    ]),mask:sunFocus}),'formationOblique'),
    cue('form2027',37,42,'P_SUN','P_2027',4,'easeInOut',light({base:final,mask:formedOnly}),'beachFront'),
    cue('hold2027',42,50,'P_2027','P_2027',0,'easeInOut',light({base:final,effect:twinkle(.15),mask:formedOnly}),'beachFront'),
    cue('outro',50,60,'P_2027','P_2027',0,'easeInOut',light({base:final,mask:formedOnly}),'beachFront'),
  ];
  // Drones with no hourglass part are the side-panel digits (and 4 parked, unlit ones): only their size differs.
  // The evaluator reads size by part name, so a null part is the key 'null'; colors and brightness come from the unchanged poseParts.
  const programPoseParts={...poseParts,P_HOURGLASS:{...poseParts.P_HOURGLASS,null:{color:'white',brightness:1,size:show.hourglass.digitSize}}};
  const members=test=>Uint8Array.from({length:meta.count},(_,i)=>test(i)?1:0);
  return createProgram({
    id,label,durationSec:show.durationSec,cues,poses,meta,poseParts:programPoseParts,
    // The 2027 group wins where both groups turn at once.
    spin:[
      {name:'final',curve:prepareSpin(show.spin.final),members:members(i=>meta.parts.P_2027[i]!=='park')},
      {name:'center',curve:prepareSpin(show.spin.center),members:members(i=>meta.sectors[i]==='CENTER')},
    ],
    laserCues:['hold2027','outro'],
    // White-family colors follow the temperature slider and match the teal front layer's luminance.
    temperature:{whites:[[255,233,184],[255,255,255],[255,241,214]],luminance:luminance(hexToRgb(show.palette.tealFront))},
    camera:{center:show.formationCenter},
    beadSpacing:{P_2026:meta.wireframe2026.beadSpacing,P_2027:meta.wireframe2027.beadSpacing},
  });
}
