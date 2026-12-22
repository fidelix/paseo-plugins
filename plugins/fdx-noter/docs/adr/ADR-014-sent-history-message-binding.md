# ADR-014: 보낸 메시지 인용 카드 호버 프리뷰를 위한 SentHistory와 messageId 고정 바인딩

## 상태

승인됨

- 날짜: 2026-12-10
- 정한 사람: 유지보수자
- 관련: [ADR-001](ADR-001-attachment-chips-over-prompt-insertion.md), [ADR-002](ADR-002-monotonic-annotation-numbering.md), [ADR-009](ADR-009-virtualized-jump-with-ratio-estimate-and-synthetic-wheel.md), [CIR-005](../cir/CIR-005-chip-hover-preview-edit-delete-and-tray-cap.md)

## 맥락

인용 칩은 컴포저와 보낸 사용자 메시지 모두에서 40자로 잘린 한 줄 제목과 부제(`Annotation 3`, `인용 3` 등)만 보여 준다. 사용자가 호버해 원문 전체와 코멘트를 다시 읽으려면 컴포저 칩뿐 아니라 이미 보낸 메시지의 인용 카드에서도 원문을 찾을 수 있어야 한다.

컴포저 칩은 `AnnotationStore`에 원문과 코멘트가 살아 있어 `aria-label` 번호만으로 조회할 수 있지만, 이미 보낸 메시지 카드에는 두 가지 플랫폼 제약이 있다.

1. **호스트가 첨부 메타를 타임라인 API에 노출하지 않는다.** Paseo 호스트는 전송 시 플러그인 첨부를 `externalResource`로 변환해 낙관적(optimistic) `user_message` 항목에 붙이지만, 데몬 SQLite `timeline_rows`와 `@getpaseo/protocol`의 `user_message` 와이어 스키마에는 `attachments` 필드가 없다. 따라서 플러그인이 타임라인 API를 다시 조회해도 보낸 인용의 원문이나 UUID를 얻을 수 없다.
2. **보낸 카드 DOM에는 식별자(ID)가 없고 번호는 턴마다 초기화된다.** `[data-testid="user-message"]` 안의 인용 카드는 `testID`나 `aria-label` 없이 제목과 부제 두 줄만 렌더링한다. 한 채팅에서 여러 턴을 보내면 매 턴마다 `Annotation 1`이 1부터 다시 시작하므로 번호만으로는 어느 턴의 1번 인용인지 구분할 수 없다.

### 선택지

#### A. 컴포저 칩만 지원하고 보낸 메시지 카드는 미지원

- 장점: 추가 캐시나 DOM 바인딩 없이 단순하다.
- 단점: 메시지를 보낸 직후 내가 어떤 원문에 무슨 코멘트를 달아 보냈는지 다시 확인하고 싶을 때 여전히 40자 잘린 카드만 보게 된다.

#### B. 번호와 제목만으로 매 호버마다 최근 전송 이력을 추정 매칭

- 장점: 메시지 ID 바인딩 테이블이 필요 없다.
- 단점: 같은 구절을 여러 턴에서 인용하거나 턴마다 번호가 겹치면 다른 턴의 코멘트를 잘못 보여 줄 위험이 크고, DOM 순서에 의존하면 가상화 스크롤로 위쪽 메시지가 빠질 때 매칭이 깨진다.

#### C. `SentHistory` 캐시와 새 `user-message` 등장 시점의 `messageId` 일회성 고정 바인딩

- 장점: 컴포저에서 칩이 사라질 때(`reconcile`) 즉시 삭제하지 않고 `SentHistory`의 미연결 버킷에 시각(`removedAt`)과 함께 잠시 보관한다. 새 `[data-testid="user-message"]` 행이 화면에 나타나면, 해당 채팅의 가장 최신 사용자 메시지 행에 한해 `BIND_WINDOW_MS`(5초) 이내에 빠져나간 항목 중 같은 `agentId`·`number`·`title`이 모두 일치하는 집합을 찾아 `(agentId, messageId) -> annotationId[]`로 한 번만 고정한다.
  - 한 번 고정되면 이후에는 `messageId`로만 조회하므로 턴이 여러 번 쌓여도 같은 번호가 섞이지 않는다.
  - 컴포저 `X` 버튼으로 지운 칩은 대응하는 새 `user-message` 행이 생기지 않아 `UNBOUND_TTL_MS`(60초) 뒤 자연히 정리된다.
  - 수정 카드의 삭제 버튼(`instance.remove`)은 삭제임을 확실히 알므로 아예 `SentHistory`에 기록하지 않는다.
  - 보낸 카드에 연결된 `Annotation`이 그대로 살아 있으므로, 보낸 카드를 클릭했을 때 기존 가상화 점프([ADR-009](ADR-009-virtualized-jump-with-ratio-estimate-and-synthetic-wheel.md)) 경로로 원문 답변까지 바로 이동할 수 있다.
- 단점: 앱을 새로고침하거나 다른 기기에서 열면 Paseo 자체가 보낸 메시지의 인용 카드를 복원하지 않으므로, 새로고침 이후나 다른 기기에서는 보낸 카드 프리뷰를 제공할 수 없다. 또한 보낸 카드 판별이 `[data-testid="user-message"]` 내부의 2줄 라벨 구조에 의존한다.

## 결정

선택지 C를 채택했다.

- `Annotation`에 칩 생성 시점의 잘린 제목 `title?: string`을 저장한다(예전 캐시 항목은 `chipTitle(rangeText)`로 폴백).
- `client/store.ts`에 DOM 비의존 순수 클래스 `SentHistory`를 추가하고, `localStorage` 키 `paseo-annotate:sent:v1`에 최대 200건·7일 TTL(미연결 항목은 60초 TTL)로 보관한다.
- `client/dom/host.ts` 단일 셀렉터 계약에 `USER_MESSAGE`, `sentMessageRows`, `sentAttachmentCards`, `sentCardOf`를 둔다. 부제 판별(`parseSubtitle`)은 앱 언어 변경 뒤에도 과거 보낸 카드를 인식하도록 9개 언어의 `source.title` 전체를 허용한다.
- `bindSentMessages`(`client/runtime.ts`)는 가상화 목록이 `data-index`를 노출하지 않는 웹 환경에서도 동작하도록 `data-index` 최댓값이 없으면 문서 순서상 마지막 사용자 메시지 행을 최신 행으로 간주한다.
- 번호가 없는 선택기(`¶`) 카드는 `bindSentMessages`에서 건너뛰어 같은 메시지에 함께 보낸 번호 인용 카드의 바인딩을 방해하지 않는다.

## 결과

- 좋아지는 점: 같은 채팅에서 여러 턴에 걸쳐 `인용 1`이 반복되어도 각 보낸 카드가 정확한 원문과 코멘트를 보여 주며, 보낸 카드를 클릭해 원문 응답으로 바로 이동할 수도 있다.
- 감수하는 점: Paseo가 보낸 메시지 첨부를 영속화하지 않아 앱 새로고침 후에는 보낸 카드 자체가 화면에서 사라지므로, 보낸 카드 프리뷰는 전송이 일어난 세션 동안만 동작한다.
- 이어서 할 일: 향후 Paseo가 `user_message` 타임라인 스키마나 DOM에 `externalResource.id`를 노출하면 `BIND_WINDOW_MS` 기반 추론 대신 ID 직접 매칭으로 단순화할 수 있다.
