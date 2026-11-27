# Phase 1C 안정화 계약

## 위키 갱신

기존 POST `/api/v1/projects/:project/wiki`와 MCP `upsert_wiki_page`를 유지한다.

- 기본 `operation: merge`: ID가 있는 블록만 제자리에서 수정하고 ID 없는 블록은 추가한다. 생략한 블록은 삭제하지 않는다.
- 페이지 응답의 `revision`을 `expectedRevision`으로 전달한다. 기존 블록 수정에는 필수이며, 누락하면 HTTP 428, 오래된 값이면 409다. MCP는 같은 원인의 명시적 도구 오류를 반환한다.
- revision 없는 기존 클라이언트는 새 블록 추가만 가능하다. 기존 페이지 제목·상태·분류는 변경하지 않는다.
- `operation: delete_blocks`와 `deleteBlockIds`는 명시적 블록 삭제다. `replace`는 편집 가능 블록의 명시적 전체 교체다. 둘 다 revision이 필수다.
- 정적 분석 블록은 분석기만 수정한다. MCP는 사용자/문서 블록 수정·삭제 및 페이지 전체 교체를 할 수 없다. 기존 AI 블록 수정에도 revision이 필요하다.
- 변경하지 않은 블록의 ID, 순서, 작성자, 출처, 근거 해시, stale 상태, 수정 시각을 보존한다. 위키·검색·링크 쓰기는 하나의 동기 트랜잭션이다.
- UI는 편집 시작 시의 revision과 대상 블록 ID를 보낸다. 충돌 시 입력을 유지하고 오류를 표시한다.

v5 마이그레이션은 `wiki_pages.revision`과 `wiki_blocks.created_by/updated_by`만 추가한다. 기존 행은 그대로 두고 과거 작성자는 추측하지 않고 `legacy`로 기록한다. 실제 운영 DB를 열어 적용하지 않고 v4 격리 DB의 업그레이드·재시작을 테스트한다. 업그레이드 전에는 DB와 첨부를 함께 백업해야 한다.

## 파일 및 첨부

스캐너와 소스 미리보기는 shared의 `isSensitiveFile` 정책을 공유한다. 미리보기는 요청 경로와 symlink 해석 후 경로 모두 검사하며, 프로젝트의 실제 루트가 허용 경로 안에 있어야 한다. 민감 파일 제한은 토큰 스코프로 해제할 수 없다.

첨부는 기존 바이트와 메타데이터를 유지하되 클라이언트 MIME을 실행 정책에 사용하지 않는다. 모든 유형을 `application/octet-stream`, `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, sandbox CSP로 다운로드한다. 현재 인라인 예외는 없다.

## 작업 소유권 및 게시

v6는 작업 소유 프로세스, jobs/snapshots의 owner_id, 프로젝트별 분석 잠금만 추가한다. 정상 소유자는 다른 core/stdio가 시작되어도 유지된다. Linux에서는 PID뿐 아니라 부팅 ID와 프로세스 시작 시각을 비교해 PID 재사용을 구분한다. 종료가 확인된 소유자의 작업·잠금만 복구하며 주기적으로 재검사한다. 명시적으로 닫은 core는 자신의 작업만 중단 처리한다. 이 SQLite 저장소는 단일 호스트용이며 다른 호스트의 프로세스 상태를 추측해서 중단하지 않는다.

이전 버전의 owner 없는 행에는 5분 유예를 적용한다. 업그레이드 시 구버전 프로세스를 종료하고 백업 후 새 바이너리를 함께 적용해야 한다. 구버전과 신버전의 동시 운영은 지원하지 않는다.

파일 스캔·AST 계산은 쓰기 트랜잭션 밖에서 수행한다. `running` 스냅샷은 게시되지 않은 시도이며, 그래프·FTS·문서·월드·외부 서비스·위키의 쓰기가 모두 커밋될 때만 `completed`로 게시된다. 중첩 서비스 쓰기는 savepoint로 묶는다. 실패 시 게시 쓰기를 롤백한 뒤 실패 정보만 기록한다. 게시 시점의 사용자 데이터를 읽어 갱신하므로 분석 시작 시점의 오래된 DB 사본으로 사용자의 최신 편집을 되돌리지 않는다.

한 프로젝트에서 겹치는 분석은 409로 거부한다. 잠금은 정상 완료·실패 시 해제하고 소유 프로세스가 죽으면 복구한다. 다른 프로젝트의 기존 데이터를 초기화하지 않는다.

## 엔티티 링크 수명 주기

v7은 기존 링크를 삭제하지 않고 `status`와 별도 `entity_link_origins` 테이블을 추가한다. 과거 링크는 생성 의도를 추측할 수 없어 모두 `manual`로 보존한다. 새 링크는 `manual`(명시적 API), `inline`(본문), `evidence`(위키 코드 근거)를 각각 기록한다. 한 링크가 여러 생성원을 가질 수 있다. 본문/근거 변경은 해당 생성원만 제거하며 수동 생성원이 남으면 링크도 유지한다. 따라서 과거부터 남아 있던 모호한 자동 링크는 자동 삭제하지 않는다.

명시적 REST/MCP 링크는 양 끝이 같은 프로젝트에 실제 존재해야 한다(400). 위키 slug는 ID로 정규화한다. 아직 해석되지 않는 본문 표기는 그대로 보존하되 새 유령 링크를 만들지 않는다. 코드가 없어지면 기존 링크와 사용자 내용은 유지하고 API의 `status: missing`으로 표시하며 코드가 돌아오면 재활성화한다. 위키의 해시 근거는 별도로 stale 처리한다. 사용자가 지식/위키 엔티티를 명시적으로 삭제하면 연결 링크를 삭제하되 반대편 엔티티의 본문은 지우지 않는다. 생성 링크 동기화와 지식/위키·검색 쓰기는 같은 트랜잭션에 포함한다.

자기 호출·상호 호출·순환 import 엣지는 원본 그래프에 보존한다. N-hop은 방문 집합과 최대 깊이 5로 종료한다. 자기 엣지의 별도 시각화 디자인은 이번 변경 범위에 포함하지 않는다.

## 깨끗한 설치 후 검증

DevAtlas 전용 Node.js 24의 bin을 해당 명령의 PATH 앞에 둔다. 공통 셸/시스템 런타임은 변경하지 않는다.

```sh
npm ci
npm run verify
```

`verify`는 `build → typecheck → test` 순서다. 내부 workspace가 서로의 `dist/*.d.ts`를 참조하므로 설치 직후 단독 `typecheck`보다 빌드가 먼저 필요하다. 기존 스크립트 의미는 유지한다. `build`의 순서는 shared → analyzer → core → mcp → server → web이다. 의존성/lockfile 업그레이드는 하지 않는다.

태양계는 로딩·오류·빈 프로젝트 상태에선 렌더러를 생성하지 않는다. 컨테이너가 생기는 준비 상태 변경을 따라 생성/정리하고, 종료 시 RAF·ResizeObserver·이벤트·컨트롤·씬 리소스·캔버스를 해제한다. 브라우저 회귀 검증은 최초 진입, 목록↔3D 3회, Code World↔태양계, 새로고침에서 캔버스 1개와 실제 WebGL 픽셀을 확인한다. 소프트웨어 WebGL 검증은 실제 GPU/모바일 성능을 보장하지 않는다.

## 의존성 경고 조사 (2026-11-26)

현재 lockfile을 대상으로 `npm audit --json`에서 7개 패키지 경고(Critical 2 / High 2 / Moderate 3)를 확인했다. 이 수치는 패키지 집계이며 재현한 원격 공격 건수가 아니다. 의존성 변경은 별도 보안 유지보수 작업으로 분리한다. 보안 경고가 해소된 상태로 간주하지 않는다.

- `glob@11.1.0`은 `@fastify/static@8.3.0`의 간접 의존성이다. 지원 종료 메시지 외에 AbortSignal 취소 우회 경고가 있다. 애플리케이션은 사용자가 제공한 glob/AbortSignal을 직접 실행하지 않는다. [유지보수자 권고](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4).
- `@fastify/static`의 경로/가드 우회 경고도 있다. 현재 정적 root는 공개 web/dist이고 `wildcard:false`, 목록 기능·`allowedPath` 기반 비밀 파일 보호를 사용하지 않는다. 업로드/프로젝트 데이터는 이 root 밖이며 별도 인증 API로 제공한다. 현재 설정에서 동일 공격을 재현했다고 판단하지는 않지만 공개 배포 전 호환 업그레이드를 우선 검토한다. [경로 우회 권고](https://github.com/advisories/GHSA-83w8-p2f5-377r).
- `zod` 메모리 소모 경고는 REST/MCP 입력에 관련되어 우선 검토한다. 입력 크기 제한이 있어도 완전한 면책으로 해석하지 않는다. [권고](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5).
- 개발 의존성 `vitest`/`@vitest/mocker`/`tinypool` 경고는 테스트 서버 노출·prototype pollution 등 선행 조건을 검토해야 한다. 이번에는 격리된 `vitest run`만 실행했고 테스트 UI 서버를 공개하지 않았다. [tinypool 권고](https://github.com/advisories/GHSA-85c8-ppgw-ccpr). `minimatch` 경고도 함께 후속 점검한다.
- npm 11의 install-scripts 경고는 `esbuild@0.28.2`, `esbuild@0.25.12` postinstall 승인이 기록되지 않았다는 뜻이다. 현재 Linux 플랫폼 바이너리로 전체 빌드가 성공했다. 설치 정책이나 허용 목록을 전역 변경하지 않았다. 다른 플랫폼/선택 의존성 생략 환경은 별도 확인이 필요하다.
- Vite의 500 kB 초과 청크 경고는 남아 있다. 기능 실패는 없으며 코드 분할/성능 최적화는 별도 작업이다.
