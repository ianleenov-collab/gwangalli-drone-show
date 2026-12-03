// Offline show builder. All assignment costs are squared distances in meters.
// PARK is a fixed sector: later assignments operate only on non-PARK IDs.
import { writeFileSync } from 'node:fs';
import { show } from '../src/config/show.js';
import { hash01, eases } from '../src/show/math.js';

const N = show.counts.drones, ORIGIN = show.counts.wakeOriginIndex;
const round = (v) => Math.round(v * 1e6) / 1e6;
const flat = (points) => points.flatMap((p) => p.map(round));
const parkPoint = (slot, total) => [(slot - (total - 1) / 2) * 1.5, 5, -60];

// Meter-space closed block polygons. The 0 and 6 include counter contours.
const BLOCK = {
  2: [[[0,70],[44,70],[44,29],[12,29],[12,12],[44,12],[44,0],[0,0],[0,41],[32,41],[32,58],[0,58]]],
  0: [[[0,0],[44,0],[44,70],[0,70]], [[12,12],[12,58],[32,58],[32,12]]],
  6: [[[0,0],[44,0],[44,41],[12,41],[12,58],[44,58],[44,70],[0,70]],
      [[12,12],[12,29],[32,29],[32,12]]],
  7: [[[0,70],[44,70],[44,58],[22,0],[10,0],[32,58],[0,58]]],
};
const wf=show.wireframe2026, yaw=wf.yawDeg*Math.PI/180;
// Positive yaw brings the left side toward the audience (+z).
const rotate=([x,y,z])=>[x*Math.cos(yaw)+z*Math.sin(yaw),y,-x*Math.sin(yaw)+z*Math.cos(yaw)];
function wireframe(year) {
  const points=[],parts=[],glyphs=[],beadSpacing=[],corners=[],contours=[],counts=[];
  const width=4*wf.digitWidth+3*wf.gap;
  const add=(p,part,g,a,b)=>{
    const index=points.length;
    const r=rotate(p); points.push([r[0],95+r[1],r[2]]);
    parts.push(part);glyphs.push(g);beadSpacing.push([...rotate(a),...rotate(b)]);
    return index;
  };
  [...year].forEach((digit,g)=>{
    const x0=-width/2+g*(wf.digitWidth+wf.gap),before=points.length;
    const local=p=>[x0+p[0],p[1]-wf.digitHeight/2];
    for(const polygon of BLOCK[digit]) {
      const poly=polygon.map(local),samples={};
      const edgeCounts=spacing=>poly.map((a,i)=>Math.max(1,Math.round(Math.hypot(...a.map((v,k)=>poly[(i+1)%poly.length][k]-v))/spacing)));
      const frontN=edgeCounts(wf.frontSpacing);
      for(const [part,z,spacing] of [['front',wf.depth/2,wf.frontSpacing],['back',-wf.depth/2,wf.backSpacing]]) {
        const ns=edgeCounts(spacing),ids=[],vertexIds=[];
        poly.forEach((a,e)=>{
          const b=poly[(e+1)%poly.length],prev=poly[(e+poly.length-1)%poly.length];
          vertexIds.push(points.length);
          for(let j=0;j<ns[e];j++) {
            const forward=[(b[0]-a[0])/frontN[e],(b[1]-a[1])/frontN[e],0];
            const backward=j===0?[(prev[0]-a[0])/frontN[(e+poly.length-1)%poly.length],(prev[1]-a[1])/frontN[(e+poly.length-1)%poly.length],0]:forward.map(v=>-v);
            ids.push(add([a[0]+(b[0]-a[0])*j/ns[e],a[1]+(b[1]-a[1])*j/ns[e],z],part,g,forward,backward));
          }
        });
        samples[part]=vertexIds;
        contours.push({digit:g,part,ids});
      }
      poly.forEach((p,e)=>{
        const next=poly[(e+1)%poly.length],prev=poly[(e+poly.length-1)%poly.length];
        const a=[(next[0]-p[0])/frontN[e],(next[1]-p[1])/frontN[e],0];
        const b=[(prev[0]-p[0])/frontN[(e+poly.length-1)%poly.length],(prev[1]-p[1])/frontN[(e+poly.length-1)%poly.length],0];
        const interior=Array.from({length:wf.depthInterior},(_,j)=>add([...p,wf.depth/2-wf.depth*(j+1)/(wf.depthInterior+1)],'depth',g,a,b));
        corners.push({digit:g,local:[...p],front:samples.front[e],back:samples.back[e],interior});
      });
    }
    counts.push({digit,index:g,...Object.fromEntries(['front','back','depth'].map(part=>[part,parts.slice(before).filter(p=>p===part).length])),total:points.length-before});
  });
  return {points,parts,glyphs,beadSpacing,corners,contours,counts};
}
// Axis is vertical in storage; runtime spins do not change assignments.
const glassRadius = y => {
  const h=Math.min(1,Math.abs(y)/60);
  return h<=.8 ? 4+36*Math.sin(Math.min(1,h/.8)*Math.PI/2) : 40*(1-.15*((h-.8)/.2)**2);
};
function hourglass(budget,ringSp=6,merSp=7) {
  const points=[],parts=[],ranks=[],rings=[];
  const add=(p,part)=>{points.push([p[0],95+p[1],p[2]]);parts.push(part);ranks.push(null);};
  const ring=(y,r,part)=>{
    const n=Math.max(6,Math.round(2*Math.PI*r/(part==='frame'?6:ringSp)));
    for(let j=0;j<n;j++) {
      const a=2*Math.PI*j/n,p=[r*Math.cos(a),y,r*Math.sin(a)];
      add(p,part);if(part==='glass')rings.push(p);
    }
  };
  for(const sign of [-1,1])for(const h of [.15,.35,.55,.75,.92])ring(sign*h*60,glassRadius(h*60),'glass');
  ring(0,4,'glass');
  // Dense integration followed by uniform arc-length resampling (~merSp m).
  for(let line=0;line<6;line++) {
    const curve=[],lengths=[0];
    for(let step=0;step<=600;step++) {
      const y=60-step/5,a=line*Math.PI/3+(y/120)*Math.PI/3,r=glassRadius(y);
      curve.push([r*Math.cos(a),y,r*Math.sin(a)]);
      if(step)lengths.push(lengths[step-1]+Math.hypot(...curve[step].map((v,k)=>v-curve[step-1][k])));
    }
    const n=Math.round(lengths.at(-1)/merSp);let k=1;
    for(let j=0;j<=n;j++) {
      const d=lengths.at(-1)*j/n;while(k<lengths.length-1&&lengths[k]<d)k++;
      const u=(d-lengths[k-1])/(lengths[k]-lengths[k-1]);
      const p=curve[k-1].map((v,axis)=>v+(curve[k][axis]-v)*u);
      if(rings.every(q=>Math.hypot(...q.map((v,axis)=>v-p[axis]))>=2.5))add(p,'glass');
    }
  }
  ring(66,48,'frame');ring(-66,48,'frame');
  for(const deg of [90,210,330]) {
    const a=deg*Math.PI/180,n=Math.round(132/6);
    // These endpoints do not coincide with the 50-sample plate rings.
    for(let j=0;j<=n;j++)add([48*Math.cos(a),-66+132*j/n,48*Math.sin(a)],'frame');
  }
  for(let j=0;j<=9;j++)add([0,-22*j/9,0],'stream');
  const available=Math.floor((budget-points.length)/2);
  // Choose a solid central sand volume that fits, preserving the 4.5 m lattice pitch.
  const candidates=(part,fraction=1)=>{
    const out=[];let id=0;const top=part==='sandTop';
    for(let y=top?3:-58;y<=(top?36:-22);y+=4.5)for(let x=-40.5;x<=40.5;x+=4.5)for(let z=-40.5;z<=40.5;z+=4.5) {
      const p=[x+(hash01(id,part,0)-.5)*.8,y+(hash01(id,part,1)-.5)*.6,z+(hash01(id,part,2)-.5)*.8];id++;
      if(p[1]<(top?3:-58)||p[1]>(top?36:-22))continue;
      const radial=Math.hypot(p[0],p[2]);
      const limit=top?(glassRadius(p[1])-4)*fraction:Math.min(glassRadius(p[1])-4,32*(-22-p[1])/36);
      if(radial<=limit)out.push(p);
    }
    return out;
  };
  let fraction=1,top=candidates('sandTop'),bottom=candidates('sandBottom');
  while(top.length>Math.min(available,bottom.length)) {
    // Full interior first; coarser glass sampling frees budget before the sand shrinks.
    if(ringSp<7.5)return null;
    fraction-=.005;top=candidates('sandTop',fraction);
  }
  if(top.length<1)throw new Error('No sand budget');
  if(top.length>bottom.length)throw new Error('Sand budget');
  // Narrow the mound's base to match the upper volume without sparse holes.
  bottom.sort((a,b)=>Math.hypot(a[0],a[2])/Math.max(.1,-22-a[1])-Math.hypot(b[0],b[2])/Math.max(.1,-22-b[1]));
  bottom=bottom.slice(0,top.length);
  for(const [part,cloud] of [['sandTop',top],['sandBottom',bottom]]) {
    cloud.sort((a,b)=>part==='sandTop'?
      (b[1]-.6*Math.hypot(b[0],b[2]))-(a[1]-.6*Math.hypot(a[0],a[2])):
      (a[1]+.6*Math.hypot(a[0],a[2]))-(b[1]+.6*Math.hypot(b[0],b[2])));
    cloud.forEach((p,k)=>{add(p,part);ranks[ranks.length-1]=(k+.37)/cloud.length;});
  }
  const used=points.length;
  while(points.length<budget) {
    const j=points.length-used;add([((j%13)-6)*4,40-95+Math.floor(j/13)*4,-70],'spare');
  }
  if(points.length>budget)throw new Error('Hourglass exceeds CENTER');
  return {ringSp,merSp,points,parts,ranks,sandRadiusFraction:round(fraction),counts:Object.fromEntries(['glass','frame','sandTop','sandBottom','stream','spare'].map(p=>[p,parts.filter(v=>v===p).length]))};
}
const segmentLines = {
  a: [[-12.5,25],[12.5,25]], b: [[12.5,22.5],[12.5,2.5]],
  c: [[12.5,-2.5],[12.5,-22.5]], d: [[-12.5,-25],[12.5,-25]],
  e: [[-12.5,-22.5],[-12.5,-2.5]], f: [[-12.5,2.5],[-12.5,22.5]],
  g: [[-12.5,0],[12.5,0]],
};
const digitSegments = { 5:'afgcd', 4:'fgbc', 3:'abgcd', 2:'abged', 1:'bc' };
function panel(cx) {
  const points = [], segments = [], beadSpacing = [];
  for (const [name,[a,b]] of Object.entries(segmentLines)) {
    const n = Math.round(Math.hypot(b[0]-a[0], b[1]-a[1])/2.5);
    for (let i = 0; i <= n; i++) {
      // Side panels face the beach: no formation yaw.
      const p=[a[0]+(b[0]-a[0])*i/n,a[1]+(b[1]-a[1])*i/n,0];
      points.push([cx+p[0],95+p[1],p[2]]);
      segments.push(name);
      const step=[(b[0]-a[0])/n,(b[1]-a[1])/n,0];
      beadSpacing.push([...step,...step.map(v=>-v)]);
    }
  }
  return { points, segments, beadSpacing };
}
// Hungarian with potentials, adapted from this project's existing builder.
function hungarian(cost, n) {
  const u = new Float64Array(n+1), v = new Float64Array(n+1);
  const p = new Int32Array(n+1), way = new Int32Array(n+1);
  const minv = new Float64Array(n+1), used = new Uint8Array(n+1);
  for (let i=1; i<=n; i++) {
    p[0]=i; let j0=0; minv.fill(Infinity); used.fill(0);
    do {
      used[j0]=1; const i0=p[j0]; let delta=Infinity,j1=0;
      for (let j=1;j<=n;j++) if (!used[j]) {
        const cur=cost[(i0-1)*n+j-1]-u[i0]-v[j];
        if(cur<minv[j]) { minv[j]=cur; way[j]=j0; }
        if(minv[j]<delta) { delta=minv[j]; j1=j; }
      }
      for(let j=0;j<=n;j++) {
        if(used[j]) { u[p[j]]+=delta; v[j]-=delta; } else minv[j]-=delta;
      }
      j0=j1;
    } while(p[j0]!==0);
    do { const j1=way[j0]; p[j0]=p[j1]; j0=j1; } while(j0);
  }
  const assignment=new Int32Array(n);
  for(let j=1;j<=n;j++) assignment[p[j]-1]=j-1;
  return assignment;
}
function assign(source, targets, label) {
  const n=source.length, cost=new Float64Array(n*n);
  for(let i=0;i<n;i++) for(let j=0;j<n;j++) {
    let d=0; for(let k=0;k<3;k++) d+=(source[i][k]-targets[j][k])**2;
    cost[i*n+j]=d;
  }
  console.log('Hungarian '+label+' (n='+n+', squared distance)');
  return hungarian(cost,n);
}
const ground=[],air=[];
for(let i=0;i<N;i++) {
  const c=i%40,r=Math.floor(i/40);
  ground.push([(c-19.5)*1.5,show.ground.y,70+r*1.5]);
  air.push([(c-19.5)*4,45+r*4,0]);
}
const a26=wireframe('2026'),a27=wireframe('2027'),left=panel(-170),right=panel(170);
const centerCount=a26.points.length;
const finalCount=a27.points.length;
const targets=[...a26.points,...left.points,...right.points];
const targetSectors=targets.map((_,i)=>i<centerCount?'CENTER':i<centerCount+left.points.length?'LEFT':'RIGHT');
const targetParts=[...a26.parts,...left.points.map(()=>null),...right.points.map(()=>null)];
const targetSpacing=[...a26.beadSpacing,...left.beadSpacing,...right.beadSpacing];
const targetSegments=[...a26.points.map(()=>null),...left.segments,...right.segments];
const targetGlyphs=[...a26.glyphs,...left.points.map(()=>-1),...right.points.map(()=>-1)];
const activeCount=targets.length;
if(activeCount>N||finalCount>activeCount) throw new Error('Formation exceeds available drones');
while(targets.length<N) {
  // Reserve the first slots of the final parking grid for fixed PARK identities.
  targets.push(parkPoint(targets.length-activeCount,N-finalCount)); targetSectors.push('PARK');
  targetParts.push(null);targetSpacing.push([0,0,0,0,0,0]); targetSegments.push(null); targetGlyphs.push(-1);
}
const assignment=assign(air,targets,'P_AIR -> P_2026');
const p26=Array.from(assignment,j=>targets[j].slice());
const sectors=Array.from(assignment,j=>targetSectors[j]);
const parts26=Array.from(assignment,j=>targetParts[j]);
const beadSpacing26=Array.from(assignment,j=>targetSpacing[j]);
const segmentOfDrone=Array.from(assignment,j=>targetSegments[j]);
const glyphs26=Array.from(assignment,j=>targetGlyphs[j]);
const active=sectors.flatMap((s,i)=>s==='PARK'?[]:[i]);
const center=sectors.flatMap((s,i)=>s==='CENTER'?[i]:[]),hg=[[6,7],[6.75,7.5],[7.5,8]].reduce((found,[r,m])=>found||hourglass(centerCount,r,m),null);
const hgAssignment=assign(center.map(i=>p26[i]),hg.points,'P_2026 -> P_HOURGLASS (CENTER)');
const pHourglass=p26.map(p=>p.slice()),partsHourglass=new Array(N).fill(null),sandRanks=new Array(N).fill(null);
center.forEach((i,k)=>{const j=hgAssignment[k];pHourglass[i]=hg.points[j].slice();partsHourglass[i]=hg.parts[j];sandRanks[i]=hg.ranks[j];});
const burst=pHourglass.map((p,i)=>{
  if(sectors[i]==='PARK')return p.slice();
  if(sectors[i]==='CENTER') {
    let d=[p[0],p[1]-95,p[2]];
    if(Math.hypot(d[0],d[2])<3) {
      const y=hash01(i,'burst',0)*2-1,a=hash01(i,'burst',1)*Math.PI*2,r=Math.sqrt(1-y*y);
      d=[r*Math.cos(a),y,r*Math.sin(a)];
    } else d=d.map((v,k)=>v+(hash01(i,'burst',k)-.5)*2);
    const length=Math.hypot(...d);return [95*d[0]/length,95+95*d[1]/length,95*d[2]/length];
  }
  const cx=sectors[i]==='LEFT'?-170:170,radius=45;
  const dx=p[0]-cx+(hash01(i,1)-.5)*4,dy=p[1]-95+(hash01(i,2)-.5)*4;
  const z=(hash01(i,3)*2-1)*20,rxy=Math.sqrt(radius*radius-z*z),len=Math.hypot(dx,dy)||1;
  return [cx+dx/len*rxy,95+dy/len*rxy,z];
});
const sunTargets=active.map((_,i)=>{
  const y=(i+.5)/active.length, phi=i*Math.PI*(3-Math.sqrt(5));
  const r=Math.sqrt(1-y*y);
  return [75*r*Math.cos(phi),15+75*y,-10+75*r*Math.sin(phi)];
});
const sunAssignment=assign(active.map(i=>burst[i]),sunTargets,'P_BURST -> P_SUN (non-PARK)');
const sun=p26.map(p=>p.slice());
active.forEach((i,k)=>{sun[i]=sunTargets[sunAssignment[k]].slice();});
const finalTargets=a27.points.slice();
while(finalTargets.length<active.length) finalTargets.push(parkPoint(finalTargets.length-finalCount+N-activeCount,N-finalCount));
const finalAssignment=assign(active.map(i=>sun[i]),finalTargets,'P_SUN -> P_2027 (non-PARK)');
const p27=p26.map(p=>p.slice()),layers27=new Array(N).fill('park'),glyphs27=new Array(N).fill(-1);
const parts27=new Array(N).fill('park'),beadSpacing27=Array.from({length:N},()=>[0,0,0,0,0,0]);
const finalTargetOfDrone=new Array(N).fill(-1);
active.forEach((i,k)=>{
  const j=finalAssignment[k];p27[i]=finalTargets[j].slice();finalTargetOfDrone[i]=j;
  if(j<finalCount) {layers27[i]=parts27[i]=a27.parts[j];glyphs27[i]=a27.glyphs[j];beadSpacing27[i]=a27.beadSpacing[j];}
});
const originTarget=a27.corners.find(c=>c.digit===3&&c.local[0]===62&&c.local[1]===35).front;
const originDrone=finalTargetOfDrone.indexOf(originTarget);
if(originDrone<0)throw new Error('Missing upper-left front corner of 7');
const poses={P_GROUND:ground,P_AIR:air,P_2026:p26,P_HOURGLASS:pHourglass,P_BURST:burst,P_SUN:sun,P_2027:p27};
const targetOfDrone=Array.from(assignment);
for(const array of [...Object.values(poses),sectors,parts26,beadSpacing26,layers27,parts27,beadSpacing27,partsHourglass,sandRanks,segmentOfDrone,glyphs26,glyphs27,targetOfDrone,finalTargetOfDrone]) {
  [array[originDrone],array[ORIGIN]]=[array[ORIGIN],array[originDrone]];
}
const droneOfFinal=[];finalTargetOfDrone.forEach((j,i)=>{if(j>=0)droneOfFinal[j]=i;});
const finalCornerEdges=a27.corners.map(c=>({...c,front:droneOfFinal[c.front],back:droneOfFinal[c.back],interior:c.interior.map(j=>droneOfFinal[j])}));
const finalContours=a27.contours.map(c=>({...c,ids:c.ids.map(j=>droneOfFinal[j])}));
const droneOfTarget=[];targetOfDrone.forEach((j,i)=>{droneOfTarget[j]=i;});
const cornerEdges=a26.corners.map(c=>({...c,front:droneOfTarget[c.front],back:droneOfTarget[c.back],interior:c.interior.map(j=>droneOfTarget[j])}));
const wireContours=a26.contours.map(c=>({...c,ids:c.ids.map(j=>droneOfTarget[j])}));
const sectorIndices=Object.fromEntries(['CENTER','LEFT','RIGHT','PARK'].map(s=>[s,sectors.flatMap((v,i)=>v===s?[i]:[])]));
const digitMasks={LEFT:{},RIGHT:{}};
for(const side of ['LEFT','RIGHT']) for(const [digit,segments] of Object.entries(digitSegments)) {
  digitMasks[side][digit]=sectorIndices[side].filter(i=>segments.includes(segmentOfDrone[i]));
}
// Round to the stored precision BEFORE measuring transitions.
const stored=Object.fromEntries(Object.entries(poses).map(([name,p])=>[name,flat(p)]));
const transitions=[
  ['P_GROUND','P_AIR','easeInOut'],['P_AIR','P_2026','easeInOut'],
  ['P_2026','P_HOURGLASS','easeInOut'],['P_HOURGLASS','P_BURST','easeOut'],['P_BURST','P_SUN','easeInOut'],
  ['P_SUN','P_2027','easeInOut'],
];
const distances=transitions.map(([from,to,ease])=>{
  let minimum=Infinity;
  const p=new Float64Array(3*N),a=stored[from],b=stored[to];
  for(let step=0;step<=show.moveCheckSteps;step++) {
    const u=eases[ease](step/show.moveCheckSteps);
    for(let k=0;k<3*N;k++) p[k]=a[k]+(b[k]-a[k])*u;
    for(let i=0;i<N;i++) for(let j=i+1;j<N;j++) {
      const d=(p[i*3]-p[j*3])**2+(p[i*3+1]-p[j*3+1])**2+(p[i*3+2]-p[j*3+2])**2;
      if(d<minimum) minimum=d;
    }
  }
  return {from,to,ease,steps:show.moveCheckSteps,minDistance:round(Math.sqrt(minimum))};
});
const data={poses:stored,meta:{
  count:N,wakeOriginIndex:ORIGIN,wakeOriginFinal:p27[ORIGIN].map(round),wakeOriginCorner:a27.points[originTarget].map(round),
  sectors,sectorIndices,layers:{P_2027:layers27},parts:{P_2026:parts26,P_HOURGLASS:partsHourglass,P_2027:parts27},
  wireframe2026:{...wf,counts:a26.counts,cornerEdges,contours:wireContours,beadSpacing:beadSpacing26.map(p=>p.map(round))},
  wireframe2027:{...wf,parts:show.wireframe2027.parts,counts:a27.counts,cornerEdges:finalCornerEdges,contours:finalContours,beadSpacing:beadSpacing27.map(p=>p.map(round))},
  hourglass:{counts:hg.counts,spacing:{ring:hg.ringSp,meridian:hg.merSp},sandRanks,sandRadiusFraction:hg.sandRadiusFraction,center:[0,95,0]},
  glyphs:{P_2026:glyphs26,P_2027:glyphs27},segmentOfDrone,digitSegments,digitMasks,
  sun:{participants:'non-PARK',count:activeCount,center:[0,15,-10],radius:75},
  assignment:'Hungarian squared distance; all IDs for AIR->2026, CENTER only for 2026->HOURGLASS; non-PARK for BURST->SUN->2027',
  transitions:distances,
}};
writeFileSync(new URL('../src/data/show.json',import.meta.url),JSON.stringify(data));
console.log('Poses: '+Object.keys(poses).length+' x '+N+' drones (3N finite coordinates)');
console.log('Sectors: '+JSON.stringify(Object.fromEntries(Object.entries(sectorIndices).map(([s,a])=>[s,a.length]))));
for(const c of a26.counts) console.log('2026 digit '+c.index+' ('+c.digit+'): '+JSON.stringify(c));
console.log('2026 parts: '+JSON.stringify(Object.fromEntries(['front','back','depth'].map(p=>[p,parts26.filter(v=>v===p).length])))+'; center lit '+centerCount+'; all panels on '+activeCount+'; parked '+(N-activeCount));
console.log('Hourglass parts: '+JSON.stringify(hg.counts)+'; sand radius fraction '+hg.sandRadiusFraction+'; glass ring/meridian spacing '+hg.ringSp+'/'+hg.merSp);
console.log('2027 parts: '+JSON.stringify(Object.fromEntries(['front','depth','back','park'].map(p=>[p,parts27.filter(v=>v===p).length])))+'; formed '+finalCount);
console.log('Wake origin index '+ORIGIN+' P_2027 '+JSON.stringify(data.meta.wakeOriginFinal)+' (7 upper-left, front)');
for(const t of distances) console.log(t.from+' -> '+t.to+': '+t.minDistance.toFixed(6)+' m');
console.log('Wrote src/data/show.json');

