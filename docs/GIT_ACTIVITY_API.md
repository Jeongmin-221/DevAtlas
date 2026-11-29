# Git 활동 API (읽기 전용)

모바일 앱 [DevAtlas-Mobile](https://github.com/Jeongmin-221/DevAtlas-Mobile)(비공개)의 홈 대시보드 · 태양계 목록이 사용한다.
모바일 화면 코드는 그 저장소에만 있고, DevAtlas에는 서버 API만 있다.

`GET /api/v1/projects/:projectId/git/activity?days=1-90` (read 스코프)

```json
{ "activity": {
  "available": true, "reason": null,
  "branch": "main", "upstream": "origin/main",
  "ahead": 1, "behind": 0, "dirtyFiles": 2,
  "lastPushAt": "2026-11-30T03:12:00.000Z",
  "total": 7,
  "daily": [{ "date": "2026-11-24", "count": 1 }]
} }
```

- `daily`: 원격 추적 브랜치(`@{u}`)에 올라간 커밋을 커미터 날짜(서버 로컬 날짜)별로 센 값, 머지 커밋 제외. 원격이 없으면 로컬 HEAD 기준.
- `available=false` 사유: `path_not_allowed` · `path_missing` · `not_a_git_repo`.
- 저장소를 수정하지 않는다: `git -C <root>`를 셸 없이 고정 인자로 실행, `fetch` 안 함(앞섬/뒤처짐은 마지막 fetch 기준), 5초 제한, 60초 캐시. 경로는 `DEVATLAS_PROJECTS_BASE_DIR` 정책을 따른다.

## 작업 지시 (모바일 앱)
모바일 앱이 보내는 작업 지시는 일반 작업 세션이다(스키마 변경 없음). 설명 첫 줄이 `[작업 지시] 실행 도구: <도구>`이고,
MCP `list_work_sessions` 설명에 AI 도구가 이를 수행 · 기록 · 종료하도록 안내되어 있다.
