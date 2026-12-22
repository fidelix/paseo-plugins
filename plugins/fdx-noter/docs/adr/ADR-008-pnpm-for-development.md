# ADR-008: 개발 패키지 매니저로 pnpm 사용

## 상태

승인됨

- 날짜: 2026-12-02
- 정한 사람: 유지보수자
- 관련: [CIR-001](../cir/CIR-001-initial-annotation-plugin.md)

## 맥락

로컬 개발에서 타입 검사와 테스트를 실행할 때 빠르고 결정적인 의존성 설치가 필요했다. Paseo 플러그인 데몬은 사용자가 플러그인을 설치할 때 호스트의 `npm`을 사용해 런타임 `dependencies`를 설치하므로, 개발 도구 선택이 사용자 설치 과정이나 레지스트리 제출 요건과 충돌하지 않는지 확인해야 했다.

### 선택지

#### A. 개발 환경에서도 npm과 `package-lock.json` 사용

- 장점: Paseo 데몬의 설치 도구와 동일해 도구가 하나로 통일된다.
- 단점: 로컬 설치 속도와 디스크 효율이 pnpm보다 떨어진다.

#### B. 개발 환경에서 pnpm(`packageManager: pnpm@10.14.0`)과 `pnpm-lock.yaml` 사용

- 장점: 로컬 의존성 설치가 빠르고 엄격한 의존성 격리를 제공한다.
- 단점: 기여자가 로컬 개발 시 pnpm을 사용해야 한다.

## 결정

선택지 B를 채택했다.

- `package.json`에 `"packageManager": "pnpm@10.14.0"`을 선언하고 `pnpm-lock.yaml`을 관리한다.
- 이 플러그인은 런타임 `dependencies`를 0개로 유지하고 Paseo 호스트 라이브러리와 개발 도구만 `devDependencies`에 둔다. 따라서 사용자가 데몬의 npm으로 플러그인을 설치할 때 별도의 런타임 의존성 설치나 `npm-shrinkwrap.json`이 필요하지 않다.
- 개발 명령은 `pnpm install`, `pnpm typecheck`, `pnpm test`로 통일하며 정본은 `AGENTS.md`와 `README.md`, `README.ko.md`에 둔다.

## 결과

- 좋아지는 점: 로컬 개발 환경의 설치 속도와 재현성이 높아지면서도 사용자 설치와 레지스트리 배포에 영향을 주지 않는다.
- 감수하는 점: 향후 런타임 `dependencies`를 추가하게 되면 레지스트리 배포 요건에 맞춰 `npm-shrinkwrap.json`이나 번들링 전략을 다시 검토해야 한다.
- 이어서 할 일: 없음.
