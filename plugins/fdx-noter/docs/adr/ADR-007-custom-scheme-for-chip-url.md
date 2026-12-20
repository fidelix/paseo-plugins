# ADR-007: 칩 URL에 커스텀 스킴 사용

## 상태

대체됨 (ADR-016으로 대체)

- 날짜: 2026-12-02
- 정한 사람: 유지보수자
- 관련: [ADR-016](ADR-016-about-blank-chip-url-and-click-guard.md), [ADR-001](ADR-001-attachment-chips-over-prompt-insertion.md), [CIR-001](../cir/CIR-001-initial-annotation-plugin.md)

## 맥락

Paseo 0.18.2 SDK의 `PluginAttachmentItemSchema`는 모든 첨부 항목에 유효한 URL 형식(`z.url()`)의 `url` 필드를 필수로 요구한다. 사용자가 입력창 위의 칩을 클릭하면 Paseo 앱은 `openExternalUrl(item.url)`을 호출한다.

인용 칩은 외부 웹 문서가 아니라 현재 대화의 발췌이므로, 클릭했을 때 외부 브라우저로 이동할 필요가 없다. 공식 문서(`plugin-reference.md`)는 비 HTTP(S) 스킴을 `openExternalUrl`이 조용히 무시한다고 설명했으나, Electron 내부 코드와의 동작 차이를 확인하기 위해 Paseo 0.18.2 실환경에서 검증해야 했다.

### 선택지

#### A. `https://` 공개 URL (예: 저장소 안내 페이지)

- 장점: 어떤 플랫폼에서도 외부 링크 열기 오류를 일으키지 않는다.
- 단점: 사용자가 칩을 실수로 클릭할 때마다 외부 브라우저 탭이 열려 작업 흐름을 방해한다.

#### B. 커스텀 스킴 `paseo-annotate://` (`paseo-annotate://annotation/<id>`, `paseo-annotate://paragraph/<id>`)

- 장점: Zod `z.url()` 스키마 검증을 통과하면서도 외부 브라우저를 열지 않는다.
- 단점: 향후 Paseo 앱이 비 HTTP(S) URL 클릭 시 오류 토스트를 띄우도록 정책을 바꾸면 대체 URL로 변경해야 한다.

## 결정

선택지 B를 채택했다. Paseo 0.18.2 데스크톱 실환경에서 `paseo-annotate://` URL을 가진 칩을 클릭했을 때 외부 브라우저가 열리지 않고 오류 토스트나 콘솔 예외 없이 조용히 무시되는 것을 확인했다.

- 본문 선택으로 만든 칩은 `paseo-annotate://annotation/<id>`를 사용한다.
- 첨부 검색 선택기로 만든 칩은 `paseo-annotate://paragraph/<encodedId>`를 사용한다.

## 결과

- 좋아지는 점: 칩을 클릭해도 불필요한 브라우저 창이 뜨지 않으며 스키마 계약을 만족한다.
- 감수하는 점: 향후 Paseo 업데이트에서 비 HTTP(S) URL 처리가 오류 표시로 바뀔 경우 공개 저장소 HTTPS URL로 전환해야 한다.
- 이어서 할 일: 없음.
