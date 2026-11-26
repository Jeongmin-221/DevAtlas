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
