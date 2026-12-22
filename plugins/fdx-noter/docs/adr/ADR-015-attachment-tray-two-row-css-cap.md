# ADR-015: 다수 인용 시 첨부 트레이 2줄 CSS 상한 채택

## 상태

대체됨 (ADR-018으로 대체)

- 날짜: 2026-12-10
- 정한 사람: 유지보수자
- 관련: [ADR-001](ADR-001-attachment-chips-over-prompt-insertion.md), [ADR-003](ADR-003-non-invasive-highlights-and-reanchoring.md), [CIR-005](../cir/CIR-005-chip-hover-preview-edit-delete-and-tray-cap.md)

## 맥락

Paseo의 컴포저 첨부 트레이(`[data-testid="composer-attachment-tray"]`)는 `flex-wrap: wrap`으로 칩을 줄바꿈해 배치하며 높이 제한과 스크롤이 없다. 사용자가 한 답변에서 인용을 15개 이상 달면 칩이 4~6줄 이상으로 불어나 채팅 본문의 절반 가까이를 가려 버린다.

### 선택지

#### A. 임계치 이상일 때 트레이에 2줄 상한 `<style>` 주입 (`max-height` + `overflow-y: auto`)

- 장점: Paseo의 채팅·트레이 DOM 노드를 직접 수정하지 않고 `<style>` 규칙 하나만 주입해 즉시 높이를 2줄로 제한한다. 기존 개별 칩, `X` 삭제, 클릭 점프, 호버 프리뷰가 100% 그대로 동작하며 구현과 유지보수 비용이 가장 작다. 임계치 미만으로 줄어들거나 언로드할 때 `<style>`을 제거하면 Paseo 기본 동작과 완전히 동일해진다.
- 단점: `[data-testid="composer-attachment-tray"]` 셀렉터에 의존하며, `:has(> :nth-child(N))` 조건을 만족하는 같은 창의 다른 pane 트레이에도 동일한 높이 상한이 적용된다.

#### B. 임계치 초과 시 개별 칩을 단일 묶음 칩으로 치환 + 공식 `addComposerPill` 팝오버

- 장점: 호스트 DOM/CSS에 전혀 의존하지 않는 100% 공식 API 해법이며, 입력창 첨부 영역이 항상 1줄로 고정된다.
- 단점: "칩 1개 = 인용 1개"라는 `AnnotationStore`, `reconcile`, 캐시, 꼬리 재추가([ADR-012](ADR-012-comment-edit-via-tail-reattach.md)) 모델을 전면 재설계해야 하고, 임계치를 넘는 순간 개별 칩의 `X` 삭제와 클릭 점프 흐름이 바뀐다.

#### C. 트레이를 1줄 가로 스크롤 리본으로 변경 (`flex-wrap: nowrap; overflow-x: auto`)

- 장점: 세로 높이를 1줄로 고정하면서 개별 칩을 유지한다.
- 단점: 15개 이상일 때 앞쪽 번호 칩을 찾으려면 긴 가로 스크롤이 필요하고, 세로 휠 이벤트를 가로 스크롤로 가로채는 추가 DOM 리스너가 필요하다.

## 결정

선택지 A를 채택했다.

- `client/dom/host.ts` 단일 셀렉터 계약에 `ATTACHMENT_TRAY`와 `attachmentTrays()`를 추가한다.
- `client/tray-plan.ts`에 순수 함수 `shouldCapTray`, `trayMaxHeight`, `trayCapCss`를 두고, 한 트레이에 이 플러그인의 인용 칩이 `TRAY_CAP_THRESHOLD`(5개) 이상 있을 때만 `<style data-paseo-annotate-tray>`를 주입한다.
- CSS 규칙에 `:has(> :nth-child(5))`를 걸어, 분할 화면(split view)에서 칩이 적은 다른 pane의 트레이는 자연 높이를 유지하게 한다.
- 실제 마운트된 첫 칩 높이와 트레이 `rowGap`을 측정해 2줄 높이를 계산하고(미측정 시 `50px` / `8px` 폴백), 각 칩의 `X` 버튼이 칩 좌상단 바깥 8px에 걸쳐 그려지는 Paseo 레이아웃에 맞춰 `padding-top`/`padding-left` 8px과 같은 크기의 음수 `margin-top`/`margin-left`를 적용해 첫 줄 `X` 버튼이 스크롤 박스에 잘리지 않게 한다.
- 칩 개수가 늘어나면 트레이의 `scrollTop`을 맨 아래로 이동해 방금 추가한 칩이 바로 보이게 한다.

## 결과

- 좋아지는 점: 인용을 15~20개 이상 달아도 컴포저 트레이가 2줄 높이(약 116px)를 넘지 않아 채팅 본문 가시 영역이 확보되며, 기존 개별 칩 조작과 호버 프리뷰를 그대로 쓸 수 있다.
- 감수하는 점: Paseo가 `composer-attachment-tray` testID나 칩 `X` 오프셋을 바꾸면 `host.ts`와 `TRAY_CAP_INSET`을 함께 조정해야 한다.
- 이어서 할 일: 향후 대량 인용 관리 요구가 커지거나 Paseo가 트레이 스크롤을 기본 지원하지 않는 상태가 길어지면, 선택지 B(묶음 칩 + `addComposerPill` 팝오버)로의 전환을 별도 ADR로 검토할 수 있다.
