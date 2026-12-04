import { programRows } from './schedule.js';

export default {
  program: {
    title: '2026년 12월 공연',
    columns: ['날짜', '프로그램', '시각'],
    rows: programRows(),
  },
  check: {
    title: '관람 정보',
    columns: ['항목', '내용'],
    items: [
      { term: '시간', desc: '매주 토요일 19:00, 21:00' },
      { term: '길이', desc: '1회 약 12분' },
      { term: '요금', desc: '무료' },
      { term: '장소', desc: '광안리해변' },
      { term: '진행 여부', desc: '하루 전이나 당일 취소·지연 가능, 공식 누리집 공지' },
    ],
  },
  visit: {
    linkText: '광안리 M 드론라이트쇼 공식 누리집 ↗',
    linkHref: 'https://www.gwangallimdrone.co.kr/',
  },
  footer: {
    notice: [
      'Parallax 제1회 해커톤 출품작입니다. 공식 페이지가 아니며, 체험 장면은 직접 만들었습니다.',
    ],
    sources: [
      [
        '출처: ',
        { text: '광안리 M 드론라이트쇼 공식 누리집', href: 'https://www.gwangallimdrone.co.kr/' },
        ' · ',
        { text: '부산시 안내', href: 'https://www.busan.go.kr/eng/bsnews01/1763224' },
      ],
      [
        '오픈소스: ',
        { text: 'three.js (MIT)', href: 'https://github.com/mrdoob/three.js/blob/dev/LICENSE' },
        ' · ',
        { text: 'Pretendard (SIL OFL)', href: 'https://github.com/orioncactus/pretendard/blob/main/LICENSE' },
      ],
    ],
  },
};
