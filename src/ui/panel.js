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
  // Fixed render defaults: white balance and the bridge lasers have no controls.
  const state = { temperature: 4000, laser: false };
  play.addEventListener('click', () => clock.toggle());
  find('#prev-btn').addEventListener('click', () => clock.prev());
  find('#next-btn').addEventListener('click', () => clock.next());
  // One view button: 자동 -> the view the script is not showing -> 자동.
  const cycle = find('#view-cycle');
  cycle.addEventListener('click', () => {
    if (rig.automatic) rig.select(rig.view === 'beachFront' ? 'formationOblique' : 'beachFront'); else rig.recommend();
    onChange();
  });
  find('#info-btn').addEventListener('click', () => {
    input.release(); landing.scrollIntoView({ behavior: reducedMotion ? 'instant' : 'smooth', block: 'start' });
  });
  function update() {
    play.textContent = clock.playing ? '일시정지' : '재생';
    play.setAttribute('aria-pressed', String(clock.playing));
    cycle.textContent = '시점: ' + (rig.automatic ? '자동' : rig.view === 'beachFront' ? '해변' : '대형');
    for (const button of programButtons) button.setAttribute('aria-pressed', String(selection.programId === button.dataset.program));
  }
  clock.onChange(onChange);
  return { state, update };
}
