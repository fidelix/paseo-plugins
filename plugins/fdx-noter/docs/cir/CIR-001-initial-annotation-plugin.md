# CIR-001: 인용 칩과 하이라이트 기능 최초 구현

## 의도

사용자가 에이전트 답변에서 원하는 구절을 선택해 선택 사항인 코멘트와 함께 컴포저 칩으로 첨부하고, 인용한 위치를 답변 본문의 하이라이트와 번호 배지로 계속 확인할 수 있게 한다. 또한 첨부 메뉴에서 이전 답변 문단을 키워드로 검색해 칩으로 바로 붙일 수 있게 한다.

## 동작

아래 동작은 Paseo 0.18.2 데스크톱 실환경과 단위 테스트에서 확인한 범위를 기준으로 적는다.

- GIVEN 데스크톱 또는 웹 환경에서 에이전트 답변이 화면에 표시되어 있을 때
  - WHEN 사용자가 한 답변 본문 안에서 텍스트를 드래그해 선택하면
  - THEN 선택 영역 위에 "채팅에 추가"와 "복사" 버튼이 있는 선택 막대가 뜬다.

- GIVEN 선택 막대가 열린 상태에서 사용자가 "채팅에 추가"를 눌렀을 때
  - WHEN 코멘트 입력란에 선택 사항인 코멘트(한글 입력 포함)를 입력하고 Enter를 누르면
  - THEN 메인 프롬프트 본문은 그대로 유지된 채 입력창 위에 번호가 붙은 인용 칩이 추가되고, 선택한 구절에 하이라이트와 같은 번호의 배지가 표시된다.
  - AND 한글, 일본어, 중국어 IME 조합 중 Enter를 눌러도 칩이 조기 제출되지 않는다.
  - AND Shift+Enter는 줄바꿈을 입력하고, Esc는 코멘트 입력을 취소한다.

- GIVEN 같은 문장이 한 답변 안에 여러 번 나타날 때
  - WHEN 사용자가 뒤쪽에 있는 문장을 선택해 인용을 추가하면
  - THEN 앞쪽이 아니라 사용자가 선택한 뒤쪽 위치에 하이라이트와 번호 배지가 표시된다.

- GIVEN 입력창 위에 인용 칩이 하나 이상 추가되어 있을 때
  - WHEN 사용자가 칩의 X 버튼을 눌러 삭제하면(접근성 클릭 포함)
  - THEN 해당 인용의 하이라이트와 번호 배지가 제거된다(클릭 직후 또는 최대 1초 간격 동기화로 반영된다).
  - AND 다른 칩이 남아 있으면 남은 칩의 번호는 유지되며 다음 칩은 이어지는 번호를 받는다.
  - AND 그 채팅의 번호 붙은 칩이 모두 사라지거나 메시지를 전송하면 다음 인용 번호는 1부터 다시 시작한다.

- GIVEN 입력창에 인용 칩이 남아 있는 상태에서 플러그인이 리로드될 때
  - WHEN 플러그인이 다시 초기화되면
  - THEN 컴포저의 draft 칩과 로컬 스토리지 캐시를 대조해 남아 있는 칩의 하이라이트와 번호 배지가 복원된다.

- GIVEN 사용자가 컴포저의 첨부 메뉴에서 인용 항목을 열었을 때
  - WHEN 검색어를 입력하거나 빈 검색 상태로 결과를 조회하면
  - THEN 현재 화면에 보고 있는 채팅을 우선으로 최근 답변 문단이 표시되고, 항목을 고르면 번호 없는 인용 칩이 입력창에 추가된다.

- GIVEN 인용 칩이 입력창 위에 표시되어 있을 때
  - WHEN 사용자가 칩을 클릭하면
  - THEN 커스텀 스킴 URL이 조용히 무시되어 외부 브라우저가 열리지 않고 오류도 표시되지 않는다.

- GIVEN iOS 또는 Android 앱처럼 브라우저 DOM이 없는 환경에서 플러그인이 실행될 때
  - WHEN 플러그인이 로드되면
  - THEN 선택 막대와 하이라이트 레이어는 설치되지 않고 첨부 메뉴의 검색 선택기만 동작한다.

## 제약 사항

- 채팅 본문의 React DOM 노드를 직접 수정해서는 안 된다 (MUST NOT).
- `shared/` 디렉터리 코드는 `@getpaseo/plugin` 루트, `zod`, 다른 `shared/` 모듈만 import해야 하며 React, React Native, Node API, `/client`, `/server` SDK 엔트리를 import해서는 안 된다 (MUST NOT).
- `tsconfig.json`에 `"DOM"` 라이브러리를 추가하거나 DOM 트리플 슬래시 참조를 넣어서는 안 되며, 모든 브라우저 DOM 코드는 `isWeb()` 가드 안에서만 실행해야 한다 (MUST).
- 앱 DOM 셀렉터는 `client/dom/host.ts` 한 곳에만 두어야 한다 (MUST).
- Shadow DOM 내부에 사용자 입력, 인용 원문, 번역 문구를 삽입할 때 `innerHTML` 문자열 보간을 사용해서는 안 되며 `textContent`와 `setAttribute`를 사용해야 한다 (MUST).
- UI 문구는 Paseo가 지원하는 9개 언어(`en`, `ko`, `ja`, `zh-CN`, `es`, `fr`, `pt-BR`, `ru`, `ar`)의 키와 플레이스홀더가 모두 일치해야 한다 (MUST).
- 에이전트로 전달하는 인용 텍스트 형식은 앱 언어와 무관하게 고정된 영어 라벨을 유지해야 한다 (MUST).
- 런타임 `dependencies`는 0개로 유지해야 한다 (MUST).
- 플러그인이 언로드되거나 리로드될 때 타이머, 이벤트 리스너, `MutationObserver`, `CSS.highlights` 항목, 주입한 `<style>` 및 오버레이 요소, 마지막 인스턴스 해제 시 `globalThis` 공유 키를 모두 정리해야 한다 (MUST).

## 결정 사항

- 칩 첨부 방식: 첨부 소스와 컴포저 `addAttachment` API를 채택했다([ADR-001](../adr/ADR-001-attachment-chips-over-prompt-insertion.md)). 프롬프트에 `> 인용`을 직접 넣는 `paseo-quote` 방식은 본문이 지저분해지고 개별 X 삭제와 번호 대응이 어려워 기각했다.
- 번호 체계: 단조 증가 후 0개가 되면 1부터 재시작하는 방식을 채택했다([ADR-002](../adr/ADR-002-monotonic-annotation-numbering.md)). 삭제 시 재번호는 update API 부재로 순서 깨짐과 동기화 경쟁 상태를 일으켜 기각했다.
- 하이라이트와 재앵커링: CSS Custom Highlight API와 shadow root 오버레이, 문맥 기반 재앵커링을 채택했다([ADR-003](../adr/ADR-003-non-invasive-highlights-and-reanchoring.md)). 채팅 DOM에 `<mark>`를 삽입하는 방식은 `LegendList` 가상화 및 React와 충돌해 기각했다.
- 칩 동기화: `addComposerItem`에 빈 컴포넌트를 마운트하는 방식은 창 폭과 모바일 여부에 따라 마운트 시점이 달라지고 overflow 시 중복 마운트되므로 기각하고, `pointerup`, `Enter`, 1초 간격의 명령형 `client.composers({ agentId })` 조회를 채택했다.
- 검색 선택기: 포커스 보고를 정렬 힌트로만 쓰고 최근 활동 에이전트를 함께 검색하는 방식을 채택했다([ADR-004](../adr/ADR-004-attachment-picker-search-and-focus-hint.md)). 빈 목록 반환이나 단일 에이전트 강제 필터는 다중 창과 모바일에서 깨져 기각했다.
- 다중 호스트 조정: `globalThis` 공유 코디네이터를 채택했다([ADR-005](../adr/ADR-005-shared-ui-coordinator-for-multi-host.md)). 호스트별 독립 UI 생성은 선택 막대 중복과 하이라이트 덮어쓰기를 유발해 기각했다.
- 전송 형식과 칩 URL: 고정 영어 전송 형식([ADR-006](../adr/ADR-006-fixed-english-agent-format.md))과 `paseo-annotate://` 커스텀 스킴([ADR-007](../adr/ADR-007-custom-scheme-for-chip-url.md))을 채택했다.
- 개발 도구: 개발 패키지 매니저로 pnpm을 채택했다([ADR-008](../adr/ADR-008-pnpm-for-development.md)).

## 날짜

2026-12-02

- 관련: [ADR-001](../adr/ADR-001-attachment-chips-over-prompt-insertion.md), [ADR-002](../adr/ADR-002-monotonic-annotation-numbering.md), [ADR-003](../adr/ADR-003-non-invasive-highlights-and-reanchoring.md), [ADR-004](../adr/ADR-004-attachment-picker-search-and-focus-hint.md), [ADR-005](../adr/ADR-005-shared-ui-coordinator-for-multi-host.md), [ADR-006](../adr/ADR-006-fixed-english-agent-format.md), [ADR-007](../adr/ADR-007-custom-scheme-for-chip-url.md), [ADR-008](../adr/ADR-008-pnpm-for-development.md)
