import * as THREE from 'three';
import { show } from '../config/show.js';
const rad=d=>d*Math.PI/180;
export function createCamera() {
  const camera=new THREE.PerspectiveCamera(show.camera.fov,1,show.camera.near,show.camera.far);
  camera.rotation.order='YXZ';
  let lastFov=0,lastAspect=0;
  return {camera,apply(state,aspect) {
    const horizontal=state.minHFov>0?2*Math.atan(Math.tan(rad(state.minHFov)/2)/aspect)*180/Math.PI:0;
    const fov=Math.max(state.fov,horizontal);
    if(fov!==lastFov||aspect!==lastAspect) {
      camera.fov=fov;camera.aspect=aspect;camera.updateProjectionMatrix();
      lastFov=fov;lastAspect=aspect;
    }
    camera.position.set(...state.position);camera.rotation.set(state.pitch,state.yaw,0,'YXZ');
    camera.updateMatrixWorld(true);
  }};
}

