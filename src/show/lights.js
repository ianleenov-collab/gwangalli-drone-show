// Generic light operators. Each mutates one reusable sample; composition order is fixed.
// Program-specific operators (and the caches they need) are built by each program's factory.
import { show, hexToRgb } from '../config/show.js';
import { clamp01, hash01 } from './math.js';

const palette = Object.fromEntries(Object.entries(show.palette).map(([name,hex])=>[name,hexToRgb(hex)]));
// A color is a palette name or a '#RRGGBB' string.
export function rgb(color) {
  const c=typeof color==='string'&&color[0]==='#'?hexToRgb(color):palette[color];
  if(!c) throw new Error('Unknown palette color: '+color);
  return c;
}
export const setColor = (out,c) => { out.r=c[0]; out.g=c[1]; out.b=c[2]; };
export function off() { return (_ctx,out)=>{ out.r=out.g=out.b=out.brightness=0; }; }
export function solid(color,brightness=1) {
  const c=rgb(color);
  return (_ctx,out)=>{ setColor(out,c); out.brightness=brightness; };
}
// parts: { [partName]: { color, brightness } }; drones without a listed part stay white.
export function partLight(parts) {
  const colors=Object.fromEntries(Object.entries(parts).map(([name,p])=>[name,rgb(p.color)])),white=rgb('white');
  return (ctx,out)=>{
    const part=parts[ctx.part];
    setColor(out,part?colors[ctx.part]:white);
    out.brightness=part?part.brightness:1;
  };
}
// Before the wave arrives a drone keeps the floor fraction of its brightness.
export function wakeWave(pose,originIndex,speed,floor=0) {
  const n=pose.length/3,distances=new Float32Array(n),o=originIndex*3;
  for(let i=0;i<n;i++) distances[i]=Math.hypot(pose[i*3]-pose[o],pose[i*3+1]-pose[o+1],pose[i*3+2]-pose[o+2]);
  return (ctx,out)=>{
    const since=ctx.localSec-distances[ctx.index]/speed;
    out.brightness*=ctx.index===originIndex?1:floor+(1-floor)*clamp01(since/.2);
  };
}
export function heightGradient(stops) {
  const colors=stops.map(s=>rgb(s.color));
  return (ctx,out)=>{
    const h=ctx.y; let k=0;
    while(k<stops.length-2&&h>stops[k+1].height) k++;
    const t=clamp01((h-stops[k].height)/(stops[k+1].height-stops[k].height));
    const a=colors[k],b=colors[k+1];
    out.r=a[0]+(b[0]-a[0])*t; out.g=a[1]+(b[1]-a[1])*t; out.b=a[2]+(b[2]-a[2])*t;
  };
}
export function twinkle(amp) {
  return (ctx,out)=>{
    const phase=hash01(ctx.index,ctx.cue.id,0)*Math.PI*2;
    const rate=1+hash01(ctx.index,ctx.cue.id,1);
    out.brightness*=1+amp*Math.sin(ctx.localSec*rate*Math.PI*2+phase);
  };
}
// dark: a sector whose drones stay unlit whatever the other operators do.
export function composeLight({base,gradient=null,effect=null,mask=null,dark=null}) {
  return (ctx,out)=>{
    base(ctx,out);
    if(gradient) gradient(ctx,out);
    if(effect) effect(ctx,out);
    if(mask) mask(ctx,out);
    if(dark!==null&&ctx.sector===dark) out.brightness=0;
  };
}
