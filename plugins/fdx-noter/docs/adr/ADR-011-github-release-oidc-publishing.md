# ADR-011: GitHub Release 트리거와 npm Trusted Publishing(OIDC) 기반 배포

## 상태

승인됨

- 날짜: 2026-12-03
- 정한 사람: 유지보수자

## 맥락

`paseo-annotate`는 1인이 유지보수하는 단일 패키지 플러그인으로, 평소에는 로컬 검증 후 `main`에 직접 커밋하고 배포 시점에만 버전을 올려 GitHub Release와 npm 배포를 수행한다. npm에 새 버전이 올라가면 Paseo 플러그인 레지스트리 봇이 리뷰 PR을 자동으로 열기 때문에, 자잘한 커밋마다 자동 배포되기보다 원하는 시점에 묶어서 배포해야 한다. 또한 로컬 `npm publish`는 2FA 개입이 필요하고 출처 증명(provenance)이 붙지 않는다.

### 선택지

#### A. Changesets + GitHub Actions

- 장점: 패키지별 버전 계산과 PR 기반 변경 로그 작성에 강하다.
- 단점: 모노레포·다인 PR 중심 도구로, 1인 단일 패키지에서는 변경마다 `.changeset/*.md`를 작성하는 마찰만 남고 기존 CIR 문서와 역할이 겹친다.

#### B. release-please + GitHub Actions

- 장점: Conventional Commits 기반으로 Release PR과 `CHANGELOG.md`를 자동 관리한다.
- 단점: 모든 커밋이 형식에 맞춰야 하고, PR 탭에 Release PR이 상시 열려 있어 `main` 직접 커밋 흐름과 마찰이 생긴다.

#### C. GitHub Release 발행 트리거 + npm Trusted Publishing(OIDC)

- 장점: 별도 릴리스 도구·설정 파일이 필요 없고, 배포 시점에 직전 태그와의 diff로 릴리스 노트를 작성해 GitHub Release를 발행하면 클린 CI 검증과 OIDC 기반 무인 `npm publish --provenance`까지 이어진다. 장기 `NPM_TOKEN` 시크릿도 필요 없다.
- 단점: 버전 bump, 태그 생성, GitHub Release 발행은 배포 시점에 직접(또는 에이전트가) 수행해야 한다.

## 결정

선택지 C를 채택했다.

- `.github/workflows/ci.yml`은 `main` push와 PR마다 `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test`, `npm pack --dry-run --ignore-scripts`를 실행한다.
- `.github/workflows/release.yml`은 GitHub Release가 발행(`release: [published]`)될 때 실행되며, 태그 버전과 `package.json`의 `version` 일치를 확인한 뒤 테스트를 통과하면 Node 24 기본 npm의 OIDC Trusted Publishing으로 `npm publish --provenance --access public --ignore-scripts`를 실행한다.
- `AGENTS.md`에는 워크플로 절차를 중복 기재하지 않고 로컬 `npm publish` 금지 및 릴리스 진입점만 1줄로 기록한다.

## 결과

- 좋아지는 점: 평상시 커밋·작업 흐름에 마찰이 없고, 배포 시에는 2FA나 장기 시크릿 없이 재현 가능한 CI 검증과 npm provenance가 보장된다.
- 감수하는 점: 자동 `CHANGELOG.md` 파일은 유지하지 않고 GitHub Releases를 릴리스 노트의 정본으로 삼는다.
- 이어서 할 일: npmjs.com의 `paseo-annotate` 패키지 설정에서 `iicdii/paseo-annotate`의 `release.yml`을 Trusted Publisher로 등록한다.
