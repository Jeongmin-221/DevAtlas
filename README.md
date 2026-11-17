# DevAtlas

로컬 TypeScript/JavaScript 코드베이스의 구조(파일·함수·컴포넌트·import/export·호출 관계)를 **정적 분석**해
SQLite에 저장하고, **React Flow 웹 UI**로 시각화하며, **MCP**로 Codex·Claude Code 같은 AI 클라이언트에 제공하는 오픈소스 개발자 도구입니다.

- 모든 데이터는 로컬에만 저장됩니다. 외부 LLM API나 클라우드 서비스를 쓰지 않습니다.
- 분석 대상 저장소는 **읽기만** 합니다(`git ls-files` + 파일 읽기). 대상 프로젝트의 파일이나 Git 상태는 바뀌지 않습니다.
- DB는 Git 저장소 바깥인 `~/.devatlas/devatlas.db`에 둡니다(`DEVATLAS_DB` 환경 변수로 변경 가능).

## 현재 단계 (수직 기능 1차)

`프로젝트 등록 → 정적 분석 → 코드 관계 조회(MCP/HTTP) → 시각화`가 끝까지 동작하는 최소 버전입니다.

| 영역 | 내용 |
| --- | --- |
| 프로젝트 등록 | Git 작업 트리 안의 로컬 디렉터리 등록(모노레포 하위 패키지 경로도 가능) |
| 정적 분석 | TypeScript Compiler API(`typescript@6`, 안정적인 JS API를 제공하는 마지막 버전) + TypeChecker |
| 추출 노드 | `file`, `module`(외부 패키지), `function`, `class`, `method`, `component` |
| 추출 관계 | `imports`(정적 import, `export … from`, 리터럴 `import()`/`require()`), `calls`(호출·`new`), `renders`(JSX) |
| 시각화 | 호출 그래프 / 파일 import 그래프, 심볼 검색, 포커스(깊이 1~4), 상세 패널 |
| MCP | 프로젝트 등록·분석, 심볼 검색, 심볼 상세, 호출 계층, 파일 의존성 |

### 분석 원칙과 한계

- **추측하지 않습니다.** 호출 대상은 TypeChecker가 선언을 확정한 경우에만 연결합니다.
  `obj[name]()`, `any` 타입 값에 대한 호출, 콜백으로 넘긴 함수, 인터페이스 타입을 통한 메서드 호출처럼
  정적으로 확정할 수 없는 호출은 연결하지 않고 `unlinkedCalls` 개수로만 집계합니다(외부 라이브러리 호출 포함).
- 심볼은 파일 최상위 선언(함수, 함수를 담은 변수, 클래스)과 클래스 멤버 메서드를 추적합니다.
  중첩 함수 내부의 호출은 가장 가까운 추적 대상 심볼(없으면 파일)에 귀속됩니다.
- 컴포넌트 판별: 이름이 대문자로 시작하고 JSX를 반환/포함하는 함수(`memo`/`forwardRef` 래핑 포함), 또는 `…Component`를 상속하고 JSX를 포함하는 클래스.
- 경로 별칭 등 모듈 해석은 프로젝트 루트의 `tsconfig.json`을 사용합니다. 루트에 없으면 기본값(`bundler` 해석)을 씁니다.
- 실행 흐름 타임라인과 런타임 추적은 아직 구현하지 않았습니다.

## 설치 및 빌드

Node.js 22.13 이상이 필요합니다(내장 `node:sqlite` 사용, Node 24에서 검증).

```bash
npm install
npm run build
```

## 사용법

### CLI

```bash
node dist/src/cli.js add C:/path/to/repo            # 등록 + 분석
node dist/src/cli.js add ./packages/web --name web   # 하위 디렉터리를 별도 프로젝트로 등록
node dist/src/cli.js analyze <id|이름|경로>           # 다시 분석 (기존 그래프 교체)
node dist/src/cli.js list
node dist/src/cli.js remove <id|이름|경로>
```

`npm link`를 하면 `devatlas add …`처럼 쓸 수 있습니다.

### 웹 UI

```bash
npm start   # = node dist/src/cli.js web --port 4317
```

`http://127.0.0.1:4317`에 접속합니다. 서버는 127.0.0.1에만 바인딩되고, Host 헤더 검사와 JSON 전용 POST로
다른 사이트가 브라우저를 통해 API를 호출하는 것을 막습니다.

- **Call graph**: 함수·메서드·클래스·컴포넌트 사이의 `calls`(파랑)/`renders`(보라 점선)
- **File imports**: 파일 간 import, `packages`를 체크하면 외부 패키지 노드까지 표시
- 노드 클릭 → 상세 패널(위치, 시그니처, 호출/피호출, 멤버), 더블클릭 또는 검색 결과 클릭 → 해당 심볼 중심으로 포커스
- 노드가 400개를 넘으면 연결이 많은 노드만 표시하므로, 검색으로 포커스해서 보세요.

UI 개발 시에는 `npm start`를 켠 상태에서 `npm run dev:web`(Vite, `/api` 프록시)을 사용합니다.

### MCP 서버

stdio 서버입니다: `node <DevAtlas 경로>/dist/src/cli.js mcp`

**Claude Code**

```bash
claude mcp add devatlas -s user -- node C:/Projects/DevAtlas/dist/src/cli.js mcp
```

**Codex** (`~/.codex/config.toml`)

```toml
[mcp_servers.devatlas]
command = "node"
args = ["C:/Projects/DevAtlas/dist/src/cli.js", "mcp"]
```

또는 `codex mcp add devatlas -- node C:/Projects/DevAtlas/dist/src/cli.js mcp`.

| 도구 | 설명 |
| --- | --- |
| `list_projects` | 등록된 프로젝트와 마지막 분석 요약 |
| `register_project` | 로컬 Git 디렉터리 등록(기본적으로 즉시 분석) |
| `analyze_project` | 다시 분석 |
| `search_symbols` | 이름(부분 일치)으로 함수/클래스/메서드/컴포넌트/파일 검색 |
| `get_symbol` | 심볼 상세 + 직접 관계(calls/renders/imports 양방향) |
| `get_call_hierarchy` | 호출자(callers) 또는 피호출자(callees)를 N단계까지 탐색 |
| `get_file_dependencies` | 파일의 선언 심볼, import 대상, 이 파일을 import하는 파일 |

`project` 인자는 id·이름·경로를 받습니다. 생략하면 MCP 서버의 작업 디렉터리를 포함하는 프로젝트를 씁니다
(클라이언트가 서버를 프로젝트 디렉터리에서 실행하는 경우). 심볼은 노드 id, `src/a.ts#fn`, `src/a.ts#Class.method` 같은 qualified name,
또는 고유한 이름으로 지정합니다. 이름이 여러 곳에 있으면 후보 목록을 돌려줍니다.

## 데이터 모델

`src/db.ts` (`PRAGMA user_version` 기반 마이그레이션)

- `projects(id, name, root_path, created_at, analyzed_at, analysis_stats)`
- `nodes(id, project_id, kind, name, qualified_name, file_path, parent_id, start_line, end_line, exported, signature)`
- `edges(id, project_id, kind, source_id, target_id, line, count, detail)`. 같은 (kind, source, target)의 여러 호출 지점은 한 행으로 합치고 `count`로 셉니다.

다시 분석하면 해당 프로젝트의 노드·엣지를 통째로 교체하므로 **노드 id는 분석할 때마다 바뀝니다.** 오래 쓸 참조에는 `qualified_name`을 사용하세요.

## 구조

```
src/
  db.ts         SQLite 연결 + 스키마 마이그레이션
  analyzer.ts   TypeScript Compiler API 기반 정적 분석
  store.ts      프로젝트 등록, 분석 결과 저장, 검색/관계/그래프 질의
  mcp.ts        MCP stdio 서버
  web.ts        로컬 HTTP API + 정적 UI 서빙
  cli.ts        CLI 진입점
web/            React + Vite + React Flow UI
test/           node:test 테스트와 분석용 fixture
scripts/mcp-smoke.mjs   MCP SDK 클라이언트로 서버를 띄워 전체 도구를 호출하는 점검 스크립트
```

## 검증

```bash
npm test                                  # 분석 결과 / 동적 호출 미연결 / DB 재오픈 후 조회
node scripts/mcp-smoke.mjs [프로젝트경로] [검색어]   # stdio MCP 서버 E2E 점검
```

## 로드맵

1. ~~로컬 Git 프로젝트 등록 및 코드베이스 탐색~~
2. ~~TS/JS 정적 분석: 파일·함수·컴포넌트·import/export 관계~~ (1차)
3. ~~정적으로 확인 가능한 함수 호출 관계~~ (1차)
4. ~~React Flow 기반 시각화~~ (1차)
5. ~~MCP 함수 검색 및 관계 조회~~ (1차)
6. 프로젝트·작업 세션별 지식 저장 및 검색 (SQLite FTS5, 코드 노드의 `qualified_name`과 연결): 후속 단계
7. 증분 분석, 디렉터리 단위 그룹핑, 대형 저장소용 그래프 요약
8. 실행 흐름 타임라인 / 런타임 추적: 이후 검토

## License

MIT
