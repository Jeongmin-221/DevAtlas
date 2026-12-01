# DevAtlas Ubuntu 홈서버 배포 및 운영 가이드

이 문서는 **Ubuntu 홈서버**에서 DevAtlas를 **루프백(`127.0.0.1:3000`)**으로 실행하고, **Tailscale Serve**를 통해 Tailnet 내부(PC·노트북·스마트폰·외부 AI 도구)에서만 HTTPS로 안전하게 접속하는 운영 절차를 정리합니다.

> **보안 원칙**: 공개 인터넷 포트 개방이나 `tailscale funnel`은 사용하지 않습니다. 모든 외부 접근은 Tailscale Private Tailnet 내부 인증 + DevAtlas Bearer/세션 토큰 이중 보호로 제한합니다.

---

## 1. 시스템 및 런타임 요구 사항

- **OS**: Ubuntu 22.04 LTS 또는 24.04 LTS (x86_64 / arm64)
- **Node.js**: **`>= 24.0.0`** (Node 내장 `node:sqlite` 사용 — 별도 C++ 네이티브 컴파일 불필요)
- **npm**: `>= 10`
- **Git**: `>= 2.30`
- **Tailscale**: 홈서버 및 접속 기기(PC·스마트폰)가 동일 Tailnet에 연결되어 있고, Tailscale Admin Console에서 **MagicDNS** 및 **HTTPS Certificates**가 활성화되어 있어야 합니다.
- **권장 패키지**: `sqlite3` (온라인 백업용), `rsync`

Node.js 24 설치 확인:
```bash
node -v   # v24.x.x 이상
npm -v    # 10.x 이상
```

---

## 2. 디렉터리 구조 설계

DevAtlas 애플리케이션 코드, 중앙 데이터 저장소, 분석 대상 프로젝트 저장소를 명확히 분리합니다.

| 용도 | 권장 경로 | 설명 |
| --- | --- | --- |
| 애플리케이션 코드 | `/opt/devatlas` | DevAtlas Git 저장소 클론 및 빌드 산출물 |
| 중앙 데이터 저장 경로 | `/var/lib/devatlas` | `devatlas.db`(SQLite WAL), 첨부 Artifact (`DEVATLAS_DATA_DIR`) |
| 프로젝트 저장소 관리 경로 | `/srv/projects` | DevAtlas가 읽기 전용으로 분석할 대상 Git 저장소들 (`DEVATLAS_PROJECTS_BASE_DIR`) |
| 환경 설정 파일 | `/etc/devatlas/devatlas.env` | `systemd` `EnvironmentFile` (`chmod 600`) |

디렉터리 및 전용 서비스 계정 생성 예시:
```bash
sudo useradd --system --home /opt/devatlas --shell /usr/sbin/nologin devatlas || true
sudo mkdir -p /opt/devatlas /var/lib/devatlas /srv/projects /etc/devatlas
sudo chown -R devatlas:devatlas /opt/devatlas /var/lib/devatlas
sudo chmod 750 /var/lib/devatlas
```

---

## 3. 설치 및 프로덕션 빌드

```bash
sudo -u devatlas git clone https://github.com/Jeongmin-221/DevAtlas.git /opt/devatlas
cd /opt/devatlas
sudo -u devatlas npm ci
sudo -u devatlas npm run build
sudo -u devatlas npm run typecheck
```

- `npm run build`는 `@devatlas/shared`, `@devatlas/analyzer`, `@devatlas/core`, `@devatlas/mcp`, `@devatlas/server`, `@devatlas/web` 전체를 순서대로 빌드합니다.
- 서버는 빌드된 `packages/web/dist`를 단일 Fastify 프로세스에서 함께 서빙합니다.

---

## 4. 환경 변수 설정 (`/etc/devatlas/devatlas.env`)

`.env.example`을 참고하여 `/etc/devatlas/devatlas.env`를 작성합니다.

```bash
# 루프백 바인딩 (Tailscale Serve 역방향 프록시 뒤에서 운영)
DEVATLAS_HOST=127.0.0.1
DEVATLAS_PORT=3000

# 중앙 데이터 저장 경로 (Git 저장소와 완전 분리)
DEVATLAS_DATA_DIR=/var/lib/devatlas

# 분석 허용 프로젝트 루트 경로 (경로 탈출 차단)
DEVATLAS_PROJECTS_BASE_DIR=/srv/projects

# 인증 및 프록시 설정
DEVATLAS_AUTH_MODE=token
DEVATLAS_TRUST_PROXY=true
DEVATLAS_COOKIE_SECURE=auto

# Tailscale MagicDNS 도메인 허용 (예시 도메인을 본인 Tailnet 도메인으로 변경)
DEVATLAS_ALLOWED_ORIGINS=https://<your-homeserver>.<your-tailnet>.ts.net

# 최초 1회 부트스트랩 토큰 (최초 기동 후 주석 처리 권장)
# DEVATLAS_BOOTSTRAP_TOKEN=dat_replace_with_32byte_random_secret
```

권한 보호:
```bash
sudo chown root:devatlas /etc/devatlas/devatlas.env
sudo chmod 640 /etc/devatlas/devatlas.env
```

---

## 5. 최초 관리자 인증 설정

1. **방법 A (자동 생성)**: `DEVATLAS_BOOTSTRAP_TOKEN`을 비워 두고 최초 1회 기동하면 `journalctl -u devatlas` 로그에 초기 관리자 토큰(`dat_...`)이 1회 출력됩니다.
2. **방법 B (사전 지정)**: `openssl rand -base64 32`로 긴 무작위 문자열을 만들어 `DEVATLAS_BOOTSTRAP_TOKEN`에 넣고 최초 기동한 뒤, 웹 UI의 **토큰·MCP** 탭에서 용도별 토큰을 발급하고 환경변수에서 제거합니다.
3. **권장 토큰 분리**:
   - PC/스마트폰 웹 로그인용: `read, write, admin`
   - 외부 AI 도구(MCP)용: `read, write` (관리자 권한 제외)
   - 조회 전용 기기용: `read`

---

## 6. `systemd` 서비스 등록

저장소의 [deploy/devatlas.service.example](../deploy/devatlas.service.example)을 `/etc/systemd/system/devatlas.service`로 복사해 사용합니다.

```bash
sudo cp /opt/devatlas/deploy/devatlas.service.example /etc/systemd/system/devatlas.service
sudo systemctl daemon-reload
sudo systemctl enable --now devatlas
sudo systemctl status devatlas
```

로컬 헬스체크 확인:
```bash
curl -fsS http://127.0.0.1:3000/api/v1/health
```

---

## 7. Tailscale Serve 기반 내부 HTTPS 접속 (Tailnet 전용)

DevAtlas를 `127.0.0.1:3000`에 바인딩한 상태에서 `tailscale serve`로 Tailnet 내부 HTTPS를 연결합니다.

```bash
# Tailnet 내부 HTTPS(443) -> 로컬 DevAtlas(127.0.0.1:3000)
sudo tailscale serve --bg http://127.0.0.1:3000

# 현재 매핑 상태 확인
tailscale serve status
```

- **절대 금지**: `tailscale funnel` 명령은 공개 인터넷에 서버를 노출하므로 사용하지 않습니다.
- 방화벽(`ufw`)에서도 외부 포트 3000을 열지 마세요.
- 접속 주소: `https://<your-homeserver>.<your-tailnet>.ts.net` (PC·노트북·스마트폰 브라우저 모두 동일 주소 사용)

---

## 8. 원격 Streamable HTTP MCP 연결

외부 AI 개발 도구(Claude Code, Cursor, Antigravity 등)에서 홈서버의 `/mcp` 엔드포인트에 직접 연결합니다.

```json
{
  "mcpServers": {
    "devatlas": {
      "url": "https://<your-homeserver>.<your-tailnet>.ts.net/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_DEVATLAS_MCP_TOKEN>"
      }
    }
  }
}
```

`stdio`만 지원하는 클라이언트는 원격 브리지 모드를 사용할 수 있습니다.
```json
{
  "mcpServers": {
    "devatlas": {
      "command": "node",
      "args": ["/path/to/DevAtlas/packages/mcp/dist/stdio.js", "--mode=remote"],
      "env": {
        "DEVATLAS_SERVER_URL": "https://<your-homeserver>.<your-tailnet>.ts.net",
        "DEVATLAS_API_TOKEN": "<YOUR_DEVATLAS_MCP_TOKEN>"
      }
    }
  }
}
```

---

## 9. 데이터 백업 및 복원

### 온라인 안전 백업 (SQLite WAL + 첨부 파일)
SQLite WAL 모드에서는 단순 `cp` 대신 `.backup` 명령으로 일관된 스냅샷을 생성합니다.

```bash
BACKUP_DIR="/var/backups/devatlas/$(date +%Y%m%d-%H%M%S)"
sudo mkdir -p "$BACKUP_DIR"

# 1) SQLite 온라인 백업
sudo sqlite3 /var/lib/devatlas/devatlas.db ".backup '$BACKUP_DIR/devatlas.db'"

# 2) 첨부 Artifact 백업
if [ -d /var/lib/devatlas/projects ]; then
  sudo rsync -a /var/lib/devatlas/projects "$BACKUP_DIR/"
fi
```

### 복원 절차
```bash
sudo systemctl stop devatlas
sudo cp "$BACKUP_DIR/devatlas.db" /var/lib/devatlas/devatlas.db
sudo rm -f /var/lib/devatlas/devatlas.db-wal /var/lib/devatlas/devatlas.db-shm
if [ -d "$BACKUP_DIR/projects" ]; then
  sudo rsync -a --delete "$BACKUP_DIR/projects/" /var/lib/devatlas/projects/
fi
sudo chown -R devatlas:devatlas /var/lib/devatlas
sudo systemctl start devatlas
```

---

## 10. GitHub 업데이트 적용 절차

```bash
# 1) 업데이트 전 DB 백업 권장
sudo sqlite3 /var/lib/devatlas/devatlas.db ".backup '/var/backups/devatlas-pre-update.db'"

# 2) 최신 코드 반영 (fast-forward only) 및 빌드
cd /opt/devatlas
sudo -u devatlas git pull --ff-only origin main
sudo -u devatlas npm ci
sudo -u devatlas npm run build

# 3) 서비스 재시작 및 헬스체크
sudo systemctl restart devatlas
curl -fsS http://127.0.0.1:3000/api/v1/health
```

- 새 스키마 마이그레이션(`migrations.ts`)은 서버 기동 시 자동으로 비파괴 적용됩니다.

---

## 11. 서버 재시작 및 장애 복구

### 로그 및 상태 점검
```bash
sudo systemctl status devatlas
sudo journalctl -u devatlas -n 100 --no-pager
curl -fsS http://127.0.0.1:3000/api/v1/health
tailscale serve status
```

### 장애 복구 포인트
- **분석 작업 중 비정상 종료**: DevAtlas는 서버 기동 시 `database.recoverInterruptedWork()`를 자동 실행해 중단된 `running` 스냅샷·작업을 `interrupted` 상태로 정리합니다. 웹 UI에서 `재분석`을 누르면 기존 영속 Code World와 지식을 유지한 채 정상 복구됩니다.
- **새 번들 반영 누락**: 프론트엔드 재빌드(`npm run build`) 후에는 반드시 `sudo systemctl restart devatlas`로 Fastify 정적 라우트 테이블을 갱신하세요.
- **업데이트 후 문제 발생 시**: 이전 커밋으로 체크아웃 후 재빌드하고, 필요 시 업데이트 전 백업 DB(`/var/backups/devatlas-pre-update.db`)를 복원합니다.

## 작업공간에서 Codex 수동 실행

작업공간의 지시는 프로젝트별 작업 세션에 저장됩니다. 홈서버 실행을 활성화하면 사용자가 실행을 누른 지시 한 건을 Codex CLI가 작업합니다. 화면에서 작업 상태와 요약, 기준 커밋, 변경 패치를 확인할 수 있습니다.

실행 기능의 운영 설정은 다음과 같습니다.

| 환경변수 | 값 |
| --- | --- |
| `DEVATLAS_WORKSPACE_PROJECTS` | 실행을 허용할 로컬 Git 저장소의 정규 절대 경로입니다. 여러 경로는 콜론으로 구분합니다. |
| `DEVATLAS_WORKSPACE_CODEX_HOME` | DevAtlas 서비스 사용자가 소유하고 권한이 `0700`인 전용 Codex 홈입니다. 서비스 안에서 쓸 수 있는 경로를 사용합니다. 기존 예제의 서비스 제한을 유지하려면 운영 데이터의 하위 디렉터리를 사용합니다. |
| `DEVATLAS_WORKSPACE_EXECUTION_TOKEN` | 32자 이상의 별도 실행 키입니다. 비밀로 보관하고 작업공간의 실행 또는 결과 조회에 사용합니다. |

홈서버에서 전용 `CODEX_HOME`을 지정하고 서비스 실행 사용자로 `codex login`을 완료합니다. 전용 홈에 생성된 `auth.json`은 서비스 사용자 소유로 유지하고 다른 사용자에게 읽기 권한을 부여하지 않습니다. 앞의 변수를 운영 환경 파일에 추가한 뒤 DevAtlas를 재시작합니다. 사이트 전체의 로그인 모드와 작업공간 실행 키는 독립적으로 설정됩니다.

현재 실행기는 설치된 Linux Codex CLI의 이름 있는 권한 프로필과 사용자 네임스페이스를 사용합니다. 실행 전에 프로젝트 원본, Codex 인증 파일, 서비스 프로세스 환경을 읽을 수 없는지 검사합니다. 모델에 전달되는 작업 복사본은 커밋된 HEAD의 파일을 사용합니다. 실행 후 변경 사항은 검토용 패치로 저장되며 원본에 반영하려면 별도로 적용해야 합니다.

### 모바일 작업공간 대화

모바일 앱에서 작업공간을 열고 실행 키를 입력한 뒤 허용된 프로젝트와 도구로 대화를 생성합니다. 앱은 작업 상태와 답변을 갱신하며, 대화 목록을 다시 열면 완료된 메시지와 파일별 변경 내역을 조회합니다. 기록은 SQLite v11의 대화 목록과 기존 작업 테이블에 보관됩니다. 다음 지시는 최근 대화 기록과 마지막 성공 패치를 사용합니다. 각 실행은 선택한 원본 저장소의 커밋을 기준으로 새 복사본에서 이루어집니다.

- Codex는 전용 `CODEX_HOME`에서 로그인합니다. 앱 서버가 지정된 격리 프로필을 적용할 수 있도록 이 전용 디렉터리에 사용자 `config.toml`을 추가하지 않습니다.
- Claude 구독은 공식 Claude Code의 Remote Control로 연결합니다. 홈서버 SSH에서 `~/.config/devatlas/claude-remote --login`으로 본인 계정에 로그인한 뒤 `~/.config/devatlas/claude-remote DevAtlas`처럼 프로젝트를 지정해 세션을 시작합니다. 모바일에서 Claude 앱의 Code 탭이나 `https://claude.ai/code`로 접속해 해당 세션을 선택합니다. 실행은 홈서버의 별도 Git 복사본에서 이루어집니다.
- 모바일 앱을 같은 출처에서 제공하려면 별도의 DevAtlas-Mobile 저장소에서 `npm run build -- --base=/mobile/`로 빌드하고, 결과를 서버 웹 빌드의 `mobile/` 하위에 포함합니다.
