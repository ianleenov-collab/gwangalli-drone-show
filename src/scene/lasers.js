// Eight cheap additive lines. Geometry and angles depend only on show time.
import * as THREE from 'three';
import { show } from '../config/show.js';

export const laserVisible=(frame,enabled)=>Boolean(enabled&&frame.laser);
export function laserAngles(sec,out=new Float32Array(16)) {
  for(let i=0;i<8;i++) {
    out[i*2]=(i/7-.5)*1.2+Math.sin(sec*.22+i*.37)*.16;
    out[i*2+1]=Math.PI*.32+Math.sin(sec*.17+i*.51)*.12;
  }
  return out;
}
export function createLasers(scene) {
  const positions=new Float32Array(8*2*3),along=new Float32Array(16),angles=new Float32Array(16);
  for(let i=0;i<8;i++) along[i*2+1]=1;
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(positions,3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('along',new THREE.BufferAttribute(along,1));
  const material=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    vertexShader:'attribute float along; varying float vAlong; void main(){vAlong=along;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader:'varying float vAlong; void main(){gl_FragColor=vec4(0.2235294,1.0,0.4156863,0.32*pow(1.0-vAlong,1.3));}',
  });
  const beams=new THREE.LineSegments(geometry,material);
  beams.name='bridge-lasers';beams.frustumCulled=false;beams.visible=false;
  scene.add(beams);
  return {update(frame,enabled=false) {
    beams.visible=laserVisible(frame,enabled);
    if(!beams.visible) return;
    laserAngles(frame.sec,angles);
    for(let i=0;i<8;i++) {
      const j=i*6,x=-400+i*800/7,y=show.world.bridge.deckY+2,z=show.world.bridge.z;
      const yaw=angles[i*2],pitch=angles[i*2+1],r=900*Math.cos(pitch);
      positions.set([x,y,z,x+Math.sin(yaw)*r,y+900*Math.sin(pitch),z+Math.cos(yaw)*r],j);
    }
    geometry.attributes.position.needsUpdate=true;
  }};
}
