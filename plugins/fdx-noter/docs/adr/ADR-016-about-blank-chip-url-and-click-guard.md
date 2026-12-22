# ADR-016: 칩 URL을 `about:blank`로 바꾸고 이 플러그인 칩의 `click` 전파를 차단

## 상태

승인됨

- 날짜: 2026-12-14
- 정한 사람: 유지보수자
- 관련: [ADR-003](ADR-003-non-invasive-highlights-and-reanchoring.md), [ADR-007](ADR-007-custom-scheme-for-chip-url.md) (이 문서로 대체), [ADR-010](ADR-010-rebuild-shared-ui-on-bundle-load.md), [CIR-002](../cir/CIR-002-chip-click-jump-and-reload-takeover.md), [CIR-006](../cir/CIR-006-chip-click-without-external-protocol-prompt.md)

## 맥락

[ADR-007](ADR-007-custom-scheme-for-chip-url.md)은 칩 URL에 `paseo-annotate://` 커스텀 스킴을 쓰기로 했다. 그 근거는 Paseo 0.18.2 데스크톱 실환경에서 이 URL이 오류 없이 무시되는 것을 확인한 결과였다. 0.19.x까지 `openExternalUrl`이 `isHttpUrl` 분기로 HTTP(S)가 아닌 URL을 열지 않는다는 점은 실환경이 아니라 소스로 확인했다.

Paseo 0.20.0부터 칩을 누르면 호출되는 `openExternalUrl`이 링크를 먼저 `classifyLink`로 분류한다. 이 분류에서 임의의 커스텀 스킴은 `external-protocol`이 되고, 그 뒤의 처리는 플랫폼마다 다르다. 그 결과 인용 칩을 누를 때마다 다음 현상이 생겼다.

- 데스크톱(Electron): `paseo-annotate://`를 열지 묻는 외부 프로토콜 허용 창이 뜨고, 사용자가 허용하면 OS에 열기를 넘긴다. Windows에서는 이 스킴을 처리할 앱이 없어 Microsoft Store에서 앱을 찾으라는 창이 이어서 뜬다.
- 브라우저 웹 앱: 동의를 묻지 않고 `window.open(url, "_blank", "noopener,noreferrer")`를 호출하므로, 새 탭이 열리거나 브라우저가 자체 방식으로 이 스킴을 처리한다.
- iOS와 Android: 열지 묻는 동의 시트가 뜬다.

확인한 근거는 다음과 같다.

- Paseo 0.21.3 앱 번들의 `classifyLink`는 `http:`, `https:`를 `web`으로, 하드 차단 목록(`javascript:`, `vbscript:`, `data:`, `blob:`, `about:`, `file:` 등)을 `blocked-scheme`으로, 나머지 스킴을 `external-protocol`로 분류한다.
- Paseo v0.21.3 공식 `reference.md`는 차단 스킴을 "Ignored"로 적는다. 데스크톱, 웹, 모바일 모두에서 `blocked-scheme`이면 오류 없이 그냥 반환한다는 점은 문서가 아니라 `openExternalUrl` 소스로 확인했다.
- Paseo 0.18.2~0.19.3은 `isHttpUrl` 분기에서 비 HTTP(S) URL을 열지 않으므로 `about:blank`도 무시한다(소스 확인).
- `about:blank`는 SDK `PluginAttachmentItemSchema`의 `url`(`z.url()`)과 이 플러그인의 `annotationItemSchema`를 통과한다.
- 컴포저는 첨부를 `item.id`로 구분하므로 모든 칩이 같은 URL을 가져도 서로 덮어쓰지 않는다.
- 칩 본문의 `click`은 `document` capture 단계를 먼저 지난 뒤 React가 이벤트를 위임받는 앱 루트(`#root`)에 도착한다. 칩의 `onOpen`은 그 위임 경로에서 실행된다.

URL만 바꾸면 이미 컴포저에 붙어 있는 예전 칩(`paseo-annotate://`를 가진 칩)이 남는 문제가 있다. 플러그인을 업그레이드해도 그 칩은 사용자가 보내거나 지울 때까지 예전 URL을 유지한다.

### 선택지

#### A. 칩 URL만 `about:blank`로 교체

- 장점: 호스트 이벤트에 손대지 않는다. 데스크톱, 웹, iOS, Android에 똑같이 적용된다.
- 단점: 업그레이드 전에 붙여 둔 칩은 여전히 허용 창을 띄운다. 앞으로 Paseo가 `about:` 처리 정책을 바꾸면 다시 깨진다.

#### B. 커스텀 스킴은 유지하고 이 플러그인 칩의 `click` 전파만 차단

- 장점: URL 형식을 그대로 두므로 예전 칩과 새 칩의 동작이 같다.
- 단점: DOM 레이어가 없는 iOS와 Android에서는 막을 수단이 없어 허용 창이 계속 뜬다. 앱 DOM 구조가 바뀌어 판정이 빗나가면 곧바로 회귀한다.

#### C. 칩 URL을 `about:blank`로 교체하고, 보조로 이 플러그인 칩의 `click` 전파를 차단 (채택)

- 장점: URL 교체가 모든 플랫폼에서 기본 방어선이 되고, 데스크톱과 웹에서는 전파 차단이 예전 칩과 향후 정책 변화까지 막는다. 둘 중 하나가 빗나가도 다른 하나가 남는다.
- 단점: 호스트 이벤트 전파에 개입하므로 [ADR-003](ADR-003-non-invasive-highlights-and-reanchoring.md)의 비침습 원칙에 예외가 생긴다. 판정 로직을 유지해야 한다.

### URL 후보 비교

| 후보 | 0.18.2~0.19.3 | 0.20.0 이상 | 판단 |
| --- | --- | --- | --- |
| `paseo-annotate://...` (기존) | 무시 | 허용 창, Windows에서는 Microsoft Store 창 | 회귀 원인 |
| `https://` 공개 페이지 | 브라우저 탭이 열림 | 브라우저 탭이 열림 | 칩을 누를 때마다 작업 흐름이 끊긴다 |
| `about:blank` | 무시 | `blocked-scheme`으로 조용히 무시 | 채택 |
| `javascript:`, `data:` | 무시 | `blocked-scheme`으로 무시 | 보안 경고 대상처럼 보이고, 스키마나 다른 검사기에서 거부될 여지가 크다 |
| 앱 내부 링크 스킴 | 무시 | 경로가 없으면 차단, 경로가 생기면 앱 화면 이동 | 앱의 라우팅 계약에 묶이므로 쓰지 않는다 |

## 결정

선택지 C를 채택한다.

- 모든 칩의 URL은 `shared/contracts.ts`의 `CHIP_URL`(`"about:blank"`) 하나를 쓴다. 본문 선택으로 만든 칩(`client/runtime.ts`)과 첨부 선택기 결과(`server/search.ts`)가 같은 상수를 사용한다.
- 코멘트 수정과 삭제 되돌리기로 칩을 다시 붙일 때는 다시 붙이는 모든 칩의 URL을 `CHIP_URL`로 정규화한다. 예전 URL을 가진 칩도 이때 새 URL로 바뀐다.
- 데스크톱과 웹에서는 `document`의 capture 단계 `click` 리스너가 이 플러그인 칩의 `click`에 `event.stopPropagation()`을 호출해 앱 루트의 `onOpen`까지 전파되지 않게 한다. 이는 [ADR-003](ADR-003-non-invasive-highlights-and-reanchoring.md) 비침습 원칙의 최소 예외이며, 범위는 다음 규칙으로 제한한다.
  - 칩의 부제가 이 플러그인 형식(`${source.title} ${identifier}`, 9개 언어 제목 중 하나)이고, 그 에이전트 컴포저의 이 플러그인 첨부 중에 같은 `identifier`와 `title`을 가진 항목이 있을 때만 막는다.
  - 에이전트나 컴포저를 찾지 못하거나 일치 항목이 없으면 막지 않는다(fail-open). 다른 플러그인의 칩 열기를 잘못 막는 것보다 허용 창이 뜨는 편이 낫다.
  - 칩 옆의 X 삭제 버튼과 칩 안에 중첩된 다른 버튼은 건드리지 않는다.
  - `stopImmediatePropagation()`은 쓰지 않는다. `document`에 붙은 다른 capture 리스너는 그대로 실행된다.
  - `keydown`은 막지 않는다. Paseo 0.21.3 앱 번들 코드에서 확인한 바로는 칩이 네이티브 `<button>`으로 렌더링되므로, Enter와 Space도 `click`을 만들고, `keydown`에서 기본 동작을 막으면 키보드로 원문으로 이동하는 기능이 함께 사라진다.
  - 차단 판정은 번호 칩의 원문 이동이나 store 조회보다 먼저 한다. 첨부 선택기 칩(`¶`)과 store가 모르는 예전 칩도 막기 위해서다.
- 판정 로직은 `client/jump-plan.ts`의 순수 함수로 두고, 셀렉터는 기존 계약대로 `client/dom/host.ts`에만 둔다.
- iOS와 Android에서는 DOM 레이어를 설치하지 않으므로 `CHIP_URL`만으로 막는다.

## 결과

- 좋아지는 점: Paseo 0.20.0 이상에서 인용 칩을 눌러도 허용 창, 동의 시트, 새 탭, Microsoft Store 창이 뜨지 않는다. 데스크톱과 웹에서는 업그레이드 전에 붙여 둔 칩도 허용 창을 띄우지 않는다. 0.18.2~0.19.3에서는 기존과 같이 아무 일도 일어나지 않는다.
- 감수하는 점:
  - 호스트의 `click` 이벤트 전파에 개입한다. Paseo가 칩 열기 외의 동작을 같은 `click` 위임 경로에 붙이면 이 플러그인 칩에서는 그 동작도 실행되지 않는다.
  - 판정은 칩의 라벨 DOM과 컴포저 스냅샷에 의존한다. 앱 구조가 바뀌어 판정이 빗나가면 전파 차단은 꺼지고(fail-open) `CHIP_URL`만 남는다.
  - 여러 호스트에 서로 다른 플러그인 버전이 설치되어 있으면, 예전 버전이 만든 칩은 여전히 커스텀 스킴을 가지며, 예전 번들이 공유 UI를 맡은 동안에는 전파 차단도 동작하지 않는다(ADR-010).
  - URL 변경의 효과는 컴포저 칩을 누를 때로 한정된다. 보낸 메시지의 인용 카드는 Paseo 0.21.3에서 URL을 열지 않으므로 이 결정과 관계가 없다.
- 이어서 할 일: Paseo가 칩 열기를 플러그인이 직접 처리하는 API(예: 첨부 소스의 open 콜백)를 제공하면 전파 차단을 그 API로 대체한다.
