# ADR-003: 비침습 하이라이트와 문맥 기반 재앵커링

## 상태

승인됨

- 날짜: 2026-12-02
- 정한 사람: 유지보수자
- 관련: [ADR-005](ADR-005-shared-ui-coordinator-for-multi-host.md), [CIR-001](../cir/CIR-001-initial-annotation-plugin.md)

## 맥락

인용한 문장을 답변 본문에 하이라이트로 계속 표시하고 문장 끝에 번호 배지를 붙여야 했다. Paseo의 채팅 목록은 `LegendList` 기반 가상화 목록으로, 스크롤로 화면 밖으로 나간 메시지는 언마운트되거나 재활용된다. 답변이 스트리밍되는 동안에는 마크다운 렌더러가 노드를 교체한다.

또한 인용 텍스트는 에이전트 전송용으로 마크다운 원문을 보존해야 하지만, 브라우저 DOM의 텍스트 노드에는 마크다운 문법 기호가 없다.

### 선택지

#### A. 답변 본문 DOM을 `<mark>` 태그와 배지 요소로 직접 감쌈

- 장점: 스크롤 시 위치 계산을 따로 하지 않아도 배지가 텍스트를 따라 움직인다.
- 단점: React가 소유한 가상화 목록의 DOM을 외부에서 변경하면 reconciliation 충돌이나 렌더링 깨짐이 발생한다. 메시지 재활용과 스트리밍 갱신 때마다 삽입한 노드가 사라지거나 엉뚱한 행에 남는다.

#### B. CSS Custom Highlight API와 별도 shadow root 오버레이 사용, 문맥 기반 재앵커링

- 장점: 채팅 본문 DOM을 전혀 수정하지 않으므로 React와 충돌하지 않는다. 행이 언마운트되었다가 다시 마운트되어도 저장해 둔 텍스트와 앞뒤 문맥으로 Range를 복원할 수 있다.
- 단점: 스크롤, 리사이즈, 가상화 위치 이동에 맞춰 배지 좌표를 다시 계산하고 스크롤 컨테이너 경계로 클리핑해야 한다.

## 결정

선택지 B를 채택했다. 세부 규칙은 다음과 같다.

- 텍스트 강조는 `CSS.highlights` API로 그리고, 번호 배지는 `document.body` 아래의 독립 shadow root 오버레이에 `position: fixed`로 배치한다.
- 에이전트 전송용 마크다운(`quote`)과 재앵커링용 렌더 텍스트(`anchor.anchorText`)를 분리해 저장한다. 캡처와 재앵커링 모두 `client/dom/text.ts`의 동일한 TreeWalker 텍스트 추출 규칙을 사용한다.
- `anchor`에는 선택 텍스트 앞뒤 최대 32자의 `prefix`, `suffix`와 `startOffset`을 저장한다. 재앵커링은 `prefix + anchorText + suffix`, `prefix + anchorText`, `anchorText + suffix`, `anchorText` 순으로 탐색하며 같은 문자열이 여러 번 나오면 `startOffset`에 가장 가까운 위치를 선택한다.
- 기존 Range가 DOM에 연결되어 있고 `range.toString()`이 캡처 시점의 `rangeText`와 같으면 재탐색을 건너뛴다.
- `MutationObserver`와 리스너는 표시할 인용이나 작성 중인 draft가 있을 때만 동작하고, 없을 때는 모두 해제한다. `style` 속성 감시는 채팅 스크롤 컨테이너 내부 변경에만 반응한다.
- 리로드 뒤에도 하이라이트를 복원하기 위해 `localStorage`의 단일 키 `paseo-annotate:v1`에 최대 200개 항목을 7일 TTL로 캐싱하고, 메모리에서 write-through 방식으로 읽고 쓴다.

## 결과

- 좋아지는 점: React 렌더링과 충돌하지 않으며, 스크롤 왕복, 스트리밍 갱신, 반복 문장 선택, 리로드 뒤에도 하이라이트와 배지가 안정적으로 유지된다.
- 감수하는 점: 배지 좌표 계산과 스크롤 클리핑 로직을 직접 관리해야 하며, Paseo가 메시지 DOM 셀렉터를 바꾸면 `client/dom/host.ts`를 함께 갱신해야 한다.
- 이어서 할 일: 없음.
