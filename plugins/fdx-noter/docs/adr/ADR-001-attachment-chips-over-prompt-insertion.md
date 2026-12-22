# ADR-001: 첨부 소스와 컴포저 API 기반 칩 방식 채택

## 상태

승인됨

- 날짜: 2026-12-02
- 정한 사람: 유지보수자
- 관련: [ADR-002](ADR-002-monotonic-annotation-numbering.md), [ADR-004](ADR-004-attachment-picker-search-and-focus-hint.md), [CIR-001](../cir/CIR-001-initial-annotation-plugin.md)

## 맥락

에이전트 답변에서 여러 문장을 인용하면서 각각 짧은 코멘트를 붙여 다음 메시지와 함께 보내야 했다. 이때 메인 프롬프트 입력창의 본문을 건드리지 않고 인용을 칩 형태로 쌓아 두며, 원치 않는 인용은 X 버튼으로 개별 삭제할 수 있어야 했다.

Paseo 0.18.2 SDK와 데몬 코드를 확인해 다음 사실을 파악했다.

- `client.composers({ agentId })`로 얻은 컴포저의 `addAttachment`와 `removeAttachment` 메서드는 `addAttachmentSource`로 등록한 소스의 항목만 허용한다. 미등록 소스를 넘기면 예외를 던진다.
- 앱은 등록된 첨부 소스의 항목을 `PluginResourceAttachmentPill` 칩으로 렌더링하며, 아이콘, 제목, 부제(`${source.title} ${item.identifier}`), 삭제(X) 버튼을 기본 제공한다.
- 사용자가 메시지를 전송하면 데몬의 `buildAgentPrompt`가 메인 텍스트 블록 뒤에 첨부 블록을 순서대로 붙이고, 각 프로바이더는 첨부의 `text` 필드를 에이전트 프롬프트로 전달한다.

### 선택지

#### A. 입력창에 `> 인용` 마크다운 텍스트를 직접 삽입 (`paseo-quote` 방식)

- 장점: 첨부 소스를 등록하지 않아도 되어 첨부 메뉴에 항목이 생기지 않으며, DOM 기반이라 구버전 Paseo에서도 동작한다.
- 단점: 인용이 여러 개 쌓일수록 메인 프롬프트 입력창이 길어지고 어지러워진다. 인용 하나만 X 버튼으로 지우거나 답변 본문의 번호 배지와 1대1로 연결하기 어렵다.

#### B. 자체 첨부 소스를 등록하고 컴포저 `addAttachment`로 칩 추가

- 장점: 메인 프롬프트 본문을 깨끗하게 유지할 수 있고, 칩 UI, 개별 X 삭제, draft 유지, 전송 시 비움과 프롬프트 결합을 모두 Paseo 앱과 데몬이 소유한다.
- 단점: 첨부 소스를 등록하면 입력창의 첨부 메뉴에 검색 선택기가 자동으로 노출되며, 이를 숨기는 옵션이 없다. 또한 Paseo 0.18.2 이상의 컴포저 API가 필요하다.

## 결정

선택지 B를 채택했다. 플러그인은 `annotations` 첨부 소스를 등록하고, 사용자가 선택한 구절을 `client.composers({ agentId })`의 `addAttachment`로 추가한다.

- 첨부 항목의 진실의 원천은 컴포저의 `attachments` 목록으로 둔다.
- 클라이언트 동기화는 컴포저에 실제로 남아 있는 칩 집합과 로컬 store를 대조해 삭제와 전송 후 비움을 반영한다.
- 이 결정으로 노출되는 첨부 메뉴 선택기의 활용 방식은 [ADR-004](ADR-004-attachment-picker-search-and-focus-hint.md)에서 다룬다.

## 결과

- 좋아지는 점: 메인 프롬프트가 깔끔하게 유지되고, 칩의 렌더링, 삭제, draft 보존, 전송 처리를 직접 구현하지 않아도 된다.
- 감수하는 점: 첨부 메뉴에 항목이 항상 노출되고, SDK 0.18.2 이상을 요구한다.
- 이어서 할 일: 없음.
