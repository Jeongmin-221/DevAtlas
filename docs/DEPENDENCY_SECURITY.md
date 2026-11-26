# Phase 1C+ 의존성 보안 검증

2026-11-26, 기준 e9f8d1d. 전용 Node 24.22.3 / npm 11.19.1 사용. 기존 1C 기록과 현재 audit 모두 Critical 2 / High 2 / Moderate 3이었다. 다음의 취약 패키지 7개를 대상으로만 변경했고, 강제 audit fix나 프레임워크 교체는 하지 않았다.

| 패키지 | 구버전 → 설치 버전 | 경로·노출 조건 | 최소 수정·선택 이유 |
|---|---|---|---|
| @fastify/static | 8.3.0 → 10.1.9 | 직접 운영 의존성. 공개 web/dist 등록. 목록·allowedPath 가드를 사용하지 않지만 경로 우회 권고가 존재 | 자체 권고는 10.1.2까지 수정, audit의 간접 의존성 포함 범위는 <=10.1.8. 10.1.9는 Fastify 5.x 지원. 11은 선택하지 않음 |
| glob | 11.1.0 → 14.0.6 | static 간접 운영 의존성. 고정 glob으로 공개 dist를 시작 시 탐색. 외부 AbortSignal 입력 없음 | 취소 우회 수정 최소 14.0.2. static의 ^14 범위 안에서 해결 |
| minimatch | 10.2.6 → 11.0.9 | glob 간접 운영 의존성. 사용자 glob을 받지 않음 | 패턴 증폭 DoS 수정 최소 11.0.1. glob의 ^11 범위 안에서 해결 |
| vitest | 3.2.7 → 4.1.12 | 직접 개발 의존성. vitest run만 사용, 공개 테스트 UI 서버 없음 | 파일 열람 권고 최소 4.1.11, mocker 추가 권고까지 맞추려 4.1.12. 5는 선택하지 않음 |
| @vitest/mocker | 3.2.7 → 4.1.12 | Vitest 간접 개발 의존성. 개발 서버의 mock 등록 엔드포인트 노출 필요 | 파일 읽기·코드 삽입 수정 최소 4.1.12 |
| tinypool | 1.1.1 → 제거 | Vitest 간접 개발 의존성. prototype pollution 및 worker 옵션 조건 필요 | 수정 최소 2.1.2. Vitest 4.1.12가 이 패키지를 더 이상 사용하지 않아 제거됨 |
| zod | 3.25.76 → 4.6.6 | shared/core/server/mcp 직접 운영 의존성. 인증된 REST/MCP 입력 검증. 크기 제한만으로 완전한 면책 불가 | 컬렉션 메모리 소모 수정 최소 4.6.6. 3.x 수정판이 없어 필요한 메이저 변경 |

공식 권고:
- [static 경로 가드 우회](https://github.com/advisories/GHSA-83w8-p2f5-377r), [비정규 경로](https://github.com/advisories/GHSA-8pvw-jcv7-9cmj), [정적 플러그인 10.1.9](https://github.com/fastify/fastify-static/releases/tag/v10.1.9)
- [glob 취소 우회](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4), [minimatch 증폭](https://github.com/advisories/GHSA-g3hv-75wg-m249)
- [Vitest 파일 읽기](https://github.com/advisories/GHSA-82fw-gwwq-j7x9), [mocker 코드 삽입](https://github.com/vitest-dev/vitest/security/advisories/GHSA-qxg6-89mg-rqv8), [tinypool](https://github.com/advisories/GHSA-85c8-ppgw-ccpr)
- [Zod 메모리 소모](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5), [Zod 4 이행 안내](https://zod.dev/v4/changelog)

## 호환성 및 검증 경계

Zod의 단일 인자 record를 명시적 문자열 키 record로 변경했다. 기존 데이터 형식·REST 경로·MCP 도구·오류 응답 구조는 유지했다. SDK 1.32.2의 peer 범위는 Zod ^3.25 또는 ^4이며 SDK 버전을 올리지 않았다. 모든 직접 Zod 선언을 맞춰 구버전 중복과 타입 불일치를 제거했다. 정적 플러그인의 Fastify 5.x 선언과 실제 SPA/인증/첨부 응답을 검증한다. Vitest 기존 assertion과 43개 테스트를 유지한다.

기존 React, Three.js, Fastify 프레임워크 및 애플리케이션 아키텍처는 유지한다. 설치 스크립트를 자동 실행하거나 전역 허용 정책을 변경하지 않았다. 패키지별 patch/minor만으로 해결되지 않아 위 세 직접 패키지의 필요한 메이저 경계만 이동했다. lockfile은 유지·갱신했으며 삭제·전체 최신화하지 않았다.

업데이트 후 npm audit 결과는 모든 심각도 0이다. 이는 해당 시점 레지스트리의 알려진 권고 집계이며 모든 잠재 취약점 부재의 증명은 아니다. 운영 DB나 서버 설정은 변경하지 않는다. 향후 배포 시에도 기존 DB/첨부 백업과 1C 업그레이드 정책을 따른다.
