// The title stays in the DOM as the no-WebGL fallback; it fades as soon as playback starts.
export function createTitle(hero) {
  return {update(frame,playing=false) {
    hero.classList.toggle('is-faded',!(frame.sec===0&&!playing));
  }};
}
