# 아키텍처

이 문서는 `paseo-annotate`의 모듈 구성, 데이터 모델, 런타임 경계, 실행 흐름을 설명한다. 주요 설계 결정의 배경과 대안 비교는 [ADR 목록](README.md)에 기록한다.

## 대상 환경과 제약

- 최소 Paseo 버전은 `0.22.0`이다(`paseo-plugin.json`의 `requirements.paseo: ">=0.22.0"`).
- 선택 막대, 코멘트 카드, 하이라이트, 번호 배지는 데스크톱(Electron)과 웹 앱에서만 동작한다.
- iOS와 Android에서는 플러그인이 시스템 텍스트 선택 메뉴를 확장할 수 없으므로 DOM 레이어를 모두 끄고 검색 선택기와 React Native 인용 목록을 실행한다.
- 런타임 `dependencies`는 0개로 유지하고, 호스트가 제공하는 모듈과 개발 도구만 `devDependencies`에 둔다.

## 확인한 플랫폼 계약

| 항목 | 내용 |
| --- | --- |
| 칩 추가와 삭제 | `client.composers({ agentId })`의 `addAttachment`와 `removeAttachment`를 사용한다. 등록한 첨부 소스만 허용하며 update API는 없다. `addAttachment`는 같은 `item.id`가 이미 있으면 무시하고, `composer.attachments`는 호출 시점의 이 플러그인 전용 스냅샷이다. |
| 칩 렌더링 | CompactAttachments는 한 줄과 요약 목록을 사용한다. 플러그인 칩 래퍼 안에 본문 버튼과 삭제 버튼이 있다. 본문의 접근성 라벨과 펼친 목록의 부제에는 소스 제목과 식별자가 함께 있다. |
| 보낸 메시지 카드 | CompactMessageAttachments는 사용자 메시지의 attachment-line에 제목과 숫자를 가로로 배치한다. 전송 직후 바인딩할 때는 접힌 측정 행까지 읽는다. 요약 버튼은 항상 제외한다. 호버와 클릭은 보이는 개별 버튼의 부모만 카드로 본다. |
| 칩 클릭 | 칩 래퍼(`[data-testid="composer-plugin-resource-attachment-pill"]`) 안 본문 버튼의 `click`은 `document` capture 단계를 지난 뒤 앱 루트(`#root`)의 위임 핸들러에서 `onOpen`을 실행하고, 앱은 `openExternalUrl(item.url)`을 호출한다. Paseo 0.18.2~0.19.3은 비 HTTP(S) URL을 무시한다. 0.20.0 이상은 `classifyLink`로 분류하며, 커스텀 스킴(`external-protocol`)은 데스크톱(Electron)에서 외부 프로토콜 허용 창(허용 시 OS에 전달), 브라우저 웹에서 동의 없이 `window.open(url, "_blank", "noopener,noreferrer")`(새 탭 또는 브라우저 자체 처리), iOS·Android에서 동의 시트로 이어진다. `about:` 같은 차단 스킴(`blocked-scheme`)은 공식 `reference.md`에 "Ignored"로 적혀 있고, `openExternalUrl` 소스상 모든 플랫폼에서 조용히 반환된다. 그래서 칩 URL은 `CHIP_URL`(`about:blank`)이며, 데스크톱과 웹에서는 이 플러그인 칩으로 확인된 칩의 `click` 전파를 `document` capture 단계에서 멈춘다([ADR-016](adr/ADR-016-about-blank-chip-url-and-click-guard.md)). |
| 프롬프트 전송 | 데몬의 `buildAgentPrompt`가 메인 텍스트 블록 뒤에 첨부 블록을 순서대로 붙이고, 각 프로바이더가 `attachment.text`를 전달한다. |
| 첨부 메뉴 | 첨부 소스를 등록하면 입력창 첨부 메뉴에 검색 선택기가 자동으로 노출된다. 검색 RPC는 `{ query }`만 받으며, 서버 핸들러 문맥은 `{ paseo }`만 제공한다. |
| 런타임 경계 | `shared/`는 `@getpaseo/plugin` 루트와 `zod`만 import할 수 있다. `defineTranslations`는 `@getpaseo/plugin/client` 전용이다. |
| 크로스 플랫폼 | 클라이언트 엔트리는 iOS와 Android에서도 실행되므로 `tsconfig.json`에 `"DOM"` 라이브러리를 넣지 않고 `isWeb()`로 가드한다. |
| 다중 호스트 | 연결된 호스트마다 클라이언트 인스턴스가 별도로 실행된다. `composers({ agentId })`는 자기 호스트에 속한 에이전트만 반환한다. |
| 채팅 목록 | `LegendList` 기반 가상화 목록이며, 화면 밖 메시지는 언마운트되거나 재활용된다. 메시지 행은 `[data-message-id]`와 순번 속성 `data-index`를, 답변 본문은 `[data-testid="assistant-message"]`를 가진다. |
| 타임라인 변환 플러그인 행 | 타임라인 플러그인이 `type: "plugin"` 항목으로 대체한 행은 `[data-plugin-row="true"]`를 갖고, `data-message-id`는 일반 행과 같은 규칙을 따른다(Paseo 0.21.3 데스크톱 번들에서 확인). 이런 행에는 `assistant-message`가 없을 수 있다. 앱의 `<Markdown>`은 웹에서 최상위가 아니라 내부 블록 묶음에 `[data-paseo-markdown-image-sources]`를 붙인다. 블록 묶음은 스트리밍 청크마다 하나이므로 스트리밍을 쓰지 않는 플러그인 `<Markdown>`에서는 하나이며, 플러그인이 그린 것도 같다. DOM에는 행의 원래 `source.kind`가 드러나지 않는다([ADR-017](adr/ADR-017-timeline-plugin-rows-and-multi-root-anchoring.md)). |

## 디렉터리 구조

```text
paseo-plugin.json        플러그인 매니페스트 (id "annotate", 요구 버전, 번역 메타데이터, 미디어)
package.json             패키지 설정 (name "paseo-annotate", pnpm, 런타임 dependencies 0개)
OVERVIEW.md              레지스트리 목록 페이지 (기능, 데이터 흐름, 제한 사항)
index.client.tsx         클라이언트 엔트리 (첨부 소스, ComposerPill, 에이전트 단축키 등록 및 해제, DOM 레이어 관리)
index.server.ts          서버 엔트리 (search, reportFocus RPC 핸들러 등록)
shared/
  contracts.ts           defineRpc 계약 (annotate.search, annotate.report-focus), 칩 URL 상수 CHIP_URL
  format.ts              에이전트 전송 텍스트 포맷, 칩 제목, 마크다운 평문화
  paragraphs.ts          답변 문단 분리, 문단 해시 키, Paseo 내부 마크업 제거
client/
  i18n.ts                defineTranslations 호출
  i18n-resources.ts      9개 언어 UI 번역 리소스
  source.ts              defineAttachmentSource 정의 (번역 PluginMessage 사용)
  anchor.ts              문맥 기반 재앵커링 순수 함수 (captureAnchor, findAnchor, 단계 비교용 matchAnchor·findBestAnchor)
  context.ts             반복·짧은 인용의 섹션 경로·주변 문맥·출현 순번 계산 순수 함수
  edit-plan.ts           코멘트 수정 판정, 제출 버튼 톤, 꼬리 칩 재추가·복원 계획, 재추가 칩 URL 정규화 순수 함수
  jump-plan.ts           가상화 목록 스크롤 방향, 비율 추정, 칩 번호 파싱, 이 플러그인 칩 판정(클릭 전파 차단 대상) 순수 함수
  occlusion-plan.ts      모달·팝오버 가림 판정, 투명 backdrop 제외 순수 함수
  preview-plan.ts        호버 프리뷰 데이터 조립(산문 평문 통일), 선택기 텍스트 복원, 다국어 부제 파싱 순수 함수
  composer-pill.tsx      인용 목록과 인라인 편집, 에이전트별 되돌리기
  popover-plan.ts        첨부 순서, 표시 데이터, 만료 판정과 초안 코멘트 처리
  store.ts               AnnotationStore(단조 증가 번호, update, reconcile), AnnotationCache, SentHistory(localStorage)
  runtime.ts             호스트별 인스턴스 등록, globalThis 공유 코디네이터, 칩 추가·수정·삭제·복원·동기화, 보낸 메시지 바인딩, 포커스 보고
  dom/
    host.ts              Paseo 앱 DOM 셀렉터 계약(행별 답변 본문 루트 목록·칩·보낸 카드·오버레이 레이어·블록·헤딩 판별 포함), 호스트 마크다운 복사, 테마 팔레트 추출
    text.ts              TreeWalker 텍스트 인덱싱, 오프셋 계산, Range 복원, 캡처 시점 블록 그룹핑
    selection.ts         선택 감지, 선택 막대, 코멘트 추가·수정 카드(삭제 버튼·단축키 포함, shadow root + slotted textarea)
    highlights.ts        CSS Custom Highlight, 인터랙티브 번호 배지 오버레이, 모달·팝오버 가림 감지, 재앵커링 루프, 원문 강조
    jump.ts              칩·보낸 카드 클릭 감지, 이 플러그인 칩의 click 전파 차단, 가상화 목록 탐색 스크롤, 사용자 입력 취소
    preview.ts           칩·보낸 카드 호버 프리뷰 카드 (shadow root, 툴팁 그룹 타이밍, 스크롤·복사 유지)
    toast.ts             삭제 후 5초 되돌리기 플로팅 토스트 (shadow root, 하단 2px 진행 바, 호버 시 일시 정지)
server/
  search.ts              최근 에이전트 타임라인 문단 검색과 포커스 힌트 관리
test/
  *.test.ts              node --test 기반 순수 로직 및 번역 검증 테스트
```

## 데이터 모델

### Annotation과 Anchor

```ts
interface Anchor {
  anchorText: string;   // client/dom/text.ts 규칙으로 추출한 렌더 텍스트
  prefix: string;       // 선택 앞 최대 32자
  suffix: string;       // 선택 뒤 최대 32자
  startOffset: number;  // 메시지 텍스트 내 시작 오프셋 (반복 문장 구분)
}

interface QuoteContext {
  section: string | null; // 상위 마크다운 헤딩 경로(최대 2단계), 없으면 null
  before: string;         // 블록 경계를 보존한 앞 문맥 (최대 70자)
  after: string;          // 블록 경계를 보존한 뒤 문맥 (최대 80자)
  match: { index: number; total: number } | null; // 같은 답변 내 2회 이상 등장 시 순번
}

interface Annotation {
  id: string;           // crypto.randomUUID(), attachment item.id와 동일
  owner: string;        // 이 칩을 소유한 호스트 인스턴스 토큰
  agentId: string;
  number: number;       // 에이전트별 단조 증가 번호 (칩이 0개면 1부터 다시 시작)
  messageId: string;    // [data-message-id]
  rowIndex: number | null; // 캡처 시점 행 순번(data-index), 없으면 null
  quote: string;        // 에이전트 전송용 원문 (hostMarkdown 우선, 실패 시 selection.toString() 평문)
  code: { language: string | null } | null;
  context?: QuoteContext | null; // 반복·짧은 인용 시 에이전트 구분용 위치 문맥
  comment: string;      // 선택 사항 (빈 문자열 허용)
  anchor: Anchor;
  rangeText: string;    // 캡처 시점 range.toString() (기존 Range 유효성 확인용)
  preview?: string;     // 캡처 시점 selection.toString().trim() (작성 카드와 호버 프리뷰가 공유하는 평문, 예전 캐시엔 없음)
  title?: string;       // 칩 생성 시점의 잘린 제목 (보낸 카드 매칭용, 예전 캐시엔 없음)
  createdAt: number;
}
```

- 컴포저의 `attachments` 목록이 칩 존재 여부의 진실의 원천이다. `AnnotationStore`는 그 위에 번호와 본문 앵커 정보를 유지한다.
- `AnnotationCache`는 `localStorage`의 단일 키 `paseo-annotate:v1`에 최대 200개 항목을 7일 TTL로 저장한다. 최초 1회 읽은 뒤 메모리에서 유지하고 변경 시에만 기록하며, `localStorage` 접근 오류는 무시한다. `rowIndex`나 `context`가 없는 예전 캐시 항목은 `null`로 읽는다.
- `SentHistory`는 `localStorage`의 `paseo-annotate:sent:v1`에 컴포저를 떠난 인용(`entries`)과 전송 메시지 바인딩(`bindings`)을 최대 200개·7일 TTL로 보관한다. 새 `[data-testid="user-message"]` 행과 연결되지 않은 항목(예: `X` 버튼 삭제)은 60초(`UNBOUND_TTL_MS`) 뒤 정리한다.

### Attachment Item과 전송 텍스트

본문 선택으로 만든 칩의 attachment item은 다음 형태를 가진다.

```ts
{
  id: annotation.id,
  identifier: String(annotation.number),
  title: chipTitle(preview),
  url: CHIP_URL, // "about:blank"
  text: formatForAgent(annotation),
  resourceType: "annotation",
}
```

검색 선택기로 만든 칩은 `identifier`에 `"¶"`, `url`에 같은 `CHIP_URL`, `subtitle`에 에이전트 제목(있을 때만)을 넣고, `number: null`로 포맷한다.

에이전트로 전달하는 텍스트(`shared/format.ts`)는 앱 언어와 무관하게 고정된 영어 라벨을 사용한다.

```text
[Annotation 2]
> 첫 줄
> 둘째 줄
Comment:
첫 줄 코멘트
둘째 줄 코멘트
```

- 번호가 없는 선택기 칩은 헤더를 `[Annotation]`으로 쓴다.
- 같은 답변 안에 선택한 구절이 2회 이상 등장하거나 40자 미만의 짧은 한 줄 인용이면 인용문과 `Comment:` 사이에 `Section:`(감지 시)과 `Context:`(중복 시 `match i of n in that reply` 포함) 줄을 조건부로 붙인다. 긴 고유 문단은 기존 형식을 유지한다.
- 코멘트가 비어 있으면 `Comment:` 줄을 생략한다. 한 줄 코멘트는 `Comment: 내용` 형식으로 쓴다.
- 여러 줄 코드 선택은 본문 안에서 가장 긴 백틱 연속보다 하나 긴 코드 펜스로 감싸며, 한 줄 코드는 인용된 인라인 코드 스팬으로 감싼다.

## 실행 흐름

### 인용 추가

1. `selectionchange`, `pointerup`, `keyup`에서 선택 범위의 시작과 끝이 같은 답변 본문 루트에 속하는지 확인한다. 본문 루트 목록은 행마다 `replyRootsIn`(`client/dom/host.ts`)이 만든다.
   - 행에 직접 속한(가장 가까운 `[data-message-id]`가 그 행인) `[data-testid="assistant-message"]`가 있으면 그중 보이는 것만 본문이다. 모두 숨겨져 있어도 아래 폴백으로 넘어가지 않는다.
   - 그런 `assistant-message`가 없고 행이 `[data-plugin-row="true"]`이면, 행에 직접 속한 보이는 `[data-paseo-markdown-image-sources]` 중 사용자 메시지, `button`·`[role="button"]`, `[data-paseo-markdown-ignore="true"]` 안에 있지 않은 것이 본문이다.
   - 다른 후보 안에 들어 있는 후보는 빼고 문서 순서를 유지한다. `data-plugin-row`가 없는 행(도구 호출 행 등)은 `assistant-message`가 없으면 본문이 없다.
   - 에이전트 전송용 `quote`는 Paseo 복사 핸들러의 Markdown(`hostMarkdown`)을 먼저 쓰고, 핸들러가 없는 플러그인 행에서는 `selection.toString()`으로 폴백해 줄바꿈을 보존한다. 재앵커링 확인용 `rangeText`는 `range.toString()`이다.
2. 활성 에이전트 탭(`workspace-tab-agent_<id>`)에서 `agentId`를 읽고, `globalThis` 공유 코디네이터가 등록된 호스트 인스턴스 중 `client.composers({ agentId }).length > 0`인 소유 인스턴스를 찾는다. 소유 인스턴스가 없으면 막대를 띄우지 않는다.
3. 선택 범위 위에 shadow root 선택 막대("채팅에 추가", "복사")를 띄운다. 색상은 선택 대상 요소가 속한 본문 루트의 산문 블록(`paletteAnchorOf`)에서 `getComputedStyle`로 추출해 다크 테마와 라이트 테마를 자동으로 따른다.
4. "채팅에 추가"를 누르면 코멘트 카드가 열리고, 선택 범위는 임시 하이라이트(`paseo-annotate-0-draft`)로 표시된다. 코멘트 입력란은 light DOM `<textarea>`를 shadow 트리에 slot으로 넣어 Paseo 전역 단축키(Esc의 에이전트 중단, Space의 음성 토글)가 입력을 가로채지 않게 한다.
5. `Enter`로 제출하면(IME 조합 중이거나 `keyCode === 229`이면 무시, `Shift+Enter`는 줄바꿈, `Esc`는 취소) 소유 인스턴스가 `composer.addAttachment`를 호출하고 `store`와 `cache`에 저장한다. 모든 동적 텍스트는 `textContent`와 `setAttribute`로만 주입한다.

### 동기화와 리로드 복원

- 플러그인을 다시 불러오거나 업그레이드할 때 새 번들이 이전 번들보다 먼저 올라온다. 인스턴스가 시작할 때마다 이전 공유 UI를 정리하고 새 번들의 코드로 `AnnotationStore`, `AnnotationCache`, `SentHistory`, 선택 막대, 하이라이트, 칩 클릭 이동, 호버 프리뷰, 되돌리기 토스트를 다시 만들며 기존 인용 항목을 새 store로 옮긴다.
- 각 호스트 인스턴스는 `store`의 에이전트, `cache`의 에이전트, 현재 화면에 보이는 활성 탭 에이전트를 합친 집합에 대해 `client.composers({ agentId })`를 조회한다.
- 보이는 탭은 `useComposers({ agentId })`의 첨부 변경 시 해당 에이전트를 즉시 동기화한다. 보조 동기화 시점은 초기화 직후, `pointerup`과 `Enter` 직후(0ms, 150ms), 그리고 1초 간격 타이머다.
- 컴포저에서 사라진 칩은 `store`, `cache`, 하이라이트에서 제거하고 `SentHistory.record`에 잠시 기록한다. 이어서 `bindSentMessages`가 새로 나타난 최신 사용자 메시지 행의 인용 카드와 5초(`BIND_WINDOW_MS`) 이내 기록을 `(agentId, number, title)`로 맞춰 `(agentId, messageId)`에 일회성 고정 바인딩한다. `store`에 없지만 `cache`에 존재하는 칩은 리로드 뒤 복원으로 간주해 `store`에 다시 넣고 카운터를 최댓값으로 맞춘다.
- 선택기에서 붙인 칩은 `cache`에 없으므로 `store`에 넣지 않는다.

### 칩·보낸 카드 클릭 이동

- `document` capture 단계의 `click` 리스너가 컴포저 칩 래퍼(`[data-testid="composer-plugin-resource-attachment-pill"]`) 안 본문 버튼 또는 바인딩된 보낸 메시지 인용 카드 클릭을 감지한다. 컴포저 칩의 X 버튼(또는 내부 중첩 버튼)은 무시하고, 보낸 카드에서는 텍스트 드래그 선택이 아닐 때만 이동한다.
- 컴포저 칩은 `chipSource`에서 펼친 목록의 전체 부제(`subtitle`) 또는 본문 버튼의 접근성 라벨(`openLabel`)로 소스와 식별자를 확인한다. 짧은 부제는 라벨의 식별자와 일치해야 하며, 전체 부제와 라벨에서 읽은 식별자가 다르면 무시한다. `isOwnChip`으로 컴포저 첨부의 식별자와 표시 제목을 대조한 뒤 번호로 `store`를 조회한다. 보낸 카드는 `SentHistory.lookup(agentId, messageId)`에서 번호와 표시 제목이 맞는 `Annotation`을 찾는다.
- 대상 답변이 마운트되어 있으면 인용 구절이 화면 가운데에 오도록 부드럽게 스크롤하고, 이동이 끝난 뒤 1.2초 동안 `paseo-annotate-0-flash` 하이라이트로 진하게 강조한다. 강조 도중 칩이 삭제되면 강조도 함께 제거한다.
- 대상 답변이 가상화로 빠져 있으면 저장한 `rowIndex`를 전체 행 수 대비 비율로 환산해 추정 위치로 먼저 이동한 뒤, 행이 다시 그려질 때까지 기다리며 화면 높이의 85%씩 최대 80회 탐색한다. 방향이 바뀌면 단계 크기를 절반씩(최소 30%) 줄이고, 한쪽 끝에 닿으면 반대 방향으로 1회 전환한다.
- 대화가 맨 아래에 고정되어 있으면 `scrollTop` 변경이 앱에 의해 되돌려지므로, 이동 전마다 위쪽 합성 `WheelEvent`(`deltaY: -120`)를 보내 고정을 푼다. 사용자 입력 취소 리스너(`wheel`, `pointerdown`, `touchstart`, `keydown`)는 `event.isTrusted`가 참인 이벤트만 받아 탐색을 중단한다. 탭 전환으로 스크롤 컨테이너가 숨겨져도 탐색을 중단한다.

### 칩·보낸 카드 호버 프리뷰

- `preview.ts`가 `document.body`에 별도 shadow root 카드를 두고 컴포저 칩(`store` 또는 선택기 `¶` 칩의 `item.text`)과 바인딩된 보낸 카드(`SentHistory`)의 호버·키보드 포커스(`:focus-visible`)를 감지한다.
- 380ms 지연 뒤 칩 위쪽(상단 공간 부족 시 아래쪽)에 부제(`인용 N`), 원문 전체(최대 240px 내부 스크롤), 코멘트(있을 때)를 표시한다. 산문 인용은 작성 카드와 완전히 일치하도록 `preview`(`selection.toString().trim()`, 블록 줄바꿈 보존)를 우선 사용하고, `preview`가 없는 예전 캐시 항목은 `plainText(quote)`로 폴백하며, 코드 인용은 고정폭 원문을 유지한다(에이전트 전송 텍스트는 마크다운과 `Section:` 문맥 유지). 열려 있거나 닫힌 직후(300ms 이내) 다른 칩으로 옮기면 지연 없이 교체하고, 포인터가 떠나면 190ms 유예 뒤 닫는다.
- 카드 내부로 마우스를 옮겨 스크롤하거나 텍스트를 드래그해 `⌘/Ctrl+C`로 복사하는 동안에는 열려 있으며, `X` 버튼 호버·바깥 클릭·일반 키 입력·외부 스크롤·코멘트 카드 열림 시 즉시 닫힌다. 색상은 `paletteAnchorOf`로 본문 prose 또는 라벨 텍스트 요소에서 추출한다.

### 코멘트 수정과 삭제·되돌리기

- 답변 본문의 번호 배지에 마우스를 올리면 호버 효과가 표시되고, 클릭하면 `selection.ts`의 편집 모드(`data-mode="edit"`)가 인용 구절 위쪽(공간 부족 시 아래쪽)에 컴팩트한 pill 입력창(`[입력] [삭제] [저장]`)으로 열린다.
- 편집 중에는 해당 배지와 하이라이트(`paseo-annotate-0-active`)가 강조되며, 텍스트가 비어 있으면 제출 버튼이 muted 톤으로 표시되지만 비활성화되지 않아 빈 문자열 제출(코멘트 삭제)이 가능하다.
- 저장 시 `planRewrite`(`client/edit-plan.ts`)로 대상 칩과 그 뒤의 이 플러그인 칩들을 제거한 뒤 같은 `id`로 재추가해 순서를 유지하고, `AnnotationStore.update`와 `AnnotationCache.put`을 함께 갱신한다.
- 우측 인라인 휴지통 버튼을 클릭하거나 `⌘/Ctrl+Backspace`를 누르면 `composer.removeAttachment`, `store.remove`, `cache.delete`로 즉시 삭제하고(ADR-002에 따라 남은 칩 번호 유지), 삭제 직전 칩 순서 스냅샷과 작성 중이던(dirty) 코멘트를 담아 5초간 되돌리기 토스트(`toast.ts`)를 띄운다. 토스트 하단에는 `transform: scaleX` 기반 2px 진행 바가 5초에 맞춰 줄어들며, 호버하면 타이머와 함께 일시 정지하고 떠나면 남은 위치에서 2초 동안 0까지 이어서 줄어든다(`prefers-reduced-motion` 환경에서는 숨김). 되돌리기를 누르면 `planRestore`(`client/edit-plan.ts`)가 순서 변경 여부를 판정해 꼬리 칩 재추가로 원래 자리에(순서가 바뀌었으면 끝에) 칩과 작성 중이던 코멘트, 하이라이트·배지를 복원한다.
- clean 상태에서는 같은 배지 재클릭·바깥 클릭·`Esc`·칩 삭제 시 창이 닫히며, dirty 상태에서는 바깥/배지 클릭으로 내용이 사라지지 않고 `Esc`로만 취소한다.

### 인용 목록과 단축키

데스크톱과 웹에서는 인용(번호 또는 `¶`)이 있는 활성 채팅의 컴포저와 `SentHistory`에 연결된 보낸 메시지에만 요약 버튼의 세 번째 자식(`kinds`)을 숨긴다. `host.ts`의 `summaryKindsCss`가 범위를 정하고 `runtime.ts`가 `document.head`의 `<style data-paseo-annotate-summary>` 하나를 관리한다. 아이콘, 개수, 펼침 화살표와 채팅 DOM은 유지한다. 대상이 없어지거나 UI가 해제되면 스타일을 제거한다.

- `addComposerPillItem`으로 등록한 `ComposerPill`은 소스가 일치하는 첨부만 센다. 목록은 SDK ScrollView를 쓰며 넓은 화면에서는 자체 헤더를, 좁은 화면에서는 호스트 바텀시트 헤더만 쓴다. 목록은 호스트별 버전 스냅샷을 구독해 캐시 복원이나 공유 store 교체 시 원문과 이동 버튼을 갱신한다. 마지막 삭제는 에이전트별로 5초간 보관한다. 검색 인용과 앵커 없는 번호 인용도 삭제 전 순서에 따라 복원하며 편집 중이던 코멘트를 보존한다. 첨부와 되돌리기가 모두 없으면 목록을 닫고 알약을 숨긴다.
- 번호 인용은 Range 없이 편집한다. 로컬 앵커가 없는 초안은 전송 본문의 코멘트만 바꾼다. 웹에서는 조합 중이 아닌 단독 Enter로 저장한다. X는 인라인 편집을 취소하고 Esc는 호스트가 처리한다. 검색 인용은 편집과 이동을 제공하지 않는다.
- `addAction`과 `addKeybinding`으로 Mod+Shift+L(코멘트)과 Mod+Alt+L(즉시 인용)을 등록한다. 같은 에이전트의 단일 답변 선택만 받고 편집 중에는 무시한다. 명령 센터에는 등록하지 않는다.
- 칩은 전체 부제 또는 본문 접근성 라벨에서 번역된 소스 제목과 식별자를 확인한 뒤 첨부와 대조한다. 중복 제목은 원문 또는 호스트가 만든 완전한 표시 제목으로만 비교한다. 포털에서 채팅이 여럿이면 이동하지 않는다. 보낸 칩은 메시지에 연결된 번호와 제목이 일치할 때만 클릭 전파를 중지한다.

### 하이라이트와 번호 배지

- `CSS.highlights.set("paseo-annotate-0", new Highlight(...))`로 텍스트를 강조하고, 스타일 규칙은 `document.head`의 `<style>` 태그 하나로 주입한다.
- 번호 배지는 `document.body` 아래의 `position: fixed` shadow root 오버레이에 `<button type="button" tabindex="-1">`로 그린다. 오버레이는 `pointer-events: none`을 유지하고 배지만 `pointer-events: auto`를 가지며, 본문 텍스트 드래그 중에는 `data-dragging` 속성으로 배지 포인터 이벤트를 일시 해제한다. 위치는 Range 마지막 비어 있지 않은 rect의 끝(LTR은 오른쪽, RTL은 왼쪽)이며, 같은 끝에 겹치는 배지는 옆으로 밀어 배치한다.
- 모든 플러그인 오버레이의 `z-index`는 Paseo 일반 채팅(`0..50`) 위, React Native Web `<Modal>`(`9999` — 첨부 이미지 라이트박스, 명령 팔레트, 설정 모달 등) 아래로 맞춘다(배지 `60`, 선택 막대 `5000`, 토스트 `5050`, 프리뷰 `5100`).
- 배지가 해당 채팅 스크롤 컨테이너(`[data-testid="agent-chat-scroll"]`)의 경계 밖으로 나가거나 비활성 탭(`display: none`)에 있거나, `#overlay-root`(`z-index: 1`)의 팝오버·다이얼로그 등에 가려지면 숨긴다. 가림 판정(`client/occlusion-plan.ts`)은 `document.elementsFromPoint` 스택을 위에서 아래로 훑으며 플러그인 자체 레이어를 건너뛰고, 채팅 스크롤 내부(`inChat`)나 그 조상(`behindChat`)에 먼저 닿으면 가려지지 않은 것으로 즉시 종료하며, 그보다 위에 있는 외부 오버레이 요소만 투명 backdrop 여부(`passThrough`)를 확인해 실제 그려진 오버레이가 있을 때만 배지를 숨긴다.
- 기존 Range가 DOM에 연결되어 있고 `range.toString() === annotation.rangeText`이면 재탐색을 생략한다. 무효해졌으면 `findReplies(messageId, agentId)`로 그 행의 본문 루트를 모두 모은 뒤, 루트마다 `findAnchor`와 같은 4단계 폴백(`prefix+anchor+suffix`, `prefix+anchor`, `anchor+suffix`, `anchor`)으로 매칭하고 `findBestAnchor`로 가장 엄격한 단계의 루트를(같으면 앞선 루트를) 골라 Range를 복원한다. `prefix`와 `suffix`가 모두 비면 단독 매칭으로 분류한다. 단독 매칭 Range는 캐시하지 않아, 원래 본문이 다시 마운트되면 더 엄격한 매칭으로 바뀐다. 답변이 진행 중일 때 단 인용은 완료 후 행이 플러그인 행으로 바뀌어도 같은 `data-message-id`로 다시 찾는다.
- `MutationObserver`, `scroll`, `resize`, 1초 갱신 타이머는 표시할 인용이나 작성 중인 draft가 있을 때만 동작하고, 모두 사라지면 즉시 해제한다. 속성 변경은 채팅 스크롤 내부의 `style`과 오버레이 레이어(`isOverlayLayer`: `#overlay-root`, `[aria-modal="true"]`, `#root` 밖 포털)의 `style`/`class`만 갱신을 예약한다.

### 첨부 메뉴 검색 선택기

- 데스크톱 클라이언트는 키보드 포커스(`document.activeElement`)가 있는 pane을 우선하고 그다음 보이는 탭에서 자기 호스트 소속 `agentId`를 찾아 변경 시와 같은 탭 유지 중 4분마다 `annotate.report-focus` RPC를 보낸다.
- 서버의 `annotate.search` 핸들러는 최근 갱신된 에이전트 목록을 조회하고, 5분 TTL 내의 포커스 힌트 에이전트를 맨 앞에 둔다.
- 검색어가 비어 있으면 후보 채팅을 하나씩 순차 조회(`limit: 60`)해 문단이 있는 첫 채팅에서 멈춘다. 첫 채팅의 최근 60개 항목에 문단이 없으면 다른 채팅으로 넘어가기 전에 `limit: 200`으로 한 번 더 조회한다.
- 검색어가 있으면 모든 후보 채팅의 타임라인을 병렬로 조회(`direction: "tail", limit: 200, projection: "projected"`)해 assistant 메시지에서 `<paseo-...>` 마크업을 제거한 뒤 문단 단위로 나누고, 평문과 마크다운 원문 모두에 대소문자 구분 없이 매칭해 최대 20개를 반환한다.

## 번역과 테스트

- UI 문구는 `client/i18n-resources.ts`에 9개 언어(`en`, `ko`, `ja`, `zh-CN`, `es`, `fr`, `pt-BR`, `ru`, `ar`)로 정의하고, `client/i18n.ts`에서 `defineTranslations`로 검증한다.
- DOM 선택 막대와 카드는 열릴 때마다 `client.i18n.t`를 호출해 현재 앱 언어를 반영하며, 아랍어(`ar`)를 포함한 RTL 레이아웃에서는 논리 CSS 속성과 방향별 배지 위치를 적용한다.
- `pnpm typecheck`로 타입과 런타임 경계를 확인하고, `pnpm test`(`node --test`)로 포맷, 문단 분리, 재앵커링, store와 캐시, 번역 리소스를 검증한다.
