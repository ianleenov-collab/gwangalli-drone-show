// Hungarian assignment (squared distance), copied unchanged from build-formations.mjs.
// assign(source, targets, label) returns Int32Array a where source[i] -> targets[a[i]].
export function hungarian(cost, n) {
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
export function assign(source, targets, label) {
  const n=source.length, cost=new Float64Array(n*n);
  for(let i=0;i<n;i++) for(let j=0;j<n;j++) {
    let d=0; for(let k=0;k<3;k++) d+=(source[i][k]-targets[j][k])**2;
    cost[i*n+j]=d;
  }
  console.log('Hungarian '+label+' (n='+n+', squared distance)');
  return hungarian(cost,n);
}
