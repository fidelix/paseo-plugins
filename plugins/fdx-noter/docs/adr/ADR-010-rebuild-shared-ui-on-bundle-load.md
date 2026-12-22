# ADR-010: 다중 호스트 공유 코디네이터와 리로드 시 새 번들의 UI 재구축

## 상태

승인됨

- 날짜: 2026-12-02
- 정한 사람: 유지보수자
- 관련: [ADR-005](ADR-005-shared-ui-coordinator-for-multi-host.md), [ADR-003](ADR-003-non-invasive-highlights-and-reanchoring.md), [CIR-002](../cir/CIR-002-chip-click-jump-and-reload-takeover.md)

## 맥락

[ADR-005](ADR-005-shared-ui-coordinator-for-multi-host.md)는 다중 호스트 환경에서 선택 막대와 하이라이트가 중복 생성되는 문제를 막기 위해 `globalThis.__paseoAnnotateShared_v1` 공유 객체 하나를 두는 방식을 정했다. 당시에는 `startUi()`가 이미 UI가 있으면 즉시 반환(`if (state.highlights) return`)하고, 마지막 인스턴스가 종료될 때만 `globalThis` 키를 삭제했다.

그러나 Paseo 실환경에서 플러그인을 다시 불러오거나 업그레이드할 때 **새 번들의 진입 함수가 이전 번들의 정리 함수보다 먼저 실행**된다는 사실을 확인했다. 이 순서 때문에 기존 방식에서는 새 번들이 올라올 때 `state.highlights`가 아직 남아 있어 `startUi()`가 조기 반환했고, 이전 번들이 만든 화면 요소, store, cache가 그대로 유지되어 새 기능이 설치되지 않는 버그가 발생했다.

### 선택지

#### A. `state.highlights`가 없을 때만 UI 생성 유지 (`ADR-005` 방식)

- 장점: 호스트가 2개 이상 동시에 연결될 때 UI를 한 번만 만든다.
- 단점: 플러그인을 다시 불러오거나 업그레이드할 때 새 번들이 먼저 올라오면 이전 번들의 UI와 store, cache가 남아서 새 코드가 반영되지 않는다.

#### B. 인스턴스가 올라올 때마다 새 번들의 코드로 공유 UI, store, cache를 다시 만들고 기존 인용 이관

- 장점: 새 번들이 이전 번들보다 먼저 올라와도 즉시 이전 UI를 정리하고 새 번들의 코드로 선택 막대, 하이라이트, 칩 클릭 이동, store, cache를 다시 구성한다. 기존 인용 항목을 새 store로 옮기므로 열려 있는 하이라이트도 끊기지 않는다.
- 단점: 호스트가 2개 이상일 때 두 번째 인스턴스 등록 시점에 공유 UI가 한 번 재생성된다.

## 결정

선택지 B를 채택해 [ADR-005](ADR-005-shared-ui-coordinator-for-multi-host.md)를 대체한다.

- 다중 호스트 환경에서 `globalThis.__paseoAnnotateShared_v1` 공유 코디네이터 하나를 유지하는 구조는 그대로 유지한다.
- `startUi(state)`는 이미 공유 UI가 있더라도 먼저 `stopUi(state)`로 이전 UI(선택 막대, 하이라이트, 칩 클릭 이동)를 정리한다.
- 이어서 현재 번들의 `AnnotationStore`와 `AnnotationCache`를 새로 만들고, 이전 `state.store.list()`의 인용 항목을 새 store로 옮긴 뒤 새 번들의 UI 레이어를 설치한다.
- 각 호스트 인스턴스는 고유 토큰으로 등록하며 `client.composers({ agentId }).length > 0`으로 자기 호스트 소속 채팅을 판별한다.
- 인스턴스 종료 시 자기 토큰의 항목만 `store.dropOwner(token)`으로 제거하고, 남은 인스턴스가 0개가 되면 `stopUi(state)`를 호출하고 `globalThis.__paseoAnnotateShared_v1` 키를 삭제한다.

## 결과

- 좋아지는 점: 플러그인을 다시 불러오거나 업그레이드해도 앱을 재시작하지 않고 즉시 새 번들의 UI와 기능이 적용된다. 다중 호스트에서 선택 막대와 배지가 한 번만 그려지는 장점도 유지된다.
- 감수하는 점: 다중 호스트 연결 시 인스턴스 초기화마다 공유 UI가 잠시 재생성된다.
- 이어서 할 일: 없음.
