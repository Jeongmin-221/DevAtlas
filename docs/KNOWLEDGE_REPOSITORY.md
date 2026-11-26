# Phase 1D 지식저장소 계약

## 작업 세션과 v8 업그레이드

`work_sessions`는 프로젝트의 작업 묶음이다. 기존 `KnowledgeType=session`은 과거 세션 기록 자료로 그대로 보존하며 새 세션으로 강제 변환하지 않는다. 자료의 `sessionId`는 null이거나 같은 프로젝트 세션 하나다. 관계는 FK와 프로젝트 검증 트리거로 보호한다. 세션 종료는 상태만 바꾸며, 명시적 삭제는 소속을 해제하고 자료 ID·본문·첨부·작성 정보·다른 자료 링크를 보존한다. 세션 자체에 연결한 EntityLink만 삭제한다.

v8은 세션 테이블과 자료의 session_id, execution_json, revision을 추가한다. v7 기존 행은 sessionId=null, execution={}, revision=1로 읽힌다. 기존 위키·코드·FTS·링크 생성원 및 상태를 재작성하지 않는다. 실제 운영 DB를 열지 않고 격리 v7 DB의 기존 자료·첨부·위키·링크·FTS 보존을 테스트한다. 업그레이드 전 DB/첨부 백업, 구버전 프로세스 종료, 새 바이너리 일괄 적용이 필요하며 구버전 동시 실행은 지원하지 않는다.

## REST 및 편집 충돌

프로젝트의 `/api/v1/projects/:project/sessions`에 목록 GET과 생성 POST, `/:id`에 상세 GET·편집 PATCH·삭제 DELETE를 제공한다. 상세에는 소속 자료와 관련 링크가 포함된다. 상태는 active/closed이고 목록은 최근 수정 순서다. 편집은 expectedRevision, 삭제는 query expectedRevision을 요구한다. 다른 프로젝트 세션은 조회·연결할 수 없다.

자료 생성은 기존 계약에 선택적 sessionId/execution을 추가한다. 자료 편집 PATCH에는 읽은 자료의 expectedRevision이 필요하다. 누락은 428, 오래된 값은 409다. 이는 동시 편집 데이터 손실 방지를 위한 쓰기 계약 강화이며 이전 클라이언트도 먼저 GET 후 revision을 보내야 한다. UI는 편집을 시작한 대상과 revision을 보관하고 충돌 시 초안을 지우지 않는다. 기존 회귀 테스트의 assertion은 유지하고 편집 입력에 현재 revision만 추가했다.

자료 이동·연결 해제는 기존 PATCH의 sessionId/NULL을 사용한다. 자료·검색·링크 변경은 같은 트랜잭션이며 첨부 추가도 직렬화해 다른 클라이언트의 첨부를 덮어쓰지 않는다. 첨부 추가·자동 수집 문서 변경·세션 삭제에 따른 소속 변경도 자료 revision을 올려 오래된 편집을 거부한다.

execution은 선택적인 구조화 기록이다. author/tool/model, gitCommit, files, tests(name/status/details), occurredAt을 저장할 수 있으며 요약/상세는 기존 summary/contentMd를 재사용한다. 입력된 모델/작성자 정보는 외부 도구의 기록이며 실행 사실이나 검증된 신원의 증명이 아니다. 실제 연결은 검증된 EntityLink를 사용한다. 일반 메모에는 execution을 요구하지 않는다. 직접 LLM 호출이나 자동 수집기를 추가하지 않는다.

## 목록과 검색

기존 자료 유형을 사용한다. 작업 계획은 개발 문서의 `planning_requirements` 분류로, 오류·해결 기록은 QA 문서 또는 태그가 붙은 메모로 저장할 수 있다.

`GET /knowledge`는 `sessionId`(미소속은 `none`), `type`, `status`, `docCategory`, `tag` 또는 쉼표 구분 `tags`, `q`, `from`, `to`, `dateField`, `sortBy`, `sortOrder`, `limit`, `offset`을 조합한다. 태그는 모두 정확히 일치해야 한다. 날짜만 지정한 경우 UTC 기준 해당 날짜 전체를 포함한다. 기본 날짜 필드는 수정일이고 기본 정렬은 수정일 내림차순이다. 필터는 제한 개수를 적용하기 전에 처리한다. 세션 상세 자료 목록은 최대 500개이며 더 큰 목록은 자료 API에서 페이지를 나눈다.

FTS5와 한글 부분 문자열 검색을 사용한다. 프로젝트 통합 검색은 기존 코드·위키 검색을 포함하며 자료 전용 필터를 적용하면 지식 자료만 반환한다. 검색 결과에는 프로젝트명과 해당하는 세션·자료 유형이 포함된다.

## MCP

기존 도구 이름과 리소스 경로를 유지한다. `save_knowledge`에 `sessionId`, `execution`을 추가하고 `list_knowledge`에서 같은 자료 필터를 받는다. MCP에서는 여러 태그를 배열로 지정하고 미소속은 `sessionId: null`이다. `update_knowledge`는 최신 `expectedRevision`을 전달해야 한다. 코드·위키·세션 관계는 기존 `linkedRefs`, `link_entities`, `get_knowledge`로 생성·조회한다.

- `list_work_sessions`는 프로젝트와 선택적 상태로 최근 세션을 조회한다.
- `get_work_session`은 상세와 링크를 조회한다. 소속 자료를 검색하려면 `list_knowledge`에 세션 ID를 전달한다.
- `manage_work_session`은 `change.operation`으로 create/update/delete를 받는다. 수정과 삭제에는 세션 ID와 revision이 필요하다.
- `devatlas://project/{slug}/sessions/{id}`는 읽기 전용 JSON 세션 리소스다.

HTTP와 원격 브리지는 읽기·쓰기 토큰 정책을 공유한다. local stdio는 기존대로 서버 계정의 로컬 DB 접근 권한으로 실행된다.

## 관계 그래프

기존 도서관과 별도의 2D SVG 탐색 화면이다. 프로젝트 범위 `GET /knowledge-graph?type=knowledge&id=…&depth=2`에서 자료·세션을 시작점으로 주변 관계를 조회한다. DB에 저장된 EntityLink와 자료의 세션 소속을 사용한다. 방향 화살표와 관계 유형, 선택 강조, 세션별·유형별 보기, 자료·세션·위키·코드 상세 이동을 제공한다. 삭제된 코드 근거는 기존 missing 상태를 표시한다.

탐색 깊이는 1~3이며 60개 노드와 180개 엣지까지 제공한다. 한도에 도달하면 화면에 표시하며, 선택 노드를 기준으로 주변 탐색을 다시 시작할 수 있다. 방문 집합으로 순환 관계를 처리한다.
