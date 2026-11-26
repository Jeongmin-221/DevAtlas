# Phase 1D 지식저장소 계약

## 작업 세션과 v8 업그레이드

`work_sessions`는 프로젝트의 작업 묶음이다. 기존 `KnowledgeType=session`은 과거 세션 기록 자료로 그대로 보존하며 새 세션으로 강제 변환하지 않는다. 자료의 `sessionId`는 null이거나 같은 프로젝트 세션 하나다. 관계는 FK와 프로젝트 검증 트리거로 보호한다. 세션 종료는 상태만 바꾸며, 명시적 삭제는 소속을 해제하고 자료 ID·본문·첨부·작성 정보·다른 자료 링크를 보존한다. 세션 자체에 연결한 EntityLink만 삭제한다.

v8은 세션 테이블과 자료의 session_id, execution_json, revision을 추가한다. v7 기존 행은 sessionId=null, execution={}, revision=1로 읽힌다. 기존 위키·코드·FTS·링크 생성원 및 상태를 재작성하지 않는다. 실제 운영 DB를 열지 않고 격리 v7 DB의 기존 자료·첨부·위키·링크·FTS 보존을 테스트한다. 업그레이드 전 DB/첨부 백업, 구버전 프로세스 종료, 새 바이너리 일괄 적용이 필요하며 구버전 동시 실행은 지원하지 않는다.

## REST 및 편집 충돌

프로젝트의 `/api/v1/projects/:project/sessions`에 목록 GET과 생성 POST, `/:id`에 상세 GET·편집 PATCH·삭제 DELETE를 제공한다. 상세에는 소속 자료와 관련 링크가 포함된다. 상태는 active/closed이고 목록은 최근 수정 순서다. 편집은 expectedRevision, 삭제는 query expectedRevision을 요구한다. 다른 프로젝트 세션은 조회·연결할 수 없다.

자료 생성은 기존 계약에 선택적 sessionId/execution을 추가한다. 자료 편집 PATCH에는 읽은 자료의 expectedRevision이 필요하다. 누락은 428, 오래된 값은 409다. 이는 동시 편집 데이터 손실 방지를 위한 쓰기 계약 강화이며 이전 클라이언트도 먼저 GET 후 revision을 보내야 한다. UI는 편집을 시작한 대상과 revision을 보관하고 충돌 시 초안을 지우지 않는다. 기존 회귀 테스트의 assertion은 유지하고 편집 입력에 현재 revision만 추가했다.

자료 이동·연결 해제는 기존 PATCH의 sessionId/NULL을 사용한다. 자료·검색·링크 변경은 같은 트랜잭션이며 첨부 추가도 직렬화해 다른 클라이언트의 첨부를 덮어쓰지 않는다. 첨부 추가·자동 수집 문서 변경·세션 삭제에 따른 소속 변경도 자료 revision을 올려 오래된 편집을 거부한다.

execution은 선택적인 구조화 기록이다. author/tool/model, gitCommit, files, tests(name/status/details), occurredAt을 저장할 수 있으며 요약/상세는 기존 summary/contentMd를 재사용한다. 입력된 모델/작성자 정보는 외부 도구의 기록이며 실행 사실이나 검증된 신원의 증명이 아니다. 실제 연결은 검증된 EntityLink를 사용한다. 일반 메모에는 execution을 요구하지 않는다. 직접 LLM 호출이나 자동 수집기를 추가하지 않는다.
