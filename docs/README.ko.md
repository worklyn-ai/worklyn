<p align="center">
  <a href="https://www.worklyn.team"><img src="images/hero.png" alt="Worklyn. AI 에이전트가 내 컴퓨터에서 작업을 계획하고 구현하고 검토합니다. 사람이 승인해야 병합하거나 배포할 수 있습니다." width="860"></a>
</p>

<h1 align="center">Worklyn</h1>

<p align="center">
  <a href="../README.md">English</a> · <strong>한국어</strong>
</p>

<p align="center">
  <b>Claude Code, Codex, Gemini CLI가 한 팀이 되어 작업을 계획하고 구현하고 테스트합니다.<br>각 단계는 사람이 승인합니다.</b>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/worklyn"><img src="https://img.shields.io/npm/v/worklyn" alt="npm"></a>
  <a href="https://hub.docker.com/r/hunsocheat/worklyn"><img src="https://img.shields.io/docker/v/hunsocheat/worklyn?sort=semver&label=docker" alt="Docker"></a>
  <a href="https://github.com/worklyn-ai/worklyn/actions/workflows/ci.yml"><img src="https://github.com/worklyn-ai/worklyn/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="라이선스 Apache-2.0"></a>
  <a href="https://github.com/worklyn-ai/worklyn/stargazers"><img src="https://img.shields.io/github/stars/worklyn-ai/worklyn?style=social" alt="GitHub 스타"></a>
</p>

<p align="center">
  <a href="https://www.worklyn.team"><b>데모 체험하기</b></a> (브라우저에서 바로 실행)
  · <a href="https://www.worklyn.team">웹사이트</a>
  · <a href="https://www.worklyn.team/docs/getting-started">문서</a>
  · <a href="https://www.worklyn.team/changelog">변경 내역</a>
</p>

```bash
npx worklyn@latest        # http://127.0.0.1:5690에서 최신 Worklyn 실행
```

Docker로 실행하거나, [Windows 또는 Linux용 앱을 내려받을](https://github.com/worklyn-ai/worklyn/releases/latest) 수도 있습니다.

```bash
docker run -d --name worklyn -p 127.0.0.1:5690:5690 -v worklyn-data:/data ghcr.io/worklyn-ai/worklyn
```

목표를 입력하면 AI 매니저가 작업 계획을 세웁니다. 분야별 에이전트는 직접 관리하는 여러 컴퓨터에서 작업하고, AI 리뷰어와 보안 검사 단계에서 변경 사항을 점검합니다. **병합과 배포는 사람이 승인한 뒤에만 진행됩니다.** 앱이나 텔레그램에서 버튼을 한 번 눌러 승인할 수 있습니다.

## Worklyn을 사용하는 이유

채팅창 속 코딩 AI가 손 빠른 요리사라면, Worklyn은 그 요리사가 일하는 주방입니다.

- **역할을 나눈 AI 팀.** 매니저가 계획을 세우고 백엔드, 프런트엔드, QA, 보안 등 분야별 에이전트가 동시에 작업합니다. 필요한 역할을 직접 정의할 수도 있고, 에이전트가 읽고 쓰고 실행한 내용을 줄 단위로 볼 수 있습니다.
- **이미 쓰는 AI를 함께 사용.** 각 도구에 본인 계정으로 로그인해 Claude Code, Codex, Gemini CLI, Antigravity CLI, GitHub Copilot CLI를 함께 쓸 수 있고, OpenCode로 다른 모델도 쓸 수 있습니다. 계획, 구현, 검토를 서로 다른 도구에 맡길 수도 있습니다.
- **결정권은 사람에게.** 계획은 승인을 기다리고, 변경 사항은 줄 단위로 검토하며, 모든 작업 시도의 기록을 남깁니다. 승인한 변경 사항은 본인의 Git 계정으로 풀 리퀘스트를 열어 제출합니다.
- **내 컴퓨터에서 내 코드로.** Worklyn은 직접 호스팅하는 오픈소스입니다. 등록한 PC, 노트북, 서버에서 에이전트를 실행할 수 있고, 컴퓨터가 절전 모드에 들어가거나 재시작해도 작업 상태가 유지됩니다.
- **기존 도구와 연동.** GitHub, GitLab, Jira, Linear, Notion, Sentry, Flow 및 모든 MCP 서버와 연결할 수 있습니다. 정해진 일정에 맞춰, 웹훅을 받았을 때, 또는 새 이슈가 생성됐을 때 자동화를 실행할 수 있습니다.

<table>
  <tr>
    <td width="50%"><img src="images/plan.png" alt="승인을 기다리는 작업 계획"><br><b>계획 승인</b><br>승인해야 변경 작업이 시작됩니다.</td>
    <td width="50%"><img src="images/review.png" alt="작업의 변경 사항을 줄 단위로 검토하는 화면"><br><b>줄 단위로 검토</b><br>원하는 줄에 댓글을 달고 수정을 요청할 수 있습니다.</td>
  </tr>
  <tr>
    <td colspan="2"><img src="images/telegram-approval.png" alt="결정을 기다리는 목표 네 개가 있는 승인 화면"><br><b>어디서나 승인</b><br>앱이나 텔레그램에서 버튼 한 번으로 같은 요청을 승인할 수 있습니다.</td>
  </tr>
</table>

> ⭐ **Worklyn이 유용했다면 GitHub에서 스타를 눌러 주세요.** 더 많은 사람이 프로젝트를 발견하는 데 도움이 됩니다. 질문과 아이디어는 [Discussions](https://github.com/worklyn-ai/worklyn/discussions)에, 버그 제보는 [Issues](https://github.com/worklyn-ai/worklyn/issues)에 남겨 주세요. 기여 방법은 [CONTRIBUTING.md](../CONTRIBUTING.md)에서 확인할 수 있습니다.

## 설치

```bash
npx worklyn@latest         # 최신 Worklyn을 다운로드하고 바로 실행
npm install -g worklyn     # 전역으로 설치한 뒤 worklyn 명령으로 실행
npx worklyn stop           # 터미널을 닫았어도 실행 중인 Worklyn 중지
```

`@latest`를 붙여 실행하세요. `npx worklyn`만 입력하면 npx가 처음 저장한 버전을 계속 사용합니다. 새 버전이 나오면 Worklyn이 터미널과 앱에서 알려 줍니다(`WORKLYN_UPDATE_CHECK=off`로 끌 수 있습니다).

<http://127.0.0.1:5690>을 열고 워크스페이스를 만든 뒤 프로젝트를 추가하고 팀이 달성할 목표를 입력하세요. Node.js 22.16 이상과 Git이 필요합니다. 에이전트를 실행하는 모든 컴퓨터에서 [Claude Code](https://claude.com/claude-code), [Codex](https://developers.openai.com/codex/cli), [Gemini CLI](https://github.com/google-gemini/gemini-cli), [Antigravity CLI](https://antigravity.google/docs/cli), [GitHub Copilot CLI](https://docs.github.com/copilot/how-tos/copilot-cli), [OpenCode](https://opencode.ai) 중 하나에 로그인해야 합니다. 자세한 내용은 영문 README의 [코딩 AI 도구](../README.md#coding-ais) 섹션을 참고하세요.

**Docker로 실행** (자세한 내용은 영문 README의 [설치](../README.md#install) 섹션을 참고하세요.)

```bash
docker run -d --name worklyn --restart unless-stopped -p 127.0.0.1:5690:5690 -v worklyn-data:/data ghcr.io/worklyn-ai/worklyn
docker logs worklyn                       # 처음 한 번만 쓰는 Setup 링크 확인
docker exec -it worklyn add-ai claude     # 코딩 AI 설치 및 로그인
```

`pnpm build`는 전체 프로젝트를 빌드하고 `release/worklyn/`에 npm 패키지를 생성합니다. 팀원이 서버에서 받아 설치할 워커 패키지도 포함됩니다. 릴리스는 GitHub에서 npm으로 게시합니다. 자세한 내용은 영문 README의 [릴리스 절차](../README.md#releasing)를 참고하세요.

### GitHub에서 소스 코드를 받아 실행하기

**Node.js 22.16 이상**과 **Git**이 필요하며, 위에 나열된 코딩 AI 도구 중 하나에 로그인해야 합니다. Corepack을 한 번 활성화하면 저장소에서 지정한 pnpm 버전을 사용할 수 있습니다.

```bash
corepack enable          # 저장소가 지정한 pnpm 버전 사용 (또는 npm install -g pnpm)
git clone https://github.com/worklyn-ai/worklyn.git
cd worklyn
pnpm install
pnpm build
pnpm worklyn             # 같은 네트워크의 팀원이 접속하려면 --host 0.0.0.0 추가
```

Windows에서 `corepack enable`을 실행할 때 액세스가 거부되면 터미널을 한 번 관리자 권한으로 실행하거나 `npm install -g pnpm`을 사용하세요.

### 백그라운드에서 실행하기

서버나 워커를 서비스로 설치하면 터미널 창을 닫아도 계속 실행되며, 로그인할 때 자동으로 시작됩니다.

```bash
worklyn service install server --host 0.0.0.0        # Worklyn 서버를 실행할 컴퓨터에서 실행
WORKLYN_WORKER_TOKEN=<credential> worklyn service install worker --server http://<server>:5690
worklyn service status
worklyn service uninstall worker                      # 서버를 제거하려면 worker 대신 server 지정
```

Windows에서는 PowerShell에서 `$env:WORKLYN_WORKER_TOKEN="<credential>"; worklyn service install worker --server http://<server>:5690`을 실행하세요. 소스에서 실행 중이라면 `pnpm worklyn service …`를 사용하세요.

서비스는 Windows의 작업 스케줄러, macOS의 launchd, Linux의 systemd를 사용합니다. Linux에서 로그아웃한 뒤에도 계속 실행하려면 `loginctl enable-linger $USER`를 실행하세요. 워커 인증 정보는 본인만 읽을 수 있는 별도 파일에 저장됩니다. `--dry-run`을 붙이면 실행 예정인 작업을 미리 볼 수 있습니다. 로그는 `~/.worklyn-service/<server|worker>/`에 저장됩니다.

### HTTPS 및 원격 접속

Worklyn 자체는 HTTP를 사용합니다. 외부 접속에는 Worklyn 앞에 HTTPS를 설정하세요. HTTPS를 쓰면 팀원이 Worklyn을 앱으로 설치하고 알림을 받을 수 있습니다. 로그인 쿠키에는 `Secure` 속성이 적용되며, 사무실 밖에서도 접속할 수 있습니다.

**Tailscale 사용 권장.** 신뢰할 수 있는 인증서를 사용하고, 서버를 공개 인터넷에 노출하지 않고도 어디서든 접속할 수 있습니다. 서버 컴퓨터와 팀원의 기기에 Tailscale을 설치해 같은 tailnet에 로그인한 다음, 서버 컴퓨터에서 다음 명령을 실행하세요.

```bash
tailscale serve --bg http://127.0.0.1:5690
worklyn --public-url https://<pc-name>.<tailnet>.ts.net --trust-proxy
```

팀원은 브라우저에서 `https://<pc-name>.<tailnet>.ts.net`을 열면 됩니다. 팀원의 컴퓨터를 워커로 연결할 때는 `--server https://<pc-name>.<tailnet>.ts.net`을 사용하세요.

**내부 네트워크에서 Caddy 사용** (`worklyn.office.lan` 같은 이름 사용). `Caddyfile`에 다음을 추가하세요.

```
worklyn.office.lan {
  tls internal
  reverse_proxy 127.0.0.1:5690
}
```

그런 다음 `worklyn --public-url https://worklyn.office.lan --trust-proxy`를 실행하세요. `tls internal`을 사용하면 각 컴퓨터에서 Caddy의 로컬 인증서를 한 번 신뢰하도록 설정해야 합니다(`caddy trust`).

`--public-url` 또는 `WORKLYN_PUBLIC_URL`에는 사용자가 접속할 주소를 지정합니다. `--trust-proxy` 또는 `WORKLYN_TRUST_PROXY=true`를 설정하면 Worklyn이 프록시의 `X-Forwarded-*` 헤더를 읽을 수 있습니다. 허용할 호스트 이름이 더 있으면 `WORKLYN_ALLOWED_HOSTS`에 추가하세요. 공개 인터넷에서 접속할 수 있게 하려면 로그인 인증을 적용하는 프록시를 Worklyn 앞에 반드시 두세요. Tailscale을 사용하면 접속 범위가 tailnet으로 제한됩니다.

### 사용 중인 AI 도구에서 Worklyn 연결하기(MCP)

**Settings → Your AI tools**에서 토큰을 만든 다음, 화면에 나오는 명령을 복사하세요. 다음은 Claude Code 예시입니다.

```bash
claude mcp add --transport http worklyn http://192.168.1.10:5690/mcp/worklyn --header "Authorization: Bearer wk_…"
```

이제 Claude Code나 다른 MCP 도구가 내 계정의 권한으로 Worklyn에서 일할 수 있습니다. 에이전트에 작업과 목표를 맡기고, 사용할 AI를 고르고, 진행 상황을 확인하고 검토하고, 비즈니스 담당자와 고객의 요청을 처리하고, 채팅으로 에이전트에게 질문하고, 메모리와 자동화를 관리할 수 있습니다. 기본 브랜치로 배포, 푸시, 삭제, 설정 변경은 Worklyn에서만 할 수 있습니다. 토큰은 이 MCP 엔드포인트에서만 작동하고 해시로 저장됩니다. 토큰을 삭제하면 즉시 사용할 수 없게 됩니다.

### 프로젝트 명령 설정하기(worklyn.json)

저장소 루트에 `worklyn.json`을 두면 에이전트가 항상 같은 방식으로 프로젝트를 설정하고 테스트하고 실행할 수 있습니다.

```json
{
  "setup": "pnpm install",
  "test": "pnpm test",
  "dev": "pnpm dev",
  "previewUrl": "http://localhost:5173"
}
```

`setup`은 소스 코드를 새로 체크아웃할 때 한 번 실행되며, 잠금 파일이 바뀌면 다시 실행됩니다. 이렇게 하면 에이전트가 반복 설치에 쓰는 시간을 줄일 수 있습니다. 에이전트는 `test` 명령으로 변경 사항을 확인하고, 작업이 끝날 때마다 Worklyn도 이 명령을 직접 실행합니다. 테스트가 실패하면 에이전트가 고치며, 그래도 실패하는 작업은 자동으로 병합되지 않습니다. **Try it**에는 `dev` 명령과 `previewUrl` 링크가 표시됩니다. 이 명령들은 팀원의 컴퓨터에서 실행되므로, 워크스페이스 소유자가 **Project → Map → Project commands**에서 실행할 명령을 승인해야 합니다. 설정 파일이 바뀌면 다시 승인해야 합니다. `worklyn.json`이 없으면 소유자가 같은 곳에서 설정 명령과 테스트 명령을 직접 정할 수 있으며, Worklyn이 프로젝트 파일에서 찾은 명령을 제안합니다.

### 비공개 저장소 사용하기

Worklyn은 **실행 중인 컴퓨터에 설정된 Git**으로 프로젝트를 읽으며 로그인 정보를 묻지 않습니다. GitHub, GitLab 또는 사설 서버의 비공개 저장소를 추가하려면 먼저 그 컴퓨터에서 Git 인증을 한 번 설정하세요.

```bash
git ls-remote https://github.com/you/your-repo.git   # 메시지가 표시되면 로그인 (Git Credential Manager)
# 또는 GitHub CLI로 인증:
gh auth login && gh auth setup-git
```

컴퓨터에 SSH 키가 설정되어 있다면 프로젝트를 SSH 주소(`git@github.com:you/your-repo.git`)로 추가해도 됩니다. 인증이 설정되어 있지 않으면 Worklyn에 `could not read Username` 오류와 함께 위의 해결 방법이 표시됩니다.
