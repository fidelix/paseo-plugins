# CIR-003: 번호 배지 호버 효과와 인라인 코멘트 수정

## 의도

사용자가 이미 인용해 둔 구절의 코멘트를 수정하거나 지우고 싶을 때, 컴포저 칩을 삭제하고 다시 드래그할 필요 없이 본문의 번호 배지를 클릭해 바로 코멘트를 편집할 수 있게 한다.

## 동작

- GIVEN 답변 본문에 하이라이트와 번호 배지가 표시되어 있을 때
  - WHEN 사용자가 번호 배지 위에 마우스를 올리면
  - THEN 커서가 포인터로 바뀌고 배지가 진해지며 살짝 확대되는 호버 효과가 표시된다(`prefers-reduced-motion` 환경에서는 확대 애니메이션 생략).

- GIVEN 답변 본문에 번호 배지가 표시되어 있을 때
  - WHEN 사용자가 번호 배지를 클릭하면
  - THEN 인용 구절 위쪽(공간이 부족하면 아래쪽)에 기존 코멘트가 채워진 컴팩트한 pill 형태의 수정 입력창이 열리고, 커서가 텍스트 끝에 놓이며 해당 배지와 하이라이트가 활성 상태로 강조된다.
  - AND 텍스트가 있으면 제출(`↑`) 버튼이 진한 전경색으로 표시되고, 텍스트를 모두 지우면 플레이스홀더(`Add an optional comment…` 등)와 연한(muted) 제출 버튼이 표시된다.
  - AND 편집 모드에서도 제출 버튼은 비활성화되지 않으므로, 기존 코멘트를 모두 지운 뒤 `Enter` 또는 버튼 클릭으로 제출하면 코멘트가 삭제된 상태로 저장된다.
  - AND 기존 코멘트와 공백·개행 정규화 기준으로 변경이 없으면 컴포저를 건드리지 않고 입력창을 닫는다.
  - AND 수정 내용을 저장하면 컴포저 칩의 에이전트 전송 텍스트(`Comment:` 부분), `AnnotationStore`, `localStorage` 캐시가 모두 갱신되며, 이 플러그인의 칩 순서는 유지된다.

- GIVEN 수정 입력창이 열려 있을 때
  - WHEN 사용자가 변경하지 않은(clean) 상태에서 같은 배지를 다시 클릭하거나 바깥을 클릭하거나 `Esc`를 누르면
  - THEN 수정 입력창이 닫힌다.
  - WHEN 사용자가 변경하지 않은 상태에서 다른 번호 배지를 클릭하면
  - THEN 해당 배지의 수정 입력창으로 전환된다.
  - WHEN 사용자가 코멘트를 수정 중인(dirty) 상태에서 바깥이나 배지를 클릭하면
  - THEN 실수로 작성 중인 내용이 사라지지 않도록 창을 유지하고 입력란에 포커스를 돌려주며, `Esc`로만 취소한다.
  - WHEN 수정 도중 컴포저에서 해당 칩이 삭제되거나 메시지가 전송되면
  - THEN clean 상태에서는 창이 자동으로 닫히고, dirty 상태에서는 오류 문구(`errors.annotationGone`)를 표시하고 작성 중인 텍스트를 남겨 복사할 수 있게 한다.
  - WHEN 다른 에이전트 탭으로 전환하면 창이 닫히며, 같은 탭에서 스크롤해 인용 구절이 화면 밖으로 벗어나면 clean 상태에서는 창이 닫히고 dirty 상태에서는 현재 위치에 유지된다.

- GIVEN 답변 본문에 번호 배지가 표시되어 있을 때
  - WHEN 사용자가 본문 텍스트를 드래그해 새로 선택하며 포인터가 배지 위를 지나가면
  - THEN 드래그 중 배지의 포인터 이벤트가 잠시 비활성화되어 텍스트 선택 범위가 튀지 않는다.

## 제약 사항

- 배지 클릭 시 `selection.ts`의 전역 `document` capture `pointerdown` 핸들러가 배지 이벤트를 바깥 클릭으로 오인해 창을 먼저 닫지 않도록 배지 이벤트를 식별해야 한다 (MUST).
- 배지는 `<button type="button" tabindex="-1">`과 `mousedown` `preventDefault()`를 사용해 Paseo 전역 단축키(Space 등) 간섭과 선택 해제를 막아야 한다 (MUST).
- 편집 모드의 수정 여부 판정은 `normalizeComment(draft) !== normalizeComment(original)`을 사용해야 하며, 기존 코멘트가 비어 있을 때와 채워져 있을 때 모두 일관되게 동작해야 한다 (MUST).
- 수정 시 컴포저에 대상 칩이 이미 없으면 새 칩으로 재생성해서는 안 된다 (MUST NOT).
- 새 UI 문구 키(`badge.edit`, `card.save`, `errors.annotationGone`)는 9개 언어 모두에 추가하고 `defineTranslations`와 테스트를 통과해야 한다 (MUST).
- 플러그인 종료 및 리로드 시 드래그 감지 리스너, 배지 이벤트 리스너, `store` 구독, `paseo-annotate-0-active` 하이라이트가 모두 해제되어야 한다 (MUST).

## 결정 사항

- 컴포저 칩 갱신 방식: update API가 없어 수정 대상과 뒤쪽 이 플러그인 칩들을 함께 제거 후 같은 `id`로 재추가하는 꼬리 재추가 방식을 채택했다([ADR-012](../adr/ADR-012-comment-edit-via-tail-reattach.md)).
- 수정 UI 배치와 구조: `selection.ts`에 `mode: "edit"`를 통합해 light-DOM `<textarea>` 기반 단축키 우회, IME 가드, 테마 팔레트, 단일 팝업 상호 배제를 재사용했다. 기존 생성 카드는 인용 프리뷰와 함께 아래쪽 우선 배치하지만, 수정 카드는 본문 하이라이트와 배지 바로 위쪽을 우선해 컴팩트한 pill 형태로 표시한다.
- 빈 입력 버튼 톤: 스크린샷 기준에 맞춰 편집 모드에서 입력이 비면 제출 버튼을 muted 톤으로 표시하되 `disabled`로 막지 않아 코멘트 삭제 제출이 가능하게 했다.

## 날짜

2026-12-04

- 관련: [ADR-001](../adr/ADR-001-attachment-chips-over-prompt-insertion.md), [ADR-012](../adr/ADR-012-comment-edit-via-tail-reattach.md), [CIR-001](CIR-001-initial-annotation-plugin.md)
