# ADR-012: 꼬리 칩 재추가(tail re-attach) 방식의 인용 코멘트 수정

## 상태

승인됨

- 날짜: 2026-12-04
- 정한 사람: 유지보수자
- 관련: [ADR-001](ADR-001-attachment-chips-over-prompt-insertion.md), [ADR-002](ADR-002-monotonic-annotation-numbering.md), [CIR-003](../cir/CIR-003-badge-hover-and-comment-edit.md)

## 맥락

사용자가 이미 추가한 인용의 번호 배지를 클릭해 코멘트를 수정하거나 비울 수 있어야 한다. 그러나 Paseo의 `PluginComposer` API(`packages/app/src/plugins/composer-items/model.ts`)에는 첨부 수정(`updateAttachment`) 메서드가 없다. 실제 호스트 구현은 다음과 같다.

- `addAttachment`는 같은 `(pluginId, sourceId, item.id)`가 이미 존재하면 변경 없이 기존 배열을 반환한다(중복 무시).
- `removeAttachment`는 해당 항목만 제거한다.
- 두 메서드 모두 Zustand 스토어의 동기적 updater(`changeAttachments`)를 통해 최신 첨부 목록에 바로 적용되지만, `composer.attachments` 프로퍼티 자체는 호출 시점의 스냅샷이다.

### 선택지

#### A. 수정 대상 칩만 `removeAttachment` 후 `addAttachment`

- 장점: 호출 횟수가 가장 적다.
- 단점: `[1, 2, 3]` 상태에서 1번 코멘트를 수정하면 컴포저의 칩 순서가 `[2, 3, 1]`로 뒤바뀌어 버그처럼 보인다.

#### B. 수정 대상 칩과 그 뒤의 이 플러그인 칩들을 함께 `removeAttachment` 후 같은 `id`로 `addAttachment`

- 장점: 이 플러그인이 소유한 칩들(번호 배지 칩과 선택기 `¶` 칩 포함) 사이의 상대 순서가 그대로 유지된다. 기존 `item.id`가 유지되므로 React key 안정성이 보장되고, 동기 연속 호출이라 `sync()`가 중간에 개입하지 않는다.
- 단점: `composer.attachments`는 이 플러그인의 첨부만 노출하므로, 우리 칩 사이에 사용자 파일이나 다른 플러그인 칩이 끼어 있다면 그 첨부들과의 상대 순서까지는 보존할 수 없다.

## 결정

선택지 B를 채택했다.

- 순수 함수 `planRewrite`(`client/edit-plan.ts`)가 변경 전 `composer.attachments` 스냅샷에서 수정 대상 칩과 그 뒤의 이 플러그인 칩들을 복사해 제거·재추가 계획을 만든다.
- 대상 칩이 컴포저에 이미 없으면(`planRewrite`가 `null` 반환) 폴백으로 칩을 재생성하지 않고 오류(`errors.annotationGone`)를 반환한다. 사용자가 X로 삭제했거나 이미 전송한 칩을 되살리지 않기 위함이다.
- 입력값이 정규화 기준으로 기존 코멘트와 같으면 컴포저를 건드리지 않고 편집 카드를 닫는다.
- 컴포저 갱신이 성공한 뒤 `AnnotationStore.update`로 `comment`만 갱신하고(`id`, `number`, `owner`, `createdAt` 유지), `AnnotationCache.put`으로 로컬 스토리지 캐시도 덮어써 리로드 후에도 새 코멘트가 유지되게 한다.
- 재추가 도중 예외가 발생하더라도 남은 꼬리 칩들의 재추가를 끝까지 시도해 칩 유실을 막고 오류를 카드에 표시한다.

## 결과

- 좋아지는 점: Paseo 호스트 API를 변경하지 않고도 번호 순서를 유지한 채 코멘트를 수정·삭제할 수 있고, 리로드 후에도 새 코멘트가 유지된다.
- 감수하는 점: 우리 칩 사이에 다른 종류의 첨부(이미지·파일·타 플러그인)가 섞여 있을 때 타 첨부와의 상대 순서는 보장하지 않는다.
- 이어서 할 일: 향후 Paseo가 공식 `updateAttachment` API를 제공하면 `planRewrite` 기반 재추가 경로를 해당 API로 대체한다.
