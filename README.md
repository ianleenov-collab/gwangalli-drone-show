# 광안리 M 드론라이트쇼

광안리 M 드론라이트쇼를 소개하는 한 페이지 사이트입니다. Parallax 제1회 해커톤(랜딩톤) 출품작이며, 공식 페이지가 아닙니다.

- 사이트: https://gwangalli-drone-show.vercel.app/
- 내용: 드론 대형 체험(2027 카운트다운, 심해), 12월 공연 일정, 관람 정보
- 제작 도구: Claude Code, Codex

## 화면

첫 화면(PC)

![첫 화면](docs/screenshots/01_pc_first_screen.jpg)

심해 쇼의 고래 대형

![고래 대형](docs/screenshots/02_whale.jpg)

물고기 떼가 고래로 바뀌는 과정

![물고기 떼에서 고래로](docs/screenshots/03_fish_to_whale.jpg)

화면을 눌렀을 때: 누르기 전 → 0.4초 → 1.5초 → 4초

![바람](docs/screenshots/04_wind.jpg)

휴대폰: 첫 화면, 재생 중, 12월 공연 일정

![휴대폰 화면](docs/screenshots/05_phone.jpg)

## 실행

```
npm install
npm run dev     # 개발 서버
npm run check   # 검사
npm run build   # 배포용 빌드
```

## 폴더

- src/show: 쇼 구성(장면 순서·이동·조명)
- src/data: 대형 좌표 데이터
- src/scene, src/camera: 3D 장면과 카메라
- src/landing: 공연 일정·관람 정보
- src/config: 화면 문구와 설정
- scripts: 대형 생성과 검사

## 출처·오픈소스

- 공연 정보: 광안리 M 드론라이트쇼 공식 누리집, 부산시 안내
- three.js (MIT), Pretendard (SIL OFL). 라이선스 전문은 public/licenses
