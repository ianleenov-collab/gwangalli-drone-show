// Fritsch–Carlson monotone cubic Hermite, with flat endpoint tangents. Keys are [sec, degrees].
export function prepareSpin(keys) {
  const d=keys.slice(1).map((p,i)=>(p[1]-keys[i][1])/(p[0]-keys[i][0]));
  const slopes=keys.map((_,i)=>i===0||i===keys.length-1||d[i-1]*d[i]<=0?0:(d[i-1]+d[i])/2);
  for(let i=0;i<d.length;i++) {
    if(d[i]===0){slopes[i]=slopes[i+1]=0;continue;}
    const a=slopes[i]/d[i],b=slopes[i+1]/d[i],norm=Math.hypot(a,b);
    if(norm>3){slopes[i]=3*a*d[i]/norm;slopes[i+1]=3*b*d[i]/norm;}
  }
  return Object.freeze({keys,slopes});
}
export function spinAngle(curve,sec) {
  const {keys,slopes}=curve;
  if(sec<keys[0][0]||sec>keys.at(-1)[0])return 0;
  let i=0;while(i<keys.length-2&&sec>keys[i+1][0])i++;
  const h=keys[i+1][0]-keys[i][0],t=(sec-keys[i][0])/h,t2=t*t,t3=t2*t;
  return (2*t3-3*t2+1)*keys[i][1]+(t3-2*t2+t)*h*slopes[i]+(-2*t3+3*t2)*keys[i+1][1]+(t3-t2)*h*slopes[i+1];
}
