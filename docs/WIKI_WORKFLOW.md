# LLM 위키 작성·검토

LLM 위키는 분석 결과와 지식저장소의 원본을 참조해 프로젝트를 설명한다. 외부 AI 클라이언트는 기존 DevAtlas MCP를 사용한다. 서버는 모델을 호출하지 않는다.

## 처음 작성하기

1. `list_projects`와 `get_project_overview`에서 프로젝트와 최신 완료 분석의 ID·Git 브랜치·커밋을 확인한다. 분석이 없다면 쓰기 권한이 있는 클라이언트로 `analyze_project`를 호출한다.
2. `get_code_structure`, `inspect_code_node`, `trace_dependencies`에서 실제 모듈, 심볼과 의존성을 확인한다. 런타임 동작이나 배포 상태를 정적 그래프에서 단정하지 않는다.
3. `list_wiki_pages`와 `get_wiki_page`를 먼저 조회한다. `list_knowledge`, `get_knowledge`, `list_work_sessions`, `get_work_session`으로 기존 문서, 의사결정, 작업·실험 결과를 찾아 원본을 참조한다.
4. 프로젝트에 맞게 문서를 구성한다. 기존 카테고리는 분류, `parentId`는 선택적 계층이며 같은 프로젝트의 문서 ID를 사용한다. 루트부터 저장하고 하위 페이지에 부모 ID를 전달한다. 같은 slug를 재사용할 때는 기존 페이지부터 읽는다.
5. `upsert_wiki_page`로 작성한다. 본문에는 `[[file:…]]`, `[[symbol:…]]`, `[[knowledge:…]]`, `[[session:…]]`, `[[wiki:…]]`를 쓸 수 있다. `sourceKeys`는 코드 근거이고 본문의 코드 링크도 추적한다. 링크를 명시적으로 검증해 저장하려면 `linkedRefs`를 사용한다. 링크 대상 ID/코드 키는 미리 조회한다.
6. 정적 Fact는 분석기가 관리한다. 외부 AI 설명은 `ai_inferred`로 기록하고 확인한 사실과 해석을 본문에서 구분한다. 기존 문서를 직접 인용할 때 `development_doc`와 원본 링크를 사용한다. 도입 의도는 의사결정 자료로 뒷받침하고, 근거가 없으면 미확인으로 적는다.

## 갱신하고 검토하기

- `list_wiki_pages`의 `status: "needs_review"` 또는 `q`로 문서를 찾는다. `get_wiki_page`의 `evidence.snapshotId`와 `evidence.byBlock[블록 ID][코드 키]`를 읽는다.
- 근거 상태는 `current`(기록된 해시 일치), `changed`(해시 불일치), `removed`(최신 완료 그래프에 없음), `unverified`(스냅샷 또는 기준 해시 없음)다. 삭제는 분석 대상에서 빠진 경우도 포함한다. 코드가 다시 나타나도 이전에 기록된 검토 필요 표시를 자동 해제하지 않는다.
- 실제 코드를 다시 조사하고 변경할 블록만 ID와 함께 보낸다. 기존 블록 편집·문서 이동은 `expectedRevision`이 필요하다. 코드가 변경되어 기준을 새로 확인했다면 해당 블록에 `confirmEvidence: true`, 요청에 읽어 둔 `expectedSnapshotId`를 넣는다. 삭제된 근거는 확인할 수 없다. 본문 링크와 `sourceKeys`에서 함께 교체하거나 제거한다.
- 문서와 분석 스냅샷 버전 중 하나라도 바뀌면 최신 내용을 다시 조회한다. 다른 사용자 블록을 그대로 둔다. 미해결 근거가 있으면 `needs_review`가 유지된다. 모든 검토를 마쳤을 때 명시적으로 `status: "published"`를 보낸다.
- REST와 MCP가 같은 upsert 입력과 보호 규칙을 쓴다. 목록 REST는 `category`, `status`, `q`를 지원하고 상세 응답에는 `evidence`가 추가된다. `q`는 기존 FTS5와 한글 부분 검색을 사용하며 후보는 최대 100개다. MCP 도구·리소스 이름과 개수는 유지된다.
- v9은 기존 페이지에 선택적인 `parent_id`만 추가한다. 기존 문서는 루트로 유지된다. 부모를 삭제하면 직계 자식은 루트로 이동하고 내용은 남는다. 프로젝트 간 부모 연결과 순환을 거부한다. 운영 DB 변경 전에는 기존 백업 절차를 따른다.
