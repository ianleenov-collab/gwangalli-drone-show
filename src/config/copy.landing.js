import { programRows } from './schedule.js';

export default {
  program: {
    title: '2026년 12월 공연',
    columns: ['날짜', '프로그램', '시각'],
    rows: programRows(),
    note: '프로그램: 「광안리 M 드론 x 레이저쇼」 12월 공연 프로그램 안내(12/1 확인). 토요일 시각: 부산시 11월 안내.',
  },
  check: {
    title: '관람 정보',
    columns: ['항목', '내용'],
    items: [
      { term: '시간', desc: '10~2월 매주 토요일 19:00, 21:00' },
      { term: '길이', desc: '1회 약 12분' },
      { term: '요금', desc: '무료' },
      { term: '장소', desc: '광안리해변' },
      { term: '진행 여부', desc: '당일 공식 누리집 공지' },
    ],
    note: '시간·길이·요금·장소: 부산시 11월 안내.',
  },
  visit: {
    linkText: '광안리 M 드론라이트쇼 공식 누리집 ↗',
    linkHref: 'https://www.gwangallimdrone.co.kr/',
  },
  footer: [
      '이 페이지는 Parallax 제1회 해커톤 출품작입니다. 수영구와 공연 운영사의 공식 페이지가 아닙니다.',
      '위쪽 체험은 자체 구성한 가상 장면이며 실제 공연 연출과 다릅니다. 체험 속 1,000대는 설정 값입니다.',
      [
        '출처: 광안리 M 드론라이트쇼 공식 누리집 12월 공연 프로그램 안내 / 부산시 광안리 M 드론라이트쇼 안내 2026-11-11 (',
        { text: '부산시 안내', href: 'https://www.busan.go.kr/eng/bsnews01/1763224' },
        ')',
      ],
      [
        '사용한 것: three.js (MIT), Pretendard (SIL OFL) · 라이선스 전문: ',
        { text: 'three.js', href: '/licenses/three.js-MIT.txt' },
        ' / ',
        { text: 'Pretendard', href: '/licenses/Pretendard-OFL.txt' },
      ],
      '만든 사람: (이름)',
      '확인 일자: 2026-12-02',
  ],
};
