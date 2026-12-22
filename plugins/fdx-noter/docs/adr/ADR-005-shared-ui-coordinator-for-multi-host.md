# ADR-005: 다중 호스트 환경을 위한 globalThis 공유 코디네이터

## 상태

대체됨 ([ADR-010](ADR-010-rebuild-shared-ui-on-bundle-load.md)으로 대체)

- 날짜: 2026-12-02
- 정한 사람: 유지보수자
- 관련: [ADR-003](ADR-003-non-invasive-highlights-and-reanchoring.md), [ADR-010](ADR-010-rebuild-shared-ui-on-bundle-load.md), [CIR-001](../cir/CIR-001-initial-annotation-plugin.md)

## 맥락

Paseo 데스크톱 앱은 여러 호스트(데몬)에 동시에 연결될 수 있으며, 플러그인은 데몬 단위로 설치된다. 둘 이상의 호스트에 `paseo-annotate`가 설치되면 앱은 같은 브라우저 창에서 호스트마다 클라이언트 엔트리(`index.client.tsx`)를 별도 인스턴스로 실행한다.

또한 `index.client.tsx`가 받는 `PluginClientContext`에는 `host.id` 필드가 없다. 호스트별로 `document.body`에 선택 막대와 하이라이트 오버레이를 따로 띄우면 막대가 겹쳐 나타나고 `CSS.highlights` 키가 충돌한다.

### 선택지

#### A. 호스트 인스턴스마다 독립적인 선택 막대, 오버레이, store 생성

- 장점: 인스턴스 간 공유 상태가 없어 코드가 단순해 보인다.
- 단점: 호스트가 2개 이상이면 선택 막대가 중복으로 뜨고, `CSS.highlights`와 DOM 이벤트 리스너가 호스트 수만큼 늘어난다. `PluginClientContext`에 동기적으로 읽을 `host.id`도 없어 키 분리 기준을 따로 조회해야 한다.

#### B. `globalThis` 공유 객체 하나가 선택 막대, 하이라이트 레이어, store를 관리

- 장점: 호스트 수와 무관하게 선택 막대, 하이라이트 오버레이, `MutationObserver`, 캐시가 창당 하나만 존재한다. 소유 호스트 판별은 각 인스턴스의 `client.composers({ agentId })` 조회로 정확히 위임할 수 있다.
- 단점: 인스턴스 등록과 해제 생명주기를 관리해야 하며, 마지막 인스턴스가 내려갈 때 공유 키를 정리하지 않으면 리로드 뒤 구버전 객체가 남을 수 있다.

## 결정

선택지 B를 채택했다.

- `client/runtime.ts`는 `globalThis.__paseoAnnotateShared_v1`에 단일 공유 객체(`AnnotationStore`, `AnnotationCache`, `instances`, 선택 막대, 하이라이트 레이어)를 둔다.
- 각 호스트 인스턴스는 고유 토큰으로 자신을 등록하고, `client.composers({ agentId }).length > 0`으로 해당 채팅의 소유 여부를 판별한다.
- 인스턴스가 종료될 때는 자기 토큰에 속한 항목만 `store.dropOwner(token)`으로 제거하고, 남은 인스턴스가 0개가 되면 UI를 정리한 뒤 `globalThis`의 공유 키를 삭제해 리로드나 업그레이드 시 새 번들의 객체로 깨끗하게 시작한다.

## 결과

- 좋아지는 점: 다중 호스트 연결 시에도 선택 막대와 배지가 한 번만 그려지고, 서로 다른 호스트의 채팅이 섞이지 않는다.
- 감수하는 점: `globalThis` 전역 키를 사용하므로 정리 경로 누락 여부를 주의 깊게 유지해야 한다.
- 이어서 할 일: 없음.
