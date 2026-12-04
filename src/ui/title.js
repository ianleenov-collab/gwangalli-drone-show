// The title stays in the DOM as the no-WebGL fallback; it fades as soon as playback starts.
// While it is faded, one compact line (title + current program label) stays at the stage's top-left.
export function createTitle(hero,line=null,name='광안리 M 드론라이트쇼') {
  let label='';
  const text=()=>label?name+' · '+label:name;
  return {
    setProgram(value) {label=value||'';if(line) line.textContent=text();},
    update(frame,playing=false) {
      const faded=!(frame.sec===0&&!playing);
      hero.classList.toggle('is-faded',faded);
      if(line) line.classList.toggle('is-shown',faded);
    },
  };
}
