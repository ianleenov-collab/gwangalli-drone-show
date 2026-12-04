// Pauses the show while the stage is fully off screen; resumes only a pause made here.
export function createOffscreenPause({clock,canResume=()=>true}) {
  let paused=false;
  const ended=()=>clock.sec>=clock.program.durationSec;
  return {
    // Several entries can arrive together after fast scrolling; only the latest state counts.
    onEntries(entries) {
      const entry=entries[entries.length-1];
      if(!entry) return;
      if(!entry.isIntersecting&&clock.playing){paused=true;clock.pause();}
      else if(entry.isIntersecting&&paused){
        paused=false;
        if(!clock.playing&&!ended()&&canResume()) clock.play();
      }
    },
    cancel(){paused=false;},
  };
}
