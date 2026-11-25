# DevAtlas

**DevAtlas**는 프로젝트 코드베이스 시각화, Git 저장소와 분리된 개발 지식 저장소, 그리고 사실(Fact)과 추론(Inference)을 구분하는 LLM 위키를 하나의 워크스페이스로 통합한 개인 AI 개발 워크스페이스입니다.

Ubuntu 홈서버에서 **Tailscale Private Tailnet**을 통해 상시 운영하며, 데스크톱·노트북·스마트폰과 외부 AI 개발 도구(Claude Code, Cursor, Antigravity 등)가 동일한 서버와 데이터베이스를 공유하도록 설계되었습니다.

---

## 핵심 기능 (Phase 1)

1. **개발 지식 저장소 (`Knowledge Store`)**
   - 프로젝트별 작업 세션, AI 작업 결과, 기술적 의사결정, 실험·임시 자료, 개발 메모 관리
   - 대상 프로젝트 Git 저장소와 완전히 분리된 외부 경로(`DEVATLAS_DATA_DIR`, 기본 `~/.devatlas`)에 SQLite(`WAL` + `FTS5`) 및 첨부 파일 보관
   - 코드 노드·위키 문서와의 양방향 링크 및 전문 검색
2. **코드베이스 시각화 (`3D Interactive Code Graph`)**
   - 정적 코드 분석 우선 (TypeScript/JavaScript Compiler API, Python `web-tree-sitter` WASM, 기타 파일 구조 폴백)
   - Three.js 기반 3차원 인터랙티브 노드 그래프: **직선 연결선 + 방향 화살표**, 디렉터리/모듈 기반 카테고리 그룹화, 카테고리/파일 펼치기·접기, N-hop 집중 탐색(Focus Mode), 소스 코드 미리보기
   - 스마트폰·저전력 기기를 위한 경량 구조 트리 전환 지원
3. **LLM 위키 (`LLM Wiki`)**
   - 프로젝트 개요, 아키텍처, 기능, 모듈, 개발 규칙, 기술적 의사결정, 작업 이력 문서화
   - 블록 단위 출처 구분: `static_analysis`(정적 분석 검증 사실) / `ai_inferred`(AI 추론) / `human_verified`(개발자 작성·검증)
   - 코드 재분석 시 `Fact` 블록 자동 갱신 및 영향받은 추론 블록의 `Stale` 드리프트 자동 감지
4. **원격 & 로컬 MCP 연동 (`@devatlas/mcp`)**
   - Tailnet 홈서버용 **Streamable HTTP (`/mcp`)** + Bearer 스코프 토큰 인증 및 Origin 검증
   - 로컬 AI 도구용 **`stdio` CLI** (`local` 직접 모드 및 `remote` 홈서버 프록시 모드)

---

## 빠른 시작 (로컬 개발)

### 요구 사항
- Node.js `>= 24.0.0` (내장 `node:sqlite` 사용, 별도 C++ 네이티브 빌드 불필요)
- npm `>= 10`

### 설치 및 빌드
```bash
npm install
npm run build
```

### 실행
```bash
# 1) 프로덕션 통합 서버 실행 (API + 빌드된 웹 UI + /mcp 통합 서빙)
npm run start

# 2) 개발 모드 (별도 터미널)
npm run dev:server
npm run dev:web
```

최초 기동 시 `DEVATLAS_AUTH_MODE=token`(기본값) 상태에서 활성 토큰이 없으면 초기 관리자 토큰(`dat_...`)이 터미널에 1회 출력됩니다. 웹 로그인 및 원격 MCP 연결에 사용하세요.

---

## 환경 변수 설정

하드코딩된 주소·포트·경로 없이 모든 운영 설정을 환경변수로 주입합니다. (`.env.example` 참고)

| 변수명 | 기본값 | 설명 |
| --- | --- | --- |
| `DEVATLAS_HOST` | `127.0.0.1` | 바인딩 호스트 (홈서버 Tailnet에서는 Tailscale IP 지정) |
| `DEVATLAS_PORT` | `3000` | HTTP / SPA / API / `/mcp` 포트 |
| `DEVATLAS_DATA_DIR` | `~/.devatlas` | SQLite DB 및 첨부 Artifact 저장 디렉터리 |
| `DEVATLAS_PROJECTS_BASE_DIR` | *(미설정)* | 설정 시 해당 경로 하위 프로젝트만 등록·열람 허용 |
| `DEVATLAS_AUTH_MODE` | `token` | `token` 또는 `disabled` (비-루프백 호스트에서는 `disabled` 차단) |
| `DEVATLAS_BOOTSTRAP_TOKEN` | *(미설정)* | 최초 기동 시 시드할 관리자 토큰 |
| `DEVATLAS_COOKIE_SECURE` | `auto` | 세션 쿠키 Secure 속성 (`auto` / `true` / `false`) |
| `DEVATLAS_ALLOWED_ORIGINS` | *(동일 출처)* | 허용 Origin 콤마 구분 목록 |
| `DEVATLAS_TRUST_PROXY` | `false` | `tailscale serve` 등 신뢰 역방향 프록시 뒤 운영 시 `true` |

---

## MCP 연결 예시

### 1. 원격 Streamable HTTP (Tailnet 홈서버 권장)
```json
{
  "mcpServers": {
    "devatlas": {
      "url": "https://<your-homeserver>.<tailnet>.ts.net/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_DEVATLAS_TOKEN>"
      }
    }
  }
}
```

### 2. `stdio` 원격 브리지 (`stdio` 전용 클라이언트 → 홈서버 `/mcp`)
```json
{
  "mcpServers": {
    "devatlas": {
      "command": "node",
      "args": ["C:/Projects/DevAtlas/packages/mcp/dist/stdio.js", "--mode=remote"],
      "env": {
        "DEVATLAS_SERVER_URL": "https://<your-homeserver>.<tailnet>.ts.net",
        "DEVATLAS_API_TOKEN": "<YOUR_DEVATLAS_TOKEN>"
      }
    }
  }
}
```

---

## 검증 명령

```bash
npm run typecheck
npm run build
npm run test
```
