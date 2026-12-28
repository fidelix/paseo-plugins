# 문서 안내

`paseo-annotate`의 설계, 결정, 변경 의도를 기록하는 문서 디렉터리다.

## 문서 종류와 작성 기준

| 종류 | 위치 | 작성 시점 |
| --- | --- | --- |
| 아키텍처 | [`architecture.md`](architecture.md) | 현재 모듈 구성, 데이터 모델, 실행 흐름의 정본을 확인할 때 읽고 구조가 바뀌면 갱신한다. |
| ADR (Architecture Decision Record) | `docs/adr/` | 아키텍처, 외부 계약, 데이터 형식, 개발 도구처럼 대안을 비교해 방향을 정하는 결정을 내릴 때 작성한다. |
| CIR (Change Intent Record) | `docs/cir/` | 사용자나 시스템 관점의 동작이 추가되거나 바뀌는 변경을 구현할 때 의도, 기대 동작, 제약 사항, 결정 요약을 남긴다. |

## 번호와 파일명 규칙

- 템플릿은 000번을 사용한다.
  - ADR 템플릿: [`adr/ADR-000-template.md`](adr/ADR-000-template.md)
  - CIR 템플릿: [`cir/CIR-000-template.md`](cir/CIR-000-template.md)
- 새 문서는 세 자리 일련번호와 영문 케밥 케이스 슬러그를 붙여 만든다.
  - 예: `docs/adr/ADR-009-short-title.md`, `docs/cir/CIR-002-short-title.md`
- 기존 결정을 바꿀 때는 기존 ADR을 삭제하지 않고 상태를 `대체됨 (ADR-NNN으로 대체)`로 표시한 뒤 새 ADR을 추가한다.
- 공개 저장소이므로 모든 문서에 사내 정보, 개인 이름, 비공개 링크를 넣지 않는다. 작성자는 역할로 적고 관련 링크는 GitHub 이슈나 PR, 저장소 내 문서를 사용한다.

## 아키텍처

- [아키텍처 개요](architecture.md)

## ADR 목록

| 번호 | 제목 | 상태 | 날짜 |
| --- | --- | --- | --- |
| [ADR-001](adr/ADR-001-attachment-chips-over-prompt-insertion.md) | 첨부 소스와 컴포저 API 기반 칩 방식 채택 | 승인됨 | 2026-12-02 |
| [ADR-002](adr/ADR-002-monotonic-annotation-numbering.md) | 단조 증가 번호 체계와 전체 비움 시 초기화 | 승인됨 | 2026-12-02 |
| [ADR-003](adr/ADR-003-non-invasive-highlights-and-reanchoring.md) | 비침습 하이라이트와 문맥 기반 재앵커링 | 승인됨 | 2026-12-02 |
| [ADR-004](adr/ADR-004-attachment-picker-search-and-focus-hint.md) | 첨부 메뉴 검색 선택기와 포커스 정렬 힌트 | 승인됨 | 2026-12-02 |
| [ADR-005](adr/ADR-005-shared-ui-coordinator-for-multi-host.md) | 다중 호스트 환경을 위한 globalThis 공유 코디네이터 | 대체됨 (ADR-010) | 2026-12-02 |
| [ADR-006](adr/ADR-006-fixed-english-agent-format.md) | 에이전트 전송 형식의 영어 고정 | 승인됨 | 2026-12-02 |
| [ADR-007](adr/ADR-007-custom-scheme-for-chip-url.md) | 칩 URL에 커스텀 스킴 사용 | 대체됨 (ADR-016) | 2026-12-02 |
| [ADR-008](adr/ADR-008-pnpm-for-development.md) | 개발 패키지 매니저로 pnpm 사용 | 승인됨 | 2026-12-02 |
| [ADR-009](adr/ADR-009-virtualized-jump-with-ratio-estimate-and-synthetic-wheel.md) | 가상화 채팅 목록에서 비율 추정과 합성 휠 이벤트를 이용한 원문 이동 | 승인됨 | 2026-12-02 |
| [ADR-010](adr/ADR-010-rebuild-shared-ui-on-bundle-load.md) | 다중 호스트 공유 코디네이터와 리로드 시 새 번들의 UI 재구축 | 승인됨 | 2026-12-02 |
| [ADR-011](adr/ADR-011-github-release-oidc-publishing.md) | GitHub Release 트리거와 npm Trusted Publishing(OIDC) 기반 배포 | 승인됨 | 2026-12-03 |
| [ADR-012](adr/ADR-012-comment-edit-via-tail-reattach.md) | 꼬리 칩 재추가(tail re-attach) 방식의 인용 코멘트 수정 | 승인됨 | 2026-12-04 |
| [ADR-013](adr/ADR-013-content-based-context-in-agent-format.md) | 반복·짧은 인용 구분을 위한 내용 기반 문맥의 조건부 전달 | 승인됨 | 2026-12-08 |
| [ADR-014](adr/ADR-014-sent-history-message-binding.md) | 보낸 메시지 인용 카드 호버 프리뷰를 위한 SentHistory와 messageId 고정 바인딩 | 승인됨 | 2026-12-10 |
| [ADR-015](adr/ADR-015-attachment-tray-two-row-css-cap.md) | 다수 인용 시 첨부 트레이 2줄 CSS 상한 채택 | 대체됨 (ADR-018으로 대체) | 2026-12-10 |
| [ADR-016](adr/ADR-016-about-blank-chip-url-and-click-guard.md) | 칩 URL을 `about:blank`로 바꾸고 이 플러그인 칩의 `click` 전파를 차단 | 승인됨 | 2026-12-14 |
| [ADR-017](adr/ADR-017-timeline-plugin-rows-and-multi-root-anchoring.md) | 타임라인 변환 플러그인 행의 답변 본문 인식과 복수 루트 재앵커링 | 승인됨 | 2026-12-15 |
| [ADR-018](adr/ADR-018-paseo-022-compact-attachments-and-composer-pill.md) | Paseo 0.22 첨부와 공식 인용 목록 | 승인됨 | 2026-12-20 |
| [ADR-020](adr/ADR-020-queue-identity.md) | Bind queued notes by resource ID | Accepted | 2026-12-21 |
| [ADR-019](adr/ADR-019-note-field-labels-dictation-and-composer-rows.md) | Note field, quick labels, plugin-side dictation and notes listed in the composer | Accepted | 2026-12-20 |

## CIR 목록

| 번호 | 제목 | 날짜 |
| --- | --- | --- |
| [CIR-001](cir/CIR-001-initial-annotation-plugin.md) | 인용 칩과 하이라이트 기능 최초 구현 | 2026-12-02 |
| [CIR-002](cir/CIR-002-chip-click-jump-and-reload-takeover.md) | 칩 클릭 원문 이동, 리로드 UI 교체, 첨부 선택기 첫 화면 최적화 | 2026-12-02 |
| [CIR-003](cir/CIR-003-badge-hover-and-comment-edit.md) | 번호 배지 호버 효과와 인라인 코멘트 수정 | 2026-12-04 |
| [CIR-004](cir/CIR-004-quote-disambiguation-context.md) | 반복·짧은 인용을 위한 에이전트 위치 문맥 자동 첨부 | 2026-12-08 |
| [CIR-005](cir/CIR-005-chip-hover-preview-edit-delete-and-tray-cap.md) | 인용 칩·보낸 카드 호버 프리뷰, 수정 모드 삭제 및 되돌리기, 트레이 2줄 상한 | 2026-12-10 |
| [CIR-006](cir/CIR-006-chip-click-without-external-protocol-prompt.md) | 인용 칩 클릭 시 외부 프로토콜 허용 창 제거 | 2026-12-14 |
| [CIR-007](cir/CIR-007-timeline-plugin-row-quotes.md) | 타임라인 변환 플러그인이 대체한 답변의 인용 지원 | 2026-12-15 |
| [CIR-017](cir/CIR-017-paseo-023-composer.md) | Notes work with the Paseo 0.23 message box | 2026-12-28 |
| [CIR-016](cir/CIR-016-notes-only-messages.md) | Messages made only of notes stay in the chat | 2026-12-27 |
| [CIR-015](cir/CIR-015-plugin-cooperation.md) | Notes on FDX Grill questions, sent with its answers | 2026-12-22 |
| [CIR-014](cir/CIR-014-note-scroll.md) | Keep notes inside the chat on scroll | 2026-12-21 |
| [CIR-013](cir/CIR-013-enter-focus.md) | Return to the prompt on Enter | 2026-12-21 |
| [CIR-012](cir/CIR-012-dictation-pause.md) | Configurable dictation pause | 2026-12-21 |
| [CIR-011](cir/CIR-011-queued-notes.md) | Keep queued notes visible | 2026-12-21 |
| [CIR-010](cir/CIR-010-native-copy.md) | Native Copy on selected replies | 2026-12-21 |
| [CIR-009](cir/CIR-009-note-field-reactions-voice-and-composer-rows.md) | Note field, reactions, dictation and notes in the composer | 2026-12-20 |
| [CIR-008](cir/CIR-008-paseo-022-compatibility-composer-pill-and-shortcuts.md) | 인용 칩 호환성 복구와 인용 목록, 선택 단축키 | 2026-12-20 |
