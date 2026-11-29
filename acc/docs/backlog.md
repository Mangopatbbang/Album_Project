# 📋 백로그

> 기준 **2026-11-21** · 미룬 작업을 전부 모은 단일 문서 (모든 상태는 코드·DB로 확인한 값)
> 접힌 항목(▶)은 클릭하면 펼쳐져요.

&nbsp;

## ⭐ 지금 할 일 TOP 5

1. 🐞 **B2. 로그인 무한 로딩** — 수정 완료 (미배포), 배포 후 지켜보기
2. 🐞 **B1. 검색 후 앨범 모달이 다르게 열림** — 검색 관련 확실(데이터 17/17), 세부 원인 조사 중
3. 🔴 **S2. 쓰기 API 레이트 리밋** — 46개 중 5개만 적용
4. 🟠 **P1·P2. 이메일 인증 · 회원가입 제한** — Supabase 대시보드에서 직접
5. 🟡 **Q1. ESLint 위반 103건** 정리

&nbsp;

| 구분 | 개수 |
|:--|:--:|
| 🐞 조사 중인 버그 | 2 |
| 🔴 보안·안정성 | 2 |
| 🟠 공개 전환 직전 필수 | 3 |
| 🟡 지금 할 수 있는 개선 | 24 |
| ⏳ 조건 대기 | 12 + 스케일링 |
| 💭 도입 미결정 | 칭호 · 기획 21 · 고충 3 |
| 👀 배포 후 화면 확인 | 18 |

---

## 🐞 조사 중인 버그

### B1. 검색 후 앨범 카드를 누르면 모달이 다르게 열림
- **증상**: 가끔(노트북 네이버 웨일) 배경이 검게 덮이고 새 창처럼 열림
- **확인된 것**: 이 모습은 `/album/[id]` 단독 페이지(`StandaloneAlbumModal`, 배경 `--bg` 100dvh) → 정상 흐름(인터셉트 모달)이 실패한 것
- **데이터 (album_visits, 최근 120일)**: 실패 흔적 17건 — **17건 모두 검색 직후** (전체 카드 열기 중 검색 직후 비율은 57%) → 검색과 관련 확실
  - 첫 발생 2026-07-25 (전역 오버레이·Edge runtime 도입일), 이후 간헐적으로 11-21까지
- **아직 모르는 것**: 검색 흐름의 어느 지점이 Next 라우터의 인터셉트를 깨는지 (하드 이동 코드 없음, 서버 판정은 검색어와 무관)
- **구분 질문**: 그때 ✕로 닫으면 검색어가 남아 있었나? 남아 있음 = 화면 전환만 잘못됨 / 사라짐 = 페이지 자체가 새로 로드됨
- 관련: E1 (URL 직접 접근 시 배경 검정 — 같은 단독 페이지)

### B2. 로그인 표시가 점 3개 로딩에서 멈춤 (+ 수정 반영 지연)
- **✅ 수정 (2026-11-29)**: 처리 로직은 그대로 두고 콜백 실행만 잠금 밖(다음 tick)으로 이동 + 로그아웃 시 진행 중 프로필 조회 무효화 + `refreshProfile` 완료 시 로딩 해제. 저장 프로필 즉시 표시·토큰 갱신 시 무깜빡임·새 로그인 시만 로딩 등 기존 의도 유지
- **남은 것**: 반영 지연(`"max"`)·강제 로그아웃 범위·수정 권한 불일치는 각각 결정 필요
- **증상**: 우측 상단 닉네임 대신 점 3개 로딩이 계속됨 ("세션 만료" 토스트 없음)
- **원인 구조 (라이브러리 코드로 확인)**: `AuthContext`가 `onAuthStateChange` **async 콜백** 안에서 프로필 DB 조회를 `await`
  - Supabase는 세션 복구 시 **잠금을 쥔 채** `SIGNED_IN`을 알리고 콜백을 기다림 → 콜백의 DB 조회는 같은 잠금(getSession)을 기다림 → **교착, 영원히 로딩**
  - Supabase 공식 경고: "async 콜백은 교착을 일으킬 수 있음 (deprecated)"
  - **가끔인 이유**: 토큰이 만료돼 있으면(1시간) 세션 복구가 네트워크 때문에 느려져 우리 구독이 먼저 걸림 → 노트북 덮었다 열기·오래 둔 탭에서 잘 생김
- **반영 지연 (확인됨)**: 캐시 무효화 45곳이 모두 `revalidateTag(tag, "max")` → 바뀐 직후 첫 화면은 옛 데이터 (Next 16 공식 동작). 모달·음반고 목록은 즉시, 홈·청음감·청음록·청음방이 늦음
- **함께 발견**
  - 401 → 토큰 갱신 실패 시 `AuthSessionWatcher`가 강제 로그아웃(`scope: 'global'` = 모든 기기) — 이번 증상과는 별개지만 위험
  - 앨범 수정 버튼(관리자+입고자) vs 수정 API(관리자 전용) 불일치 (2026-05부터) → 입고자 저장 시 "관리자 권한 필요"

---

## 🔴 보안·안정성

#### S2. 쓰기 API 레이트 리밋 미적용 다수
- 적용됨: `ratings` POST/PATCH/DELETE, `inquiries`·`users` POST (formLimiter)
- **미적용 유저 쓰기**
  - 앨범: `albums` POST(입고), `albums/[id]` DELETE
  - 소셜: `follows` POST/DELETE, `watchlist` POST/DELETE
  - 청음집: `playlists` POST, `playlists/[id]` PATCH
  - 신고: `reports` POST, `reports/album` POST
  - 기록: `listening-logs` POST/PATCH/DELETE
  - 계정: `notifications` PATCH/DELETE, `users` PATCH/DELETE, `users/avatar` POST
- admin 전용은 불필요 · `/api/track`은 페이지뷰마다 호출되므로 일반 리밋 금지 (필요하면 완화 리미터)

#### S3. 문의 내용 길이 제한 없음
- `/api/inquiries` POST — 클라이언트·서버 모두 길이 제한 없음 (리밋·로그인은 적용됨)

---

## 🟠 공개 전환 직전 필수

#### P1. 이메일 인증 켜기
- Supabase → Authentication → Settings → **Enable email confirmations** (직접 설정)

#### P2. 회원가입 제한
- Supabase → Authentication → Settings → **Disable sign-ups** (직접 설정)
- 지금은 누구나 `/signup` 가입 가능 · 대안: 기획 J "초대 코드"

#### P3. 가입 진입점 없음 (고충 I-4)
- 비로그인 유저에게 가입 동선이 눈에 안 띔

---

## 🟡 지금 할 수 있는 개선

### 코드 품질·구조

#### Q1. ESLint 위반 103건 (에러 86 · 경고 17, 27파일)
- 따옴표 이스케이프 50 → 기계적으로 처리 가능
- 훅 규칙 35 (`set-state-in-effect` 18 · `immutability` 9 · `refs` 4 · `preserve-manual-memoization` 3 · `purity` 1) → 동작 영향 검토 필요
- 기타: `exhaustive-deps` 6 · `no-explicit-any` 1 · `no-unused-vars` 1 · 불필요한 `eslint-disable` 10

#### Q2. admin/page.tsx 탭별 분리
- 1,940줄 · 상태 75개
- 탭끼리 공유하는 상태(앨범 목록·신고 건수·통계·activeTab)는 부모로

#### Q3. AlbumModal 보류 구역
- 1~5단계 분리 끝 (2092 → 1488줄)
- 남은 상단·닫기 행 / 내 평점 입력·메모·저장(~590줄)은 닫기·저장 로직과 얽힘 → 그 구역 기능 작업 때 같이
- 계획서: `docs/refactor/album-modal-split.md`

#### Q4. `/api/comments` 정리
- 댓글 기능 비활성(2026-05-29) — GET 호출처 없음, POST는 410 고정

#### Q5. 안 쓰는 추천 API
- `/api/profile/[userId]/recommendations` (2026-05-31, 화면 없음) → 연결 or 삭제 (기획 H)

#### Q6. 빌드 "workspace root" 경고
- 상위 폴더의 마이그레이션용 `package-lock.json` 때문 → `turbopack.root` 지정 or 정리

#### Q7. IA 롤백 메모 정리
- 메모리 `project_ia_rollback`(커밋 `24ffab3`) — 이후 커밋이 많아 실질 롤백 불가

#### Q8. Edge Runtime deprecated 경고
- `app/@modal/(.)album/[id]/page.tsx`의 `runtime = "edge"`
- 2026-07 모바일 모달 무한로딩 해결책이었음 → nodejs로 바꿀 때 모바일 재검증 필요 (지금은 정상 동작)

### 8/29 코드 점검 잔여 (36건 중 5건)

#### R13. ❓ 점수 바 `avg / 7` — 결정 필요
- 청음방 멤버 탭 평균 점수 바가 `(avg / 7) * 100` (최고점은 8)
- 7점 = 꽉 찬 바가 의도면 유지, 실수면 `/ 8`

#### R18. ❓ 좋아요 저장 상태 공유 — 결정 필요
- 트랙 좋아요와 소감 공감이 `savingLike` 하나를 같이 씀 → 한쪽 저장 중엔 다른 쪽도 막힘
- 의도면 비활성 표시 추가, 아니면 상태 분리

#### R14. `as any` 4곳
- `playlist/[id]/page.tsx` 3곳(PostgREST 타입 한계), `api/admin/albums` 1곳 — Q1과 겹침

#### R5. `lib/bio.ts` 이름 ≠ 내용
- 장르 색상 등이 들어 있음 → `genres.ts` 등으로 개명 (import 8곳)

#### R25. `SettingsModal` 이름 ≠ 내용
- 파일·컴포넌트명 정리 (import 2곳)

### 디자인 (`docs/design-system.md`)

- **D1** 음반고 NEW 뱃지가 스톡 흰/검처럼 보임 → 웜톤 칩으로 (`AlbumCard.tsx`)
- **D2** 홈 갑론을박 패널 빈 여백
- **D3** 청음감 섹션이 전부 같은 톤 → 리듬 변화
- **D4** `--text-muted` 대비 약 4.0:1 → WCAG AA(4.5:1) 미달
- **D5** 아이콘 버튼 `aria-label` 부족 (전역 6건, 핵심 모달 0건)
- **D6** (확인 필요) 청음록 섹션 헤더·padding 스타일 혼용
- **D7** 어드민 별칭 NEW 뱃지 `#ffa500` → `--warning` (낮음)

### 기타

- **E1** 앨범 모달 URL 공유 시 배경 검정 → B1과 같은 단독 페이지 모습
- **E2** 미청음 + 취향 기반 정렬 없음 (고충 16)
- **E3** 새 온보딩 투어가 기존 완료자에겐 자동으로 안 뜸 (저장 키 `acs_onboarding_v1` 그대로) → 키 버전업할지 결정
- **E4** Figma Music Player Kit 반입 (fileKey `Hx4JNNp2YSQDXJDcxQNg0g`, 월 6회 쿼터)

---

## ⏳ 조건 대기

### 이벤트 대기

#### ⚠️ 명반전 밀어내기 실사용 QA
- **언제**: 누군가 명반전 12장을 채웠을 때
- 확인: 앨범 선택 → 새 점수 → 확인 → DB 정합성 / 취소 후 재시도 / 네트워크 실패
- 2026-11-21 한줄평 삭제 버그 수정됨 → 한줄평 유지도 확인

### 유저 수

| 항목 | 언제 |
|:--|:--|
| **J-2** 마지막 방문 이후 새 피드 | 멤버 8명+ · 주간 소감 30개+ |
| **J-1** 음반고 카드 등록일 "N일 전" | J-2와 함께 |
| **G-5** 내가 입고한 앨범 목록 | 입고 많이 하는 유저 2명+ |
| **E-4** 내가 공감한 소감 모아보기 | 유저별 공감 50개+ |
| **D-2** 프로필 "X점만 보기" | 유저별 평가 50장+ |
| **B-4** 미청음 빈 결과 전용 안내 | 모든 앨범을 평가한 유저 발생 |
| **H-1** 유저 ID 미니 프로필 팝오버 | 커뮤니티 확장 + 유저 증가 |

<details>
<summary>유저 수 항목 상세</summary>

- **J-2**: localStorage에 마지막 방문 시각 저장 → 청음방/홈에 "N일 전 이후" 뱃지·필터
- **J-1**: 지금은 24시간 NEW 뱃지만 → `created_at` 기반 표시
- **G-5**: 프로필 "내가 추가한 앨범" — `added_by` 필터
- **E-4**: 소감 필터 "내가 공감한 것만" 또는 프로필 탭
- **D-2**: 본인 평가 목록 점수 필터
- **B-4**: 일반 안내는 있음 — 미청음 전용 문구·해제 버튼만 없음 (`AlbumList.tsx` ~719)
- **H-1**: 데스크탑 700ms 호버 / 모바일 탭 → 아바타·닉네임·최근 청음·청음록 링크

</details>

### 요청 대기

- **F-6** 내 평가 데이터 내보내기(CSV/JSON) — 공개 전환 후 요청 시
- **D-1** 점수만 주고 끝나면 한줄평 유도 토스트 — 한줄평 없는 평가가 쌓이면

### 블로커 있는 기능

#### Spotify 좋아요 트랙 → 빠른 평가
- **블로커**: Spotify Extended Quota 심사 (기본 25명 한도)
- 계정 연동 → 좋아요 트랙 → spotify_id 매칭 → 인라인 평가 · 진입은 프로필 SpotifyImportCard · 토큰은 users 테이블에 암호화

#### 계정 비공개 모드
- **언제**: "비공개로 쓰고 싶다"는 유저가 생기면
- `users.is_private` + 프로필 차단·청음인 목록 제외·모달 리뷰 제외 — 백엔드와 UI 동시에

<details>
<summary>📈 스케일링 — 유저·앨범이 늘 때 손볼 기준값 (줄 번호는 기록 시점 기준, 작업 전 grep)</summary>

**멤버 5~6명**
- `validAlbums` 청음감 진입 기준(`stats.ts`, ≥2명) → `max(2, ceil(N×0.5))`
- `getHiddenGems` 진입 기준(`stats.ts`, ≤2) — validAlbums와 함께
- `getUnanimous` 만장일치(`stats.ts`, count≥4) → `totalUsers ≤ 8 ? totalUsers : ceil(N×0.75)`
- 프로필 이견 앨범 `commCount < 2`, 개인 숨은 명반 `commCount ≤ 1`
- AlbumModal 인기 트랙 `count ≥ 2` → 비율 기준, 논쟁도 `< 3명이면 null`

**멤버 10명+**
- 멤버 탭 만장일치·취향충돌 `USERS.map()` 한 줄 나열 → 접기/이모지
- 취향 궁합 쌍 중첩 루프(4명=6쌍, 10명=45쌍) → 상위 N쌍 접기
- `comparison/route.ts` 공통 `≥3장 / commonCount ≥ 5` → 앨범 200개+ 시 `≥10`
- 프로필 비교 상위 3명 + 더보기

**앨범 수 증가**
- `stats.ts` 통합 랭킹 상위 50개 부족
- `api/ratings` 명반전 최대 12장 정책 재검토

**UI 레이아웃 (멤버 증가)**
- 멤버 그리드 `grid-cols-2` 고정 → 10명+ 재설계
- AlbumModal 멤버 평점 USERS 전체 순회 → 20명이면 과다
- ComparisonSection 상위 3명 제한 + 더보기
- 랭킹 "멤버 전체 vs 상위 N명" 개념 분리

**언제든 (낮음)**
- `lib/bio.ts` 배지 조건(`topArtistCount ≥ 3`, `eightCount ≥ 3/10`) 재검토
- 프로필 아티스트 추천 `count ≥ 3` (유저 수 무관, 현행 유지 가능)

</details>

---

## 💭 도입 미결정

- **칭호 시스템** — 기획 완료, 도입 보류 (컨셉 적합성 판단 필요) · 메모리 `project_title_system_plan`
- **고충 29** 오래 쓴 유저의 홈 경험 빈약 — 기획 보류
- **고충 B-2** 인연 카드에서 바로 위시리스트 추가 — 기획 보류 (지금은 모달 경유)
- **고충 B-6** "평가하기" 레이블 맥락 — 현상 유지 (B-2와 연동)

<details>
<summary>기능 기획안 21개 상태 (상세: 메모리 project_feature_planning · 원래 27개 중 6개는 내용 불명)</summary>

**❌ 미구현 (6)**
- C 연간 청음 목표 · J 초대 코드 · 검색7 무드/컨텍스트 태그 · 검색8 청음감 정렬 고도화 · 아카이빙1 개인 모드 · 아카이빙9 개인 모드 대시보드

**🟡 부분·대체·백엔드만 (8)**
- D 연말 Wrapped (admin 테스트 중)
- H 취향 추천 (API만) · 검색6 능동형 추천 (=H)
- I 앨범 추가 요청 (게시판으로 대체)
- 검색2 고급 필터 (search·genre·score URL 동기화만)
- 검색3 Wrapped 탐색판 (=D) · 아카이빙7 연간 회고 (=Wrapped)
- 아카이빙2 속마음 기록 (메모 입력만, 모아보기 없음)

**✅ 구현 (2)**
- B 소감 좋아요 확장 · 검색5 아티스트 디스코그래피 (ArtistModal)

**🗑 구현 후 삭제·비활성 (5)**
- A 소감 댓글 (비활성) · G 장문 청음일기 · 검색1 청음일기 · 아카이빙3 청음 다이어리 · 아카이빙5 청음 연대기

</details>

---

## 👀 배포 후 화면 확인 (2026-11-21 배포분)

> 데스크탑·모바일 모두 · Next 16.4 업그레이드 포함이라 전반적으로 한 번 둘러보기
> AlbumModal 상세 체크리스트: `docs/refactor/album-modal-split.md`

**입고·가입·문의**
- [ ] 앨범 입고 — Spotify 검색
- [ ] 신규 가입
- [ ] 게시판 문의 작성 (로그인 상태)
- [ ] 입고 모달·아티스트 모달 Spotify 아이콘

**홈·탐색**
- [ ] 홈 갑론을박 카드 뒤집기 → 나중에 들을 앨범
- [ ] 옛 주소 `/reviews`·`/members`·`/themes` → 해당 탭
- [ ] 프로필 청음집 링크 → 청음감 컬렉션 탭
- [ ] 온보딩 투어 (··· 메뉴 → 튜토리얼 다시 보기, 로그인·비로그인 각각)

**앨범 모달**
- [ ] 트랙 하트·펼치기·인기 트랙
- [ ] 멤버 소감 공감·더보기·전체 평점 바텀시트
- [ ] 평점 이력·청음 횟수
- [ ] 정보 오류 신고
- [ ] "소감 보기" → 그 앨범 소감만
- [ ] 명반전 밀어내기 → 밀려난 앨범 한줄평 유지 (기회 있을 때)

**알림·통계·기타**
- [ ] PC 헤더 댓글 알림 💬 문구
- [ ] 평가 변경 후 청음방 멤버 통계 갱신
- [ ] 다른 멤버 프로필에서 좋아하는 곡 열림
- [ ] 어드민 아티스트 탭 별칭 추가

---

<details>
<summary>✅ 정리됨 · 현상 유지 (기록용)</summary>

**해결 확인**
- **Next.js 보안 취약점** → 16.2.1에서 16.4.6으로 (2026-11-21, `npm audit` 0건)
  - 16.2.1에 critical 6건(인증 없는 RCE 5: 이미지 최적화 AVIF/SVG·Windows 호스팅·`use cache`·`next/og` + Server Components DoS)·high·moderate 다수 — 16.2.x 패치로는 RCE 미해결이라 마이너 업그레이드
  - 간접 high 5(nanoid·postcss·sharp·source-map-js·ws)도 해소
  - 16.3+ 변경 확인: Partial Prefetching은 cacheComponents 전용(미사용) · agentRules 기본 ON → `next dev`가 AGENTS.md 관리 블록 갱신(나머지 보존)
  - 빌드·주요 페이지 11개·API 스모크 테스트 통과
- **마이그레이션 데이터 오염** (spotify_id 중복 9쌍, 2026-04) → DB 조회 중복 0건
- **비로그인 → 로그인 유도 UI 통일** (useBlockedAction) — 고충 I-1·I-2 포함
- 온보딩 투어 재작성 · 공개 폼 리밋 · Spotify 인라인 SVG 교체 · 옛 라우트 정리 · 죽은 코드 제거 (2026-11-21)
- 고충 31·H-1 홈 최근 피드 더보기 → 홈 피드 자체가 2026-07 IA 개편으로 없어져 해당 없음

**현상 유지로 결정된 고충** (페르소나 QA)
- B-3 카드 내 평가 여부 강조 · D-3 청음감 진입 기준 · D-4 캘린더 점수 수정 이력 · D-5 빈 소셜 섹션
- J-3 청음평 한 주치 초과 · J-4 모달 닫은 후 스크롤 · J-5 연속 평가 마찰
- I-3 비로그인 오늘의 인연 필터 · I-5 비로그인 전 페이지 접근
- F-1 캘린더 날짜 이동 · E-1 공감 전달 여부 · E-5 타 프로필 공통 청음 수

</details>

<details>
<summary>📚 출처</summary>

| 출처 | 반영 위치 |
|:--|:--|
| 메모리 `project_backlog` | 보안 S2 · 공개 전환 P1·P2 · 조건 대기 (→ 이 문서로 이전) |
| 메모리 `project_scaling_reminder` | 스케일링 전체 (→ 이 문서로 이전) |
| 메모리 `project_feature_planning` | 기획 21개 상태 (상세 기획은 메모리 유지) |
| 메모리 `project_title_system_plan` | 칭호 시스템 |
| 메모리 `project_personas` | P3 · E2 · 보류 고충 · 현상 유지 |
| 메모리 `project_current_status` | Q2 · Q3 · 배포 후 확인 |
| 2026-08-29 전체 코드 점검 (10-11 세션 기록) | R5 · R13 · R14 · R18 · R25 |
| 메모리 `reference_figma_music_player_kit` · `project_ia_rollback` | E4 · Q7 |
| `docs/design-system.md` 미해결 이슈 | D1~D7 |
| `docs/changelog-service.md` 기술 부채 | E1 |
| 2026-11-21 점검 (audit·ESLint·리밋 실측·DB·Next 업그레이드·버그 검토) | B1 · B2 · S2 · S3 · Q1 · Q4~Q6 · Q8 · E3 · 해결 내역 |

</details>
