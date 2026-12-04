// December programme data: one source for the landing table and the next-show card.
// date: ISO date in Korea time; times: session start times in Korea time (+09:00), or null when the page says none is announced.
export const KST_OFFSET = '+09:00';
export const SESSION_MINUTES = 12; // the page states "1회 약 12분"
export const PLACE = '광안리해변';
export const NO_TIME_TEXT = '시각 안내 없음';
export const schedule = Object.freeze([
  { date: '2026-12-05', times: ['19:00', '21:00'], title: '푸른 심해의 비밀 with 레이저쇼', place: PLACE },
  { date: '2026-12-12', times: ['19:00', '21:00'], title: '얼음왕국: 사라진 태양', place: PLACE },
  { date: '2026-12-19', times: ['19:00', '21:00'], title: '호빵맨의 겨울빵학 in 광안리 with 레이저쇼', place: PLACE },
  { date: '2026-12-26', times: ['19:00', '21:00'], title: '산타와 친구들, 미션 클리어!', place: PLACE },
  { date: '2026-12-31', times: ['23:50'], title: '2027 카운트다운 with 레이저쇼', place: PLACE },
].map(s => Object.freeze(s)));

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
// '2026-12-05' -> '12/5(토)'; the weekday comes from the calendar date, not from the machine time zone.
export function dateLabel(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${m}/${d}(${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`;
}
export const timesLabel = (times, sep = ', ') => (times ? times.join(sep) : NO_TIME_TEXT);
export const startMs = (date, time) => Date.parse(`${date}T${time}:00${KST_OFFSET}`);
const dayEndMs = date => Date.parse(`${date}T00:00:00${KST_OFFSET}`) + 86400000;

// Table rows [date, programme, time] built from the same data the card uses.
export const programRows = (list = schedule) => list.map(s => [dateLabel(s.date), s.title, timesLabel(s.times)]);

// kind: 'upcoming' (before a session starts), 'now' (start .. start + 12 min), 'after' (past the last December date).
// A show without fixed times stays 'upcoming' (session null) through its Korea-time date.
export function nextShowState(now, list = schedule) {
  const t = now instanceof Date ? now.getTime() : Number(now);
  const span = SESSION_MINUTES * 60000;
  for (const show of list) {
    if (!show.times) {
      if (t < dayEndMs(show.date)) return { kind: 'upcoming', show, session: null };
      continue;
    }
    for (let i = 0; i < show.times.length; i++) {
      const start = startMs(show.date, show.times[i]);
      const session = { index: i, time: show.times[i], startMs: start, endMs: start + span };
      if (t < start) return { kind: 'upcoming', show, session };
      if (t < start + span) return { kind: 'now', show, session };
    }
  }
  return { kind: 'after', show: null, session: null };
}

// Earliest instant after `now` at which nextShowState gives a different result: a session start, start + 12 min,
// or the end of the Korea-time date of a show without times. null when nothing changes any more.
export function nextChangeAt(now, list = schedule) {
  const t = now instanceof Date ? now.getTime() : Number(now);
  const span = SESSION_MINUTES * 60000;
  let best = null;
  const consider = ms => { if (ms > t && (best === null || ms < best)) best = ms; };
  for (const show of list) {
    if (!show.times) { consider(dayEndMs(show.date)); continue; }
    for (const time of show.times) { const start = startMs(show.date, time); consider(start); consider(start + span); }
  }
  return best === null ? null : new Date(best);
}

export function stateKey(state) {
  return state.kind + '|' + (state.show ? state.show.date : '') + '|' + (state.session ? state.session.time : '');
}

// Card text and link target; the link points at #landing except after December, where it is the official site.
export function nextShowCard(state, officialUrl) {
  if (state.kind === 'after') {
    return { text: '12월 공연이 끝났습니다. 1월 일정은 공식 누리집에서 확인하세요.', linkText: '공식 누리집 ↗', href: officialUrl, external: true };
  }
  const { show, session } = state;
  if (state.kind === 'now') {
    return { text: `지금 공연 시간입니다 · ${show.place}`, linkText: '공연 정보 ↓', href: '#landing', external: false };
  }
  const when = session ? show.times.slice(session.index).join('·') : NO_TIME_TEXT;
  return { text: `다음 공연 ${dateLabel(show.date)} ${when} 「${show.title}」`, linkText: '공연 정보 ↓', href: '#landing', external: false };
}
