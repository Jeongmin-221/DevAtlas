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
- 앞섬·뒤처짐은 마지막 fetch 때 기록된 원격 추적 브랜치 기준이다. `lastPushAt`은 해당 브랜치의 최신 커밋 시각이다.
- 등록 경로가 저장소 루트와 일치해야 한다. `DEVATLAS_PROJECTS_BASE_DIR` 정책에 따라 경로를 확인하고, 셸과 파일 감시를 사용하지 않는 Git 읽기 명령만 실행한다. 각 명령은 5초 제한을 적용하며 결과는 60초간 캐시한다.
