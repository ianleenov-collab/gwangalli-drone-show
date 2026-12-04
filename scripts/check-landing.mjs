// Checks for the December schedule data, nextShowState, and the next-show card.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { schedule, nextShowState, nextShowCard, nextChangeAt, programRows, dateLabel, stateKey, NO_TIME_TEXT } from '../src/config/schedule.js';
import copyLanding from '../src/config/copy.landing.js';
import { mountLanding } from '../src/landing/landing.js';
import { copy } from '../src/config/copy.js';
import { createNextShowCard, cardVisibleAt } from '../src/ui/next-show.js';
import { programs, programById } from '../src/show/programs.js';
import * as THREE from 'three';
import { createDrones, createPointMaterial, createPointGeometry, createDroneLight } from '../src/scene/drones.js';
import { evaluateShow, allocFrame } from '../src/show/evaluate.js';
import { show, poseParts } from '../src/config/show.js';
import { meta } from '../src/data/show.js';

let passed = 0, failed = 0;
function check(name, test) {
  try { test(); passed++; console.log('PASS ' + name); }
  catch (error) { failed++; console.error('FAIL ' + name + ': ' + error.message); }
}
const eq = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' != ' + b);
const at = iso => new Date(iso + '+09:00');
const st = iso => nextShowState(at(iso));

check('metadata: title, descriptions and image alt match the requested copy', () => {
  const html = require_index();
  const tags = [...html.matchAll(/<meta\s+[^>]*>/g)].map(m => m[0]);
  const meta = key => tags.find(tag => tag.includes('name="' + key + '"') || tag.includes('property="' + key + '"'))?.match(/content="([^"]*)"/)?.[1];
  const description = '광안리해변, 매주 토요일 19:00·21:00, 무료. 드론 대형 체험과 12월 공연 일정·관람 정보. Parallax 제1회 해커톤 출품작.';
  assert.equal(html.match(/<title>([^<]*)<\/title>/)?.[1], '광안리 M 드론라이트쇼');
  assert.equal(meta('description'), description);
  assert.equal(meta('og:title'), '광안리 M 드론라이트쇼');
  assert.equal(meta('og:description'), description);
  assert.equal(meta('og:image:alt'), '밤바다 위로 도약하는 고래 모양의 드론 대형');
  for (const [key, value] of [['twitter:title', meta('og:title')], ['twitter:description', description], ['twitter:image:alt', meta('og:image:alt')]]) {
    if (meta(key) !== undefined) assert.equal(meta(key), value);
  }
});
check('metadata and screen copy contain no drone count or unofficial label', () => {
  const cards = schedule.map(show => nextShowCard({ kind: 'upcoming', show, session: show.times ? { index: 0 } : null }));
  cards.push(nextShowCard(st('2026-12-05T19:05:00')), nextShowCard(st('2027-01-01T00:00:00')));
  assert.doesNotMatch(require_index() + JSON.stringify([copy, copyLanding, cards]), /1,000|비공식/);
});
check('screen copy, metadata and fallback HTML contain no 10~2월', () => {
  assert.doesNotMatch(require_index() + JSON.stringify([copy, copyLanding]), /10~2월/);
});
check('hero facts and viewing information match the requested copy', () => {
  const facts = '광안리해변 · 매주 토요일 19:00, 21:00 · 무료';
  assert.equal(copy.hero.facts, facts);
  assert.equal(require_index().match(/<p class="hero-facts" data-copy="hero.facts">([^<]*)<\/p>/)?.[1], facts);
  assert.equal(copyLanding.check.items.find(item => item.term === '시간').desc, '매주 토요일 19:00, 21:00');
  assert.equal(copyLanding.check.items.find(item => item.term === '진행 여부').desc, '하루 전이나 당일 취소·지연 가능, 공식 누리집 공지');
});
check('NO_TIME_TEXT uses the requested label', () => {
  assert.equal(NO_TIME_TEXT, '시각 안내 없음');
});
check('schedule data: ISO dates, KST times, 12/31 23:50 once', () => {
  assert.equal(schedule.length, 5);
  for (const s of schedule) assert.match(s.date, /^2026-12-\d\d$/);
  assert.deepEqual(schedule[0].times, ['19:00', '21:00']);
  assert.equal(schedule[4].date, '2026-12-31'); assert.deepEqual(schedule[4].times, ['23:50']);
});
check('12/3 20:00 -> upcoming 12/5 19:00', () => {
  const s = st('2026-12-03T20:00:00');
  assert.equal(s.kind, 'upcoming'); assert.equal(s.show.date, '2026-12-05'); assert.equal(s.session.time, '19:00');
});
check('12/5 19:00 and 19:05 -> now; 19:11:59 still now; 19:12 -> 21:00 upcoming', () => {
  assert.equal(st('2026-12-05T19:00:00').kind, 'now');
  assert.equal(st('2026-12-05T19:05:00').kind, 'now');
  assert.equal(st('2026-12-05T19:11:59').kind, 'now');
  const s = st('2026-12-05T19:12:00'); assert.equal(s.kind, 'upcoming'); assert.equal(s.session.time, '21:00');
});
check('12/5 19:20 -> upcoming 21:00 of the same date', () => {
  const s = st('2026-12-05T19:20:00'); assert.equal(s.kind, 'upcoming'); assert.equal(s.show.date, '2026-12-05'); assert.equal(s.session.time, '21:00');
});
check('12/5 21:12 and 12/6 -> next show 12/12 19:00', () => {
  for (const t of ['2026-12-05T21:12:00', '2026-12-06T10:00:00']) {
    const s = st(t); assert.equal(s.show.date, '2026-12-12'); assert.equal(s.session.time, '19:00');
  }
});
check('12/26 21:12 through 12/31 23:49:59 -> upcoming 12/31 23:50', () => {
  for (const t of ['2026-12-26T21:12:00', '2026-12-27T09:00:00', '2026-12-31T00:00:00', '2026-12-31T23:49:59']) {
    const s = st(t); assert.equal(s.kind, 'upcoming'); assert.equal(s.show.date, '2026-12-31'); assert.equal(s.session.time, '23:50');
    assert.equal(nextShowCard(s).text, '다음 공연 12/31(목) 23:50 「2027 카운트다운 with 레이저쇼」');
  }
});
check('12/31 23:50 through 2027-01-01 00:01:59 -> now', () => {
  for (const t of ['2026-12-31T23:50:00', '2026-12-31T23:59:59', '2027-01-01T00:00:00', '2027-01-01T00:01:59']) {
    const s = st(t); assert.equal(s.kind, 'now'); assert.equal(s.show.date, '2026-12-31'); assert.equal(s.session.time, '23:50');
  }
});
check('2027-01-01 00:02 -> after; card points to the official site', () => {
  const s = st('2027-01-01T00:02:00'); assert.equal(s.kind, 'after'); assert.equal(s.show, null);
  const c = nextShowCard(s, copyLanding.visit.linkHref);
  assert.equal(c.href, copyLanding.visit.linkHref); assert.ok(c.external); assert.ok(c.text.includes('1월'));
});
check('card text for upcoming, mid-date, and now', () => {
  assert.equal(nextShowCard(st('2026-12-03T20:00:00')).text, '다음 공연 12/5(토) 19:00·21:00 「푸른 심해의 비밀 with 레이저쇼」');
  assert.equal(nextShowCard(st('2026-12-05T19:20:00')).text, '다음 공연 12/5(토) 21:00 「푸른 심해의 비밀 with 레이저쇼」');
  assert.equal(nextShowCard(st('2026-12-05T19:05:00')).text, '지금 공연 시간입니다 · 광안리해변');
  assert.equal(nextShowCard(st('2026-12-05T19:05:00')).href, '#landing');
});
check('Korea-time handling does not depend on the machine time zone', () => {
  const code = `import { nextShowState, dateLabel } from './src/config/schedule.js';
    const s = nextShowState(new Date('2026-12-05T10:05:00Z')); // 19:05 KST
    const u = nextShowState(new Date('2026-12-05T10:20:00Z'));
    console.log(JSON.stringify([s.kind, u.kind, u.session.time, dateLabel('2026-12-05')]));`;
  const results = ['UTC', 'America/Los_Angeles', 'Asia/Seoul', 'Pacific/Auckland'].map(TZ => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: new URL('..', import.meta.url), env: { ...process.env, TZ }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr); return r.stdout.trim();
  });
  assert.deepEqual(new Set(results).size, 1);
  assert.equal(results[0], JSON.stringify(['now', 'upcoming', '21:00', '12/5(토)']));
});
const chg = iso => { const d = nextChangeAt(at(iso)); return d && d.toISOString(); };
const kst = iso => at(iso).toISOString();
check('nextChangeAt: 12/3 20:00 -> 12/5 19:00; 19:05 -> 19:12; 19:20 -> 21:00', () => {
  assert.equal(chg('2026-12-03T20:00:00'), kst('2026-12-05T19:00:00'));
  assert.equal(chg('2026-12-05T19:00:00'), kst('2026-12-05T19:12:00'));
  assert.equal(chg('2026-12-05T19:05:00'), kst('2026-12-05T19:12:00'));
  assert.equal(chg('2026-12-05T19:20:00'), kst('2026-12-05T21:00:00'));
  assert.equal(chg('2026-12-05T21:12:00'), kst('2026-12-12T19:00:00'));
});
check('nextChangeAt: 12/31 starts at 23:50 and ends at 2027-01-01 00:02; none after', () => {
  assert.equal(chg('2026-12-26T21:12:00'), kst('2026-12-31T23:50:00'));
  assert.equal(chg('2026-12-31T12:00:00'), kst('2026-12-31T23:50:00'));
  assert.equal(chg('2026-12-26T21:05:00'), kst('2026-12-26T21:12:00'));
  for (const t of ['2026-12-31T23:50:00', '2027-01-01T00:01:59']) assert.equal(chg(t), kst('2027-01-01T00:02:00'));
  assert.equal(nextChangeAt(at('2027-01-01T00:02:00')), null);
  assert.equal(nextChangeAt(at('2027-03-01T00:00:00')), null);
});
check('nextChangeAt: state differs right at it and is the same one ms before, over the whole month', () => {
  for (let t = at('2026-12-01T00:00:00').getTime(); t < at('2027-01-01T01:00:00').getTime(); t += 7 * 60000 + 13000) {
    const c = nextChangeAt(t); const a = stateKey(nextShowState(t));
    if (c === null) { assert.equal(nextShowState(t).kind, 'after'); continue; }
    assert.ok(c.getTime() > t);
    assert.equal(stateKey(nextShowState(c.getTime() - 1)), a);
    assert.notEqual(stateKey(nextShowState(c.getTime())), a);
  }
});
check('nextChangeAt does not depend on the machine time zone', () => {
  const code = `import { nextChangeAt } from './src/config/schedule.js';
    console.log(JSON.stringify(['2026-12-03T11:00:00Z','2026-12-05T10:05:00Z','2026-12-31T05:00:00Z','2027-01-01T00:00:00Z'].map(s => { const d = nextChangeAt(new Date(s)); return d && d.toISOString(); })));`;
  const results = ['UTC', 'America/Los_Angeles', 'Asia/Seoul', 'Pacific/Auckland'].map(TZ => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: new URL('..', import.meta.url), env: { ...process.env, TZ }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr); return r.stdout.trim();
  });
  assert.equal(new Set(results).size, 1);
  assert.equal(results[0], JSON.stringify(['2026-12-05T10:00:00.000Z', '2026-12-05T10:12:00.000Z', '2026-12-31T14:50:00.000Z', null]));
});
check('card wiring: timer switches upcoming -> now -> upcoming -> after without any render call', () => {
  const mk = tag => ({ tag, children: [], attrs: {}, textContent: '', className: '',
    appendChild(c) { this.children.push(c); }, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } });
  const listeners = [];
  const doc = { hidden: false, createElement: mk, addEventListener: (n, f) => listeners.push([n, f]), removeEventListener: (n, f) => { const i = listeners.findIndex(l => l[1] === f); if (i >= 0) listeners.splice(i, 1); } };
  const root = mk('p'); root.ownerDocument = doc;
  let clockMs = at('2026-12-05T18:59:00').getTime(); const timers = new Map(); let nextId = 1, cleared = 0;
  const setTimer = (fn, ms) => { const id = nextId++; timers.set(id, { fn, due: clockMs + ms, ms }); return id; };
  const clearTimer = id => { if (timers.delete(id)) cleared++; };
  const fire = () => { const [id, t] = [...timers].sort((a, b) => a[1].due - b[1].due)[0]; timers.delete(id); clockMs = Math.max(clockMs, t.due); t.fn(); };
  const card = createNextShowCard(root, { schedule, officialUrl: 'https://example.test/', now: () => new Date(clockMs) });
  const p = programs[0], endSec = p.durationSec;
  let spanWrites = 0, v = '';
  const stop = card.track(() => [p, endSec], { setTimer, clearTimer, doc });
  const span = root.children[0];
  Object.defineProperty(span, 'textContent', { get: () => v, set: x => { spanWrites++; v = x; } });
  assert.equal(timers.size, 1);
  assert.equal(root.hidden, false);
  fire(); assert.equal(clockMs, at('2026-12-05T19:00:01').getTime()); assert.ok(span.textContent.startsWith('지금 공연 시간입니다')); assert.equal(spanWrites, 1);
  fire(); assert.ok(span.textContent.startsWith('다음 공연 12/5(토) 21:00')); assert.equal(spanWrites, 2);
  // visibility change refreshes without text rewrite when the state is unchanged, and keeps exactly one timer
  const vis = listeners.find(l => l[0] === 'visibilitychange')[1];
  clockMs += 60000; vis(); assert.equal(spanWrites, 2); assert.equal(timers.size, 1);
  doc.hidden = true; vis(); assert.equal(timers.size, 1);
  doc.hidden = false; clockMs = at('2026-12-12T19:05:00').getTime(); vis();
  assert.ok(span.textContent.startsWith('지금 공연 시간입니다')); assert.equal(timers.size, 1);
  // long delays are capped
  clockMs = at('2026-12-06T10:00:00').getTime(); vis();
  assert.equal([...timers.values()][0].ms, 6 * 3600000);
  // after the last session nothing is scheduled
  clockMs = at('2027-01-01T00:02:00').getTime(); vis();
  assert.equal(timers.size, 0); assert.ok(span.textContent.includes('끝났습니다'));
  stop(); assert.equal(listeners.length, 0);
});
check('table rows and card come from the same schedule data', () => {
  assert.deepEqual(copyLanding.program.rows, programRows(schedule));
  assert.equal(copyLanding.program.rows.length, schedule.length);
  assert.deepEqual(copyLanding.program.rows[0], ['12/5(토)', schedule[0].title, '19:00, 21:00']);
  assert.deepEqual(copyLanding.program.rows[2], ['12/19(토)', '호빵맨의 겨울빵학 in 광안리 with 레이저쇼', '19:00, 21:00']);
  assert.deepEqual(copyLanding.program.rows[4], ['12/31(목)', '2027 카운트다운 with 레이저쇼', '23:50']);
  for (const s of schedule) assert.ok(nextShowCard({ kind: 'upcoming', show: s, session: s.times ? { index: 0 } : null }).text.includes(s.title));
});
check('landing: December dates and program titles keep their text with poster highlights', () => {
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const mk = tag => ({ tag, children: [], attrs: {},
    classList: { add() {} },
    querySelectorAll() { return []; },
    get textContent() { return this.children.map(child => child.textContent).join(''); },
    set textContent(value) { this.children = [{ textContent: value }]; },
    appendChild(child) { this.children.push(child); },
    setAttribute(key, value) { this.attrs[key] = value; },
  });
  globalThis.document = { createElement: mk, createTextNode: text => ({ textContent: text }) };
  globalThis.window = { matchMedia: () => ({ matches: true }) };
  try {
    const root = mk('div');
    mountLanding(root, copyLanding);
    const table = root.children[1].children[0].children[1].children[0];
    assert.equal(table.attrs.class, 'landing__table landing__table--program');
    const rows = table.children[2].children;
    assert.equal(rows.length, 5);
    const laserDates = ['2026-12-05', '2026-12-19', '2026-12-31'];
    const plainDates = ['2026-12-12', '2026-12-26'];
    assert.deepEqual(schedule.map(show => show.date).sort(), [...laserDates, ...plainDates].sort());
    for (const [index, row] of copyLanding.program.rows.entries()) {
      const [date, cell, time] = rows[index].children;
      const special = schedule[index].date === '2026-12-31';
      const days = date.children.filter(child => child.attrs?.class?.split(' ').includes('landing__day'));
      assert.equal(date.tag, 'td');
      assert.equal(date.attrs.class, 'landing__date');
      assert.equal(date.attrs['data-label'], copyLanding.program.columns[0]);
      assert.equal(date.textContent, row[0]);
      assert.equal(days.length, 1);
      assert.equal(days[0].tag, 'span');
      assert.equal(days[0].textContent, special ? '(목)' : '(토)');
      assert.equal(days[0].attrs.class, special ? 'landing__day landing__day--special' : 'landing__day');
      assert.equal(date.children[0].tag, undefined);
      assert.equal(date.children[0].textContent, row[0].slice(0, row[0].indexOf('(')));
      assert.equal(time.textContent, row[2]);
      const titles = cell.children.filter(child => child.attrs?.class === 'landing__special');
      assert.equal(titles.length, special ? 1 : 0);
      for (const title of titles) {
        assert.equal(title.tag, 'span');
        assert.equal(title.textContent, '2027 카운트다운');
      }
      const spans = cell.children.filter(child => child.attrs?.class === 'landing__laser');
      assert.equal(cell.tag, 'td');
      assert.equal(cell.attrs.class, 'landing__prog');
      assert.equal(cell.attrs['data-label'], copyLanding.program.columns[1]);
      assert.equal(cell.textContent, schedule[index].title);
      assert.equal(cell.textContent, row[1]);
      assert.equal(spans.length, laserDates.includes(schedule[index].date) ? 1 : 0);
      for (const span of spans) {
        assert.equal(span.tag, 'span');
        assert.equal(span.textContent, '레이저쇼');
      }
      for (const child of cell.children.filter(child => !spans.includes(child) && !titles.includes(child))) assert.equal(child.tag, undefined);
    }
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else delete globalThis.window;
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else delete globalThis.document;
  }
});
check('landing: laser styling changes only color and weight 700 with no italic, background or border', () => {
  const css = readFileSync(new URL('../src/landing/landing.css', import.meta.url), 'utf8');
  const tokens = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');
  assert.equal(css.match(/\.landing__laser\s*\{([^}]*)\}/)?.[1].trim().replace(/\r\n/g, '\n'), 'color: var(--color-laser, #5CE1E6);\n  font-weight: 700;');
  assert.match(tokens, /--color-laser: #5CE1E6;/);
});
check('landing: poster colors and weights apply before all viewport rules', () => {
  const css = readFileSync(new URL('../src/landing/landing.css', import.meta.url), 'utf8');
  const tokens = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');
  const shared = css.split('@media')[0];
  const rules = [
    ['.landing__table--program .landing__date', 'font-weight: 700;'],
    ['.landing__table--program .landing__prog', 'font-weight: 600;'],
    ['.landing__day', 'color: var(--color-day, #F8E028);'],
    ['.landing__day--special', 'color: var(--color-special, #F89800);'],
    ['.landing__special', 'color: var(--color-special, #F89800); font-weight: 700;'],
  ];
  for (const [selector, declarations] of rules) {
    const blocks = css.split(selector + ' {').slice(1).map(part => part.split('}')[0].trim().replace(/\s+/g, ' '));
    assert.ok(shared.includes(selector + ' {'));
    assert.equal(blocks[0], declarations);
    for (const block of blocks.slice(1)) assert.doesNotMatch(block, /color:|font-weight:|font:/);
  }
  assert.match(tokens, /--color-day: #F8E028;/);
  assert.match(tokens, /--color-special: #F89800;/);
});
check('footer: notice and sources contain the requested copy in two groups', () => {
  assert.deepEqual(Object.keys(copyLanding.footer), ['notice', 'sources']);
  assert.deepEqual(copyLanding.footer.notice, [
    'Parallax 제1회 해커톤 출품작입니다. 공식 페이지가 아니며, 체험 장면은 직접 만들었습니다.',
  ]);
  const lines = copyLanding.footer.sources.map(line => line.map(item => typeof item === 'string' ? item : item.text).join(''));
  assert.deepEqual(lines, [
    '출처: 광안리 M 드론라이트쇼 공식 누리집',
    '오픈소스: three.js (MIT) · Pretendard (SIL OFL)',
  ]);
  assert.doesNotMatch(JSON.stringify(copyLanding), /1,000대|사용한 것/);
});
check('footer: official source and both open-source licenses have links', () => {
  const links = copyLanding.footer.sources.flat().filter(item => typeof item !== 'string');
  assert.deepEqual(links.map(item => item.href), [
    'https://www.gwangallimdrone.co.kr/',
    'https://github.com/mrdoob/three.js/blob/dev/LICENSE',
    'https://github.com/orioncactus/pretendard/blob/main/LICENSE',
  ]);
});
check('footer: 부산시 안내 is absent from screen copy', () => {
  assert.doesNotMatch(JSON.stringify(copyLanding), /busan\.go\.kr|부산시 안내/);
});
check('landing: both table notes are removed and the official visit link stays', () => {
  assert.equal('note' in copyLanding.program, false);
  assert.equal('note' in copyLanding.check, false);
  const js = readFileSync(new URL('../src/landing/landing.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/landing/landing.css', import.meta.url), 'utf8');
  assert.doesNotMatch(js, /pg\.note|copy\.check\.note|landing__note|copy\.footer\.slice/);
  assert.doesNotMatch(css, /landing__note/);
  assert.equal(copyLanding.visit.linkText, '광안리 M 드론라이트쇼 공식 누리집 ↗');
  assert.equal(copyLanding.visit.linkHref, 'https://www.gwangallimdrone.co.kr/');
});
check('landing: desktop tables keep content width and the inner has a width limit', () => {
  const css = readFileSync(new URL('../src/landing/landing.css', import.meta.url), 'utf8');
  const desktop = css.split('@media (min-width: 1100px) {')[1]?.split('@media')[0];
  assert.ok(desktop);
  assert.doesNotMatch(desktop, /\.landing__table\s*\{[^}]*width:\s*100%/);
  assert.match(desktop, /\.landing__inner\s*\{[^}]*max-width:\s*1200px/);
});
check('hero: lead matches the requested text in both copy and fallback HTML', () => {
  const lead = '드론마다 자기 자리로 옮겨 가며 그림이 바뀝니다.\n화면을 누르면 바람이 불고, 밀린 드론은 제자리로 돌아옵니다.';
  assert.equal(copy.hero.lead, lead);
  const html = require_index();
  assert.equal(html.match(/<p class="hero-lead" data-copy="hero.lead">([\s\S]*?)<\/p>/)?.[1], lead.replace('\n', '<br>'));
  const css = readFileSync(new URL('../src/styles/experience.css', import.meta.url), 'utf8');
  assert.match(css, /\.hero-lead\s*\{[^}]*white-space: pre-line/);
});
check('hero: show buttons are filled with a decorative play mark; dock button rules stay unchanged', () => {
  const css = readFileSync(new URL('../src/styles/experience.css', import.meta.url), 'utf8');
  assert.match(css, /#experience \.hero-shows button[^{}]*\{[^}]*background: var\(--color-led-warm\)/);
  assert.match(css, /#experience \.hero-shows button::before\s*\{\s*content: "▶";\s*content: "▶" \/ "";/);
  assert.ok(css.includes("#experience button { pointer-events: auto; cursor: pointer; min-height: var(--tap); min-width: var(--tap); padding: 0 .625rem; font: inherit; font-size: var(--size-small); color: var(--color-text); background: var(--color-scrim); border: 0; border-radius: 0; white-space: nowrap; }"));
  assert.ok(css.includes("#experience button[aria-pressed='true'] { color: var(--color-led-warm); box-shadow: inset 0 -2px var(--color-led-warm); }"));
});
check('hero: defensive tags, notes, keys and unused CSS are removed', () => {
  assert.equal('tag' in copy.hero, false);
  assert.equal('showNote' in copy.hero, false);
  const html = require_index();
  const hero = html.match(/<div class="hero" id="hero">([\s\S]*?)<p class="hero-line"/)?.[1];
  assert.ok(hero);
  assert.doesNotMatch(hero + JSON.stringify(copy.hero), /비공식|가상|착안/);
  assert.doesNotMatch(html, /hero-tag|hero-note|hero\.tag|hero\.showNote/);
  const css = readFileSync(new URL('../src/styles/experience.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /hero-tag|hero-note/);
});
check('card visible in the last cue, the final 6 s and when ended, for both programs', () => {
  assert.ok(programs.length >= 2);
  for (const p of programs) {
    const last = p.cues[p.cues.length - 1];
    assert.equal(cardVisibleAt(p, 0), false);
    assert.equal(cardVisibleAt(p, last.startSec - 0.01 > p.durationSec - 6 ? p.durationSec - 6 - 0.01 : last.startSec - 0.01), false);
    assert.equal(cardVisibleAt(p, last.startSec), true);
    assert.equal(cardVisibleAt(p, p.durationSec - 6), true);
    assert.equal(cardVisibleAt(p, p.durationSec), true);
  }
});
check('card DOM: status role in page, text changes only when the state changes, hidden before the end', () => {
  const mk = tag => ({ tag, children: [], attrs: {}, textContent: '', writes: 0, className: '',
    appendChild(c) { this.children.push(c); }, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } });
  const root = mk('p'); root.ownerDocument = { createElement: mk };
  let nowDate = at('2026-12-03T20:00:00'), calls = 0;
  const card = createNextShowCard(root, { schedule, officialUrl: 'https://example.test/', now: () => { calls++; return nowDate; } });
  const p = programs[0], last = p.cues[p.cues.length - 1];
  card.update(p, 0); assert.equal(root.hidden, true); assert.equal(calls, 0);
  card.update(p, last.startSec); assert.equal(root.hidden, false);
  const [span, link] = root.children; const first = span.textContent;
  assert.ok(first.startsWith('다음 공연 12/5(토)')); assert.equal(link.attrs.href, '#landing');
  let writes = 0; let value = span.textContent;
  Object.defineProperty(span, 'textContent', { get: () => value, set: v => { writes++; value = v; } });
  card.update(p, p.durationSec); card.update(p, p.durationSec); assert.equal(writes, 0);
  nowDate = at('2027-01-02T00:00:00'); card.update(p, p.durationSec);
  assert.equal(writes, 1); assert.equal(link.attrs.href, 'https://example.test/'); assert.equal(link.attrs.target, '_blank');
  const html = require_index();
  assert.ok(/<p[^>]*id="next-show"[^>]*role="status"[^>]*hidden/.test(html));
});
function require_index() {
  return spawnSync(process.execPath, ['-e', "process.stdout.write(require('fs').readFileSync('index.html','utf8'))"], { cwd: new URL('..', import.meta.url), encoding: 'utf8' }).stdout;
}
check('stateKey differs between sessions', () => {
  assert.notEqual(stateKey(st('2026-12-05T19:05:00')), stateKey(st('2026-12-05T19:20:00')));
});


// ---- R5: drone light ----
const fakeShared = { uMinPx: { value: 1 }, uMaxPx: { value: 9 }, uBeadMinPx: { value: .5 }, uBackgroundMinPx: { value: 1 }, uBackgroundMaxPx: { value: 2 }, uMirrorBright: { value: .1 } };
check('background point material and geometry are unchanged (no DRONE_LIGHT, no new uniforms or attributes)', () => {
  for (const mirror of [false, true]) {
    const m = createPointMaterial(fakeShared, { worldSize: 1, background: true, mirror });
    assert.deepEqual(m.defines, {});
    assert.equal(m.uniforms.uTime, undefined); assert.equal(m.uniforms.uShimmer, undefined);
    assert.ok('uMirror' in m.uniforms && m.uniforms.uMaxPx === fakeShared.uBackgroundMaxPx);
  }
  const g = createPointGeometry(10);
  assert.deepEqual(Object.keys(g.attributes), ['position', 'aColor', 'aBrightness', 'aGain', 'aScale', 'aSpacingA', 'aSpacingB']);
});
check('drone material and geometry use the droneLight option; reduced motion turns shimmer off', () => {
  const scene = new THREE.Scene(), drones = createDrones(scene, {});
  const [points, mirror] = scene.children;
  for (const layer of [points, mirror]) {
    assert.ok('DRONE_LIGHT' in layer.material.defines);
    assert.ok('uTime' in layer.material.uniforms && layer.material.uniforms.uShimmer.value === 1);
    assert.ok(layer.material.vertexShader.includes('#ifdef DRONE_LIGHT') && layer.material.fragmentShader.includes('#ifdef DRONE_LIGHT'));
  }
  assert.ok(points.geometry.attributes.aLight);
  const frame = evaluateShow(programById('countdown'), 45, allocFrame());
  drones.update(frame); assert.equal(points.material.uniforms.uShimmer.value, 1);
  drones.setReducedMotion(true); drones.update(frame); assert.equal(points.material.uniforms.uShimmer.value, 0);
  const calm = createDrones(new THREE.Scene(), {}, { reducedMotion: true }); calm.update(frame);
});
check('per-drone light is seeded, stable, offset within 15%, period 2..5 s', () => {
  const a = createDroneLight(1000), b = createDroneLight(1000);
  assert.deepEqual(a, b);
  let lo = 1, hi = -1;
  for (let i = 0; i < 1000; i++) {
    const off = a[i * 3], period = Math.PI * 2 / a[i * 3 + 1];
    assert.ok(Math.abs(off) <= .15 && period >= 2 - 1e-5 && period <= 5 + 1e-5); lo = Math.min(lo, off); hi = Math.max(hi, off);
  }
  assert.ok(lo < -.1 && hi > .1);
});

// ---- R6: countdown side digits ----
check('countdown: side digit drones are larger during the side countdown, all other drones keep their part size', () => {
  const program = programById('countdown'), parts = meta.parts.P_HOURGLASS;
  const frame = evaluateShow(program, 26.5, allocFrame());
  assert.equal(frame.cue.id, 'countdown');
  assert.ok(show.hourglass.digitSize > 1);
  let digits = 0;
  for (let i = 0; i < meta.count; i++) {
    const spec = poseParts.P_HOURGLASS[parts[i]];
    if (parts[i] === null && meta.sectors[i] !== 'PARK') { eq(frame.scales[i], show.hourglass.digitSize); digits++; }
    else if (parts[i] !== null) eq(frame.scales[i], spec.size);
  }
  assert.equal(digits, 138);
  for (const side of ['LEFT', 'RIGHT']) for (const d of [5, 4, 3, 2, 1]) for (const i of meta.digitMasks[side][d]) eq(frame.scales[i], show.hourglass.digitSize);
  // before the hourglass (P_2026) and in later poses the sizes are untouched
  const early = evaluateShow(program, 18, allocFrame());
  for (let i = 0; i < meta.count; i++) eq(early.scales[i], show.wireframe2026.parts[meta.parts.P_2026[i]]?.size ?? 1);
  const late = evaluateShow(program, 33, allocFrame());
  for (let i = 0; i < meta.count; i++) eq(late.scales[i], 1);
  // 1,000 drones, unchanged
  assert.equal(frame.scales.length, 1000);
});
console.log('Landing checks: ' + passed + ' passed, ' + failed + ' failed');
process.exitCode = failed ? 1 : 0;
