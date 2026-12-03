import { clampTemperature } from '../scene/temperature.js';

export function createPanel({ root, clock, rig, input, landing, selection = null, reducedMotion = false, onChange = () => {} }) {
  const find = selector => root.querySelector(selector);
  const play = find('#play-btn');
  // [data-program] buttons switch shows; labels come from the program list.
  const programButtons = selection ? [...root.querySelectorAll('[data-program]')] : [];
  for (const button of programButtons) {
    const program = selection.programs.find(p => p.id === button.dataset.program);
    if (program) button.textContent = program.label;
    button.addEventListener('click', () => { selection.selectProgram(button.dataset.program); onChange(); });
  }
  const views = [...root.querySelectorAll('[data-view]')];
  const effects = find('#effects-panel'), effectsButton = find('#effects-btn');
  const temperature = find('#temperature'), laser = find('#laser-btn');
  const state = { temperature: 4000, laser: false };
  // The label names the current state, matching aria-pressed.
  function syncLaser() {
    laser.setAttribute('aria-pressed', String(state.laser)); laser.textContent = state.laser ? '켜짐' : '꺼짐';
  }
  syncLaser();
  play.addEventListener('click', () => clock.toggle());
  find('#prev-btn').addEventListener('click', () => clock.prev());
  find('#next-btn').addEventListener('click', () => clock.next());
  for (const button of views) button.addEventListener('click', () => { rig.select(button.dataset.view); onChange(); });
  find('#recommend-btn').addEventListener('click', () => { rig.recommend(); onChange(); });
  find('#zoom-out-btn').addEventListener('click', () => { rig.zoom(.12); onChange(); });
  find('#zoom-in-btn').addEventListener('click', () => { rig.zoom(-.12); onChange(); });
  find('#info-btn').addEventListener('click', () => {
    input.release(); landing.scrollIntoView({ behavior: reducedMotion ? 'instant' : 'smooth', block: 'start' });
  });
  effectsButton.addEventListener('click', () => {
    effects.hidden = !effects.hidden; effectsButton.setAttribute('aria-expanded', String(!effects.hidden)); onChange();
  });
  temperature.addEventListener('input', () => {
    state.temperature = clampTemperature(temperature.value); onChange();
  });
  laser.addEventListener('click', () => { state.laser = !state.laser; syncLaser(); onChange(); });
  function update() {
    play.textContent = clock.playing ? '일시정지' : '재생';
    play.setAttribute('aria-pressed', String(clock.playing));
    for (const button of views) button.setAttribute('aria-pressed', String(rig.view === button.dataset.view));
    find('#recommend-btn').setAttribute('aria-pressed', String(rig.automatic));
    for (const button of programButtons) button.setAttribute('aria-pressed', String(selection.programId === button.dataset.program));
  }
  clock.onChange(onChange);
  return { state, update };
}
