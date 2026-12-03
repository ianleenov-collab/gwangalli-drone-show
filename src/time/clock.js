import { cueIndexAt } from '../show/score.js';

// Explicit opt-in review parameter, applied relative to the clock's current program; no UI or persistent state.
export function applyDebugTime(clock,search) {
  const value=new URLSearchParams(search).get('t');
  if(value===null||value.trim()===''||!Number.isFinite(Number(value))) return false;
  clock.pause();clock.seek(Number(value));
  return true;
}

// The only mutable owner of show seconds. Dependencies are injectable for clock checks.
// The program sets the length and cue boundaries; setProgram is its only setter.
export function createClock({
  program,now=()=>performance.now(),requestFrame=cb=>requestAnimationFrame(cb),
  cancelFrame=id=>cancelAnimationFrame(id),visibility=document,
}) {
  if(!program) throw new Error('createClock needs a program');
  let sec=0,playing=false,last=0,raf=null;
  const listeners=new Set(),jumpListeners=new Set();
  // A jump is a user or program discontinuity (seek, scene change, replay from the end); ticks are not.
  const jump=()=>{for(const cb of jumpListeners) cb(clock);};
  const emit=()=>{for(const cb of listeners) cb(clock);};
  function advance(stamp) {
    if(!playing) return;
    sec=Math.min(program.durationSec,sec+Math.max(0,Math.min(.25,(stamp-last)/1000)));
    last=stamp;
    if(sec===program.durationSec) playing=false;
  }
  function tick(stamp) {
    raf=null;
    if(visibility.hidden) { clock.pause(); return; }
    advance(stamp); emit();
    if(playing) raf=requestFrame(tick);
  }
  const clock={
    get sec(){return sec;},
    get playing(){return playing;},
    get program(){return program;},
    setProgram(next){program=next;sec=Math.min(sec,program.durationSec);},
    play(){
      if(playing||visibility.hidden) return;
      if(sec===program.durationSec) { sec=0; jump(); }
      playing=true; last=now(); emit(); raf=requestFrame(tick);
    },
    pause(){
      if(!playing) return;
      advance(now()); playing=false;
      if(raf!==null) cancelFrame(raf);
      raf=null; emit();
    },
    toggle(){if(playing) clock.pause();else clock.play();},
    seek(value){
      sec=Number.isFinite(value)?Math.max(0,Math.min(program.durationSec,value)):0;
      last=now();
      if(sec===program.durationSec) {
        playing=false; if(raf!==null) cancelFrame(raf); raf=null;
      }
      jump(); emit();
    },
    next(){const cues=program.cues,i=cueIndexAt(program,sec);clock.seek(cues[Math.min(cues.length-1,i+1)].startSec);},
    prev(){const cues=program.cues,i=cueIndexAt(program,sec);clock.seek(cues[Math.max(0,i-1)].startSec);},
    onJump(cb){jumpListeners.add(cb);return ()=>jumpListeners.delete(cb);},
    onChange(cb){listeners.add(cb);return ()=>listeners.delete(cb);},
    dispose(){clock.pause();visibility.removeEventListener('visibilitychange',hidden);listeners.clear();jumpListeners.clear();},
  };
  const hidden=()=>{if(visibility.hidden) clock.pause();};
  visibility.addEventListener('visibilitychange',hidden);
  return clock;
}

