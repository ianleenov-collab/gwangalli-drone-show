import { nextShowState, nextShowCard, nextChangeAt, stateKey } from '../config/schedule.js';

// One-line card above the dock at the end of a show. The DOM changes only when the state changes.
export const CARD_TAIL_SEC = 6;
export function cardVisibleAt(program, sec) {
  const last = program.cues[program.cues.length - 1];
  return sec >= last.startSec || sec >= program.durationSec - CARD_TAIL_SEC;
}

export function createNextShowCard(root, { schedule, officialUrl, now = () => new Date() }) {
  const text = root.ownerDocument.createElement('span');
  const link = root.ownerDocument.createElement('a');
  link.className = 'next-show__link';
  root.textContent = '';
  root.appendChild(text); root.appendChild(link);
  let key = null;
  function render() {
    const state = nextShowState(now(), schedule), next = stateKey(state);
    if (next === key) return;
    key = next;
    const card = nextShowCard(state, officialUrl);
    text.textContent = card.text + ' ';
    link.textContent = card.linkText; link.setAttribute('href', card.href);
    if (card.external) { link.setAttribute('target', '_blank'); link.setAttribute('rel', 'noopener'); }
    else { link.removeAttribute('target'); link.removeAttribute('rel'); }
  }
  function update(program, sec) {
    const visible = cardVisibleAt(program, sec);
    if (visible) render();
    root.hidden = !visible;
  }
  // Keeps the card current without the 3D render loop: one timer set to the next state change.
  // getView() -> [program, sec]. Returns a stop function.
  function track(getView, { setTimer = setTimeout, clearTimer = clearTimeout, doc = root.ownerDocument, slackMs = 1000, maxDelayMs = 6 * 3600000 } = {}) {
    let timer = null, stopped = false;
    function refresh() {
      if (stopped) return;
      if (timer !== null) { clearTimer(timer); timer = null; }
      const [program, sec] = getView();
      update(program, sec);
      const at = nextChangeAt(now(), schedule);
      if (at === null) return;
      const delay = Math.min(Math.max(at.getTime() - now().getTime(), 0) + slackMs, maxDelayMs);
      timer = setTimer(() => { timer = null; refresh(); }, delay);
    }
    const onVisible = () => { if (!doc.hidden) refresh(); };
    doc.addEventListener('visibilitychange', onVisible);
    refresh();
    return function stop() {
      stopped = true;
      if (timer !== null) { clearTimer(timer); timer = null; }
      doc.removeEventListener('visibilitychange', onVisible);
    };
  }
  return { update, track };
}
