<p align="center">
  <a href="https://www.worklyn.team"><img src="docs/images/hero.png" alt="Worklyn. You’re the boss: AI agents plan, build and test your software; nothing ships until you say yes." width="860"></a>
</p>

<h1 align="center">Worklyn</h1>

<p align="center">
  <strong>English</strong> · <a href="docs/README.ko.md">한국어</a>
</p>

<p align="center">
  <b>Your AI software team: Claude Code, Codex and Gemini CLI plan, build and test.<br>You approve every step.</b>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/worklyn"><img src="https://img.shields.io/npm/v/worklyn" alt="npm"></a>
  <a href="https://hub.docker.com/r/hunsocheat/worklyn"><img src="https://img.shields.io/docker/v/hunsocheat/worklyn?sort=semver&label=docker" alt="Docker"></a>
  <a href="https://github.com/worklyn-ai/worklyn/actions/workflows/ci.yml"><img src="https://github.com/worklyn-ai/worklyn/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="License: Apache-2.0"></a>
  <a href="https://github.com/worklyn-ai/worklyn/stargazers"><img src="https://img.shields.io/github/stars/worklyn-ai/worklyn?style=social" alt="GitHub stars"></a>
</p>

<p align="center">
  <a href="https://www.worklyn.team"><b>Try the demo</b></a> (in your browser, nothing to install)
  · <a href="https://www.worklyn.team">Website</a>
  · <a href="https://www.worklyn.team/docs/getting-started">Docs</a>
  · <a href="https://www.worklyn.team/changelog">Changelog</a>
</p>

```bash
npx worklyn@latest        # starts the newest Worklyn on http://127.0.0.1:5690
```

or with Docker ([then add your AI](#install)):

```bash
docker run -d --name worklyn -p 127.0.0.1:5690:5690 -v worklyn-data:/data ghcr.io/worklyn-ai/worklyn
```

or as an app: [download for Windows or Linux](https://github.com/worklyn-ai/worklyn/releases/latest).

Give a goal, and an AI manager plans it. Specialist agents build it across your own machines, an AI reviewer and a security check go over it, and **nothing merges or ships until a person says yes**: in the app, or with one tap on Telegram.

## Why Worklyn

A coding AI in a chat box is one very fast cook. Worklyn is the kitchen around it:

- **A team, not a chat.** A manager plans, specialists (backend, frontend, QA, security, or ones you describe) work in parallel, and you see every line they read, write and run.
- **Every AI you have.** Claude Code, Codex, Gemini CLI, Antigravity CLI, GitHub Copilot CLI, and any other model through OpenCode, signed in with your own accounts. Mix them: plan with one, build with another, let a third review.
- **People stay in charge.** Plans wait for approval, every change is reviewed line by line, and each attempt is kept. Approved work leaves as a pull request under your own git account.
- **Your machines, your code.** Self-hosted and open source. Every PC, laptop or server you add runs agents; work survives sleep and restarts.
- **Connected to your tools.** GitHub, GitLab, Jira, Linear, Notion, Sentry, Flow and any MCP server; automations on a schedule, a webhook or a new issue.

<table>
  <tr>
    <td width="50%"><img src="docs/images/plan.png" alt="A plan with three tasks from the Manager, waiting for approval"><br><b>Approve the plan</b>: nothing changes until you say yes.</td>
    <td width="50%"><img src="docs/images/review.png" alt="Reviewing a task's changes line by line"><br><b>Review line by line</b>: comment on any line and send it back.</td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/images/telegram-approval.png" alt="The Approvals page: four finished goals wait for a decision"><br><b>Approve anywhere</b>: the same decision in the app or with one tap on Telegram.</td>
  </tr>
</table>

> ⭐ **If Worklyn is useful to you, a star helps other people find it.** Questions and ideas are welcome in [Discussions](https://github.com/worklyn-ai/worklyn/discussions), bug reports in [Issues](https://github.com/worklyn-ai/worklyn/issues); to help build it, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Install

```bash
npx worklyn@latest         # try it: downloads and starts the newest Worklyn
npm install -g worklyn     # or install it, then run: worklyn
npx worklyn stop           # stop it, even if its terminal was closed
npx worklyn@latest reset-password  # forgot your password: choose a new one, on this PC
```

Use `@latest`: plain `npx worklyn` keeps running the copy npx saved the first time. Worklyn also tells you, in the terminal and in the app, when a newer version is out (`WORKLYN_UPDATE_CHECK=off` turns that check off).

**On Windows, without a terminal:** download `Worklyn-Setup-<version>.exe` from the [latest release](https://github.com/worklyn-ai/worklyn/releases/latest). It is not signed yet, so Windows warns first ([more](apps/desktop/README.md)).

**On Linux** (64-bit Intel/AMD): from the same page, download the `.deb` for Ubuntu, Debian or Mint and install it with `sudo apt install ./Worklyn-<version>-linux-x64.deb`. On other systems, make the `.AppImage` executable and open it. Both are signed; to check one: `gh attestation verify <file> -R worklyn-ai/worklyn`.

Then open http://127.0.0.1:5690, create your workspace, add a project, and give your team a goal. Requires Node 22.16+, git, and a coding AI signed in on every machine that runs agents: [Claude Code](https://claude.com/claude-code), [Codex](https://developers.openai.com/codex/cli), [Gemini CLI](https://github.com/google-gemini/gemini-cli), [Antigravity CLI](https://antigravity.google/docs/cli), [GitHub Copilot CLI](https://docs.github.com/copilot/how-tos/copilot-cli) or [OpenCode](https://opencode.ai) (see [Coding AIs](#coding-ais)).

**Docker** (no Node or git needed on your computer):

```bash
docker run -d --name worklyn --restart unless-stopped -p 127.0.0.1:5690:5690 -v worklyn-data:/data ghcr.io/worklyn-ai/worklyn
docker logs worklyn                       # open the newest Setup link it prints, to create your workspace
docker exec -it worklyn add-ai claude     # or codex, gemini, opencode, copilot: installs it, then you sign in
```

- **Your data, the coding AIs and their sign-ins** are in the `worklyn-data` volume. To update, run `docker pull ghcr.io/worklyn-ai/worklyn` and `docker rm -f worklyn`, then the first command again.
- **Agents work inside the container**, on projects you add with a git URL or start fresh (in `/data/projects`, part of the volume). They can't see your computer's files. To give them a folder, share it with `-v /path/to/my-app:/projects/my-app` and choose it under **Folder on this PC**.
- **On a server or for a team**, publish the port on your network with `-p 5690:5690` and set `-e WORKLYN_PUBLIC_URL=<the address people open>`. Anyone who can reach it sees the sign-in page, so put [HTTPS](#https-and-remote-access) in front.
- **Without agents:** `ghcr.io/worklyn-ai/worklyn:server` is smaller and runs only the server; agents run on the computers you add on the Workers page.
- **Docker Compose:** the same with [`docker-compose.yml`](docker-compose.yml) and `docker compose up -d`, with PostgreSQL if you want it.

`pnpm build` builds everything and the npm package (output in `release/worklyn/`), including the worker package teammates install from your server. Releases are published to npm from GitHub (see [Releasing](#releasing)).

### Run from source (cloned from GitHub)

You need **Node 22.16+**, **git**, and a coding AI signed in (see above). pnpm comes with Node through Corepack; turn it on once:

```bash
corepack enable          # gives you the pnpm version this repo pins (or: npm install -g pnpm)
git clone https://github.com/worklyn-ai/worklyn.git
cd worklyn
pnpm install
pnpm build
pnpm worklyn             # add --host 0.0.0.0 so teammates on your network can reach it
```

On Windows, if `corepack enable` says access is denied, run the terminal as Administrator once, or use `npm install -g pnpm`.

### Run in the background

So the server or a worker keeps running without a terminal window, and starts again when you sign in:

```bash
worklyn service install server --host 0.0.0.0        # on the PC that runs Worklyn
WORKLYN_WORKER_TOKEN=<credential> worklyn service install worker --server http://<server>:5690
worklyn service status
worklyn service uninstall worker                      # or server
```

On Windows (PowerShell): `$env:WORKLYN_WORKER_TOKEN="<credential>"; worklyn service install worker --server http://<server>:5690`. From a source checkout, use `pnpm worklyn service …`. It uses Task Scheduler on Windows, launchd on macOS and systemd on Linux (run `loginctl enable-linger $USER` to keep it running while signed out). The worker's credential is kept in a file only you can read, never in the service definition. Add `--dry-run` to see what it would do. Logs are in `~/.worklyn-service/<server|worker>/`.

### HTTPS and remote access

Worklyn itself speaks plain HTTP; put HTTPS in front of it. With HTTPS, everyone can install Worklyn as an app and get notifications, sign-in cookies are marked secure, and you can reach it from outside the office.

**Tailscale (recommended: trusted certificate, works from anywhere, nothing opened to the internet).** Install Tailscale on the server PC and on each teammate's devices, sign in to the same tailnet, then on the server PC:

```bash
tailscale serve --bg http://127.0.0.1:5690
worklyn --public-url https://<pc-name>.<tailnet>.ts.net --trust-proxy
```

Teammates open `https://<pc-name>.<tailnet>.ts.net`, and their machines connect with `--server https://<pc-name>.<tailnet>.ts.net`.

**Caddy on your network (a name like `worklyn.office.lan`).** In a `Caddyfile`:

```
worklyn.office.lan {
  tls internal
  reverse_proxy 127.0.0.1:5690
}
```

Then `worklyn --public-url https://worklyn.office.lan --trust-proxy`. With `tls internal`, each computer must trust Caddy's local certificate once (`caddy trust`).

`--public-url` (or `WORKLYN_PUBLIC_URL`) is the address people open; `--trust-proxy` (`WORKLYN_TRUST_PROXY=true`) lets Worklyn read the proxy's `X-Forwarded-*` headers. More names go in `WORKLYN_ALLOWED_HOSTS`. Never publish Worklyn to the open internet without a proxy that adds sign-in in front of it: Tailscale already limits it to your tailnet.

### Use Worklyn from your own AI tool (MCP)

In **Settings → Your AI tools**, create a token and copy the command it shows, for example:

```bash
claude mcp add --transport http worklyn http://192.168.1.10:5690/mcp/worklyn --header "Authorization: Bearer wk_…"
```

Your Claude Code (or any MCP tool) can then work in Worklyn as you and with your access: give agents tasks and goals, pick their AI, follow and review the work, decide on requests from Business and clients, ask the agents in chat, and manage memory and automations. Shipping to the default branch, pushing, deleting and settings stay in Worklyn. The token works only for this MCP endpoint, is stored as a hash, and stops working when you remove it.

### Project commands (worklyn.json)

Put a `worklyn.json` at the root of your repository so agents set up, test and run the project the same way every time:

```json
{
  "setup": "pnpm install",
  "test": "pnpm test",
  "dev": "pnpm dev",
  "previewUrl": "http://localhost:5173"
}
```

`setup` runs once in each new checkout (and again when lockfiles change), so agents don't spend turns installing; agents use `test` to check their work, and Worklyn runs it again itself after each piece of work: when it fails, the agent repairs it, and work that still fails is not merged on its own; **Try it** shows `dev` and a link to `previewUrl`. Because these run on teammates' machines, nothing runs until a workspace owner approves the exact commands in **Project → Map → Project commands**, and a changed file needs approving again. Without a `worklyn.json`, an owner can set the setup and test commands there; Worklyn suggests what it finds in the project's files.

### Private repositories

Worklyn reads your project with **the git of the computer it runs on**, without prompts. For a private repository on GitHub, GitLab or a private server, sign that computer's git in once, before adding the project:

```bash
git ls-remote https://github.com/you/your-repo.git   # log in when asked (Git Credential Manager)
# or, for GitHub:
gh auth login && gh auth setup-git
```

Or add the project with its SSH address (`git@github.com:you/your-repo.git`) and an SSH key on that computer. If it isn't signed in, Worklyn shows "could not read Username" with these steps.

## Develop

Requires Node ≥ 22.16, pnpm, git. A coding AI (see [Coding AIs](#coding-ais)) is needed for agents to run.

```bash
pnpm install
pnpm dev          # API on :5690 + Vite UI with hot reload (open the URL Vite prints)
pnpm build        # build all packages
pnpm worklyn      # run the built CLI: server + UI on http://127.0.0.1:5690
pnpm worklyn doctor
pnpm worklyn stop # stop a Worklyn still running from a closed terminal
pnpm lint && pnpm typecheck && pnpm test
```

First run opens a setup screen that creates your workspace and owner account. `worklyn` opens it for you; on a server you reach from another machine, use the one-time **Setup** link printed in the terminal.

Configuration (environment variables):

| Variable                | Default      |                                                                                              |
| ----------------------- | ------------ | -------------------------------------------------------------------------------------------- |
| `WORKLYN_PORT`          | `5690`       |                                                                                              |
| `WORKLYN_HOST`          | `127.0.0.1`  | Set `0.0.0.0` to expose on your network                                                      |
| `WORKLYN_DATA_DIR`      | `~/.worklyn` | Database file, logs; one Worklyn at a time uses it                                           |
| `WORKLYN_DB_TYPE`       | `sqlite`     | or `postgres`                                                                                |
| `WORKLYN_DB_URL`        |              | PostgreSQL connection URL                                                                    |
| `WORKLYN_PUBLIC_URL`    |              | The address people use, e.g. `https://worklyn.example.com` (sign-in redirects, allowed host) |
| `WORKLYN_ALLOWED_HOSTS` |              | Extra host names to answer to, comma-separated (e.g. a reverse proxy name)                   |
| `WORKLYN_TRUST_PROXY`   | `false`      | `true` behind a reverse proxy, to trust its `X-Forwarded-*` headers                          |
| `WORKLYN_LOCAL_WORKER`  | `true`       | `false` to not run agents on the server machine                                              |
| `WORKLYN_LOG_LEVEL`     | `info`       | `debug` shows every request; `warn` or `error` for less                                      |
| `WORKLYN_KEEP_AWAKE`    | `true`       | `false` to let this computer sleep while agents work                                         |
| `WORKLYN_BACKUPS`       | `true`       | `false` to stop the daily database copies in `<data>/backups`                                |
| `WORKLYN_SUPERVISE`     | `true`       | `false` to not restart the server by itself after a crash                                    |
| `WORKLYN_UPDATE_CHECK`  | `on`         | `off` to not ask npm or the Microsoft Store (at most every 6 hours) for a newer Worklyn      |

## Coding AIs

Each worker finds the coding AIs installed on its machine and uses them with that machine's own sign-in:

| AI                 | Install                                                   | Models offered                   |
| ------------------ | --------------------------------------------------------- | -------------------------------- |
| Claude Code        | `npm install -g @anthropic-ai/claude-code`                | Opus, Sonnet, Haiku and more     |
| Codex              | `npm install -g @openai/codex`                            | Every model your account has     |
| Gemini CLI         | `npm install -g @google/gemini-cli`                       | Gemini Pro, Flash, Flash-Lite    |
| OpenCode 2         | `npm install -g @opencode/cli`                            | Whatever it has on that machine  |
| Antigravity CLI    | [Google's installer](https://antigravity.google/docs/cli) | Whatever your Google account has |
| GitHub Copilot CLI | `npm install -g @github/copilot`                          | Every model your plan has        |

Sign in once (run `claude`, `codex`, `gemini`, `agy`, `copilot login` or `opencode auth login`). Worklyn finds it by itself within about half a minute, also while it runs. The logo next to the theme button shows which AI and model new work uses, what each machine has, and which account each AI is signed in with on your own machines. Choose the workspace AI and model under **Settings → AI** (automatic picks Claude Code, then Codex, then Gemini CLI on each machine). A custom agent, a task (on its page) or a chat (next to Ask/Make changes) can choose its own AI and model; any other model id works too. Worklyn asks each AI for its models when it finds it and then every hour, so new ones show up by themselves.

**Hugging Face, API keys and local models** work through [OpenCode](https://opencode.ai) (version 2; the older `opencode-ai` package is not supported). Add a provider with `opencode auth login`, or run Ollama or LM Studio, then pick one of the models that machine reports (within an hour, or right after a restart of Worklyn). Keys stay with OpenCode on that machine; Worklyn never stores them. Automatic never picks OpenCode, because API models can charge per run. A local model needs a context of 64k tokens or more to do agent work.

**Antigravity CLI** (1.5.8 or newer) and **GitHub Copilot CLI** run on the Google or GitHub account signed in on the machine. Copilot runs count toward that plan's premium requests. Like OpenCode, they run only when you pick them. Copilot never gets a `GH_TOKEN` or `GITHUB_TOKEN`, from the machine or a project's secrets, as it would sign in with it.

`WORKLYN_ENGINES=claude,gemini` limits the AIs a worker offers. Harness skills, plugins and agent tool lists are Claude Code features; the other AIs follow only whether an agent may change files.

## Add more machines

On the **Workers** page choose **Add a worker**, then run the command it shows on the other machine (Node 22.16+, git and a coding AI required):

```bash
WORKLYN_WORKER_TOKEN=<credential> npx worklyn worker --server http://<server-address>:5690
```

Start the server with `WORKLYN_HOST=0.0.0.0` so other machines can reach it, and use HTTPS (reverse proxy) or a VPN across untrusted networks. Workers connect out to the server; they fetch code from and push task branches to the server's git mirror, never to your remote, and only for the tasks they are running. Workers update themselves from HTTPS servers (or set `WORKLYN_ALLOW_HTTP_UPDATES=1` on a network you trust).

## When the server's computer sleeps or crashes

Worklyn is built to ride out the usual trouble with the computer it runs on:

- **It doesn't doze off mid-task.** While agents are working, the computer is kept from going to sleep by itself (the screen can still turn off; closing the lid or choosing Sleep still works). It may sleep again once they finish.
- **A crash restarts it.** `worklyn` starts the server again a couple of seconds after an unexpected stop.
- **Work carries on.** A task cut off by an outage is continued by itself from the work saved on its branch (at most twice in a row before it waits for you). Work an agent left on a machine is committed and published before the next attempt, and a machine that kept working through an outage takes its task back when it reconnects, so nothing is done twice. Finished work waits for the server instead of failing.
- **Nothing you type is lost.** The app says when it is reconnecting, refreshes everything when it is back, and keeps unsent chat messages in your browser.
- **Daily backups.** A copy of the database is saved to `<data>/backups` every day; the last 7 are kept. To restore, stop Worklyn and copy one over `<data>/worklyn.db`.

For a server teammates rely on all day, run it on a computer that stays on (a spare PC, a small server or a cloud VM), and add a few workers: tasks keep running on the workers while the server restarts.

## Flow integration

In **Settings → Flow**, click **Connect with Flow** and sign in on Flow's page (or paste an access token instead). The sign-in is stored encrypted and renewed automatically. Then set a **Flow project ID** on each Worklyn project you want mirrored: approved goal tasks appear in Flow assigned to you, statuses follow the work, and a comment is posted when a result is ready for review. Sync is one-way and never blocks agents.

## Connect other services

**Settings → Integrations** lists services your agents can use while they work: Linear, Jira & Confluence, Asana, Notion, GitHub, GitLab, Sentry, Supabase, Neon, Stripe, library docs (Context7, DeepWiki, Cloudflare Docs) and more, or any **custom MCP server**. An owner connects each one by signing in on the service's page, with an access token, or without sign-in for public docs servers.

Agents get read-only tools by default; turn on **Allow changes** to let work tasks create and update things too. Deleting is never offered, every change is recorded, and sign-ins stay encrypted on the server: workers only get a link that works while their run is active.

## Make your own agents

On **Agents**, choose **New agent** and describe what it should do ("reviews pull requests for security issues"). The AI reads your project and drafts the agent: its role, instructions and the tools it may use. Ask for changes in plain words, then **Review and create** to check everything in the form before it joins the team. You can also ask for an agent in any project chat, or set one up yourself. Only workspace owners create agents.

## Bring your existing AI setup

Any git repository can be a project. Agents always follow the repo's `CLAUDE.md`. Turn on **Use this repo's agent harness** on a project to also load its `.claude/settings.json` and let them run the repo's own skills (`.claude/skills`) and sub-agents (`.claude/agents`), and list the MCP servers from `.mcp.json` they may start. MCP servers are read from the default branch only, so an agent can't change what runs. Repository hooks never run (see [SECURITY.md](SECURITY.md)).

Already have specialist agents in `.claude/agents`? Open a project's **Harness agents** (card menu) and pick one for a Worklyn role: that role then follows it on this project's tasks, either added to the default instructions or replacing them.

Harness installed as a Claude Code plugin (for example `my-plugin`)? Add it under **Required plugins** on the project. Workers report the plugins they have (see **Workers**); only those with every required plugin take the project's tasks, and the plugin is switched on for those runs. Install it on a worker with `claude plugin install …`; it shows by itself.

## Repository layout

```
apps/server     Fastify API; serves the built web UI
apps/web        React + Vite + shadcn/ui + Tailwind + Motion
apps/desktop    the Windows app and its installer (see its README)
packages/shared zod schemas and constants shared by all apps
apps/worker     worker runtime: repo cache, git worktrees, one adapter per coding AI
packages/db     Kysely schema + migrations (SQLite via node:sqlite, or PostgreSQL)
packages/cli    the `worklyn` command (start, doctor)
```

`apps/worker` runs agent tasks; the built-in local worker starts with the server (`WORKLYN_LOCAL_WORKER=false` disables it; `WORKLYN_CLAUDE_BIN`, `WORKLYN_CODEX_BIN` and `WORKLYN_GEMINI_BIN` set the AI paths).

## Docs

- [Decision log](docs/decisions/decision-log.md) — frozen MVP decisions
- [PRD](docs/PRD.md) — lean product requirements
- [Architecture](docs/architecture/architecture.md) — MVP architecture
- [Development plan](docs/development-plan.md) — step-by-step MVP build plan
- [UI concepts](docs/ui/ui-concepts.md) — goal tree, agent drawer, approvals inbox and more
- [Background discussion](docs/background/ai-workforce-platform-architecture-discussion.md) — original vision document (partly superseded by the decision log)

## Planned usage

```bash
npx worklyn@latest                                 # server + web UI + local worker
npx worklyn worker --server <url> --token <token>  # add another machine
```

## Releasing

Releases are published to npm by GitHub Actions ([`.github/workflows/release.yml`](.github/workflows/release.yml)) when a version tag is pushed, with no npm token stored anywhere (npm trusted publishing), and each version carries provenance: proof it was built from this repository.

1. Set the new version everywhere with `node scripts/version.mjs 0.2.0`, open a pull request, and merge it once CI passes.
2. Tag that commit on `main` and push the tag:

   ```bash
   git tag v0.2.0 && git push origin v0.2.0
   ```

The workflow checks the tag matches the version, runs the checks and tests, publishes `worklyn` to npm, creates a GitHub release with notes and the package attached, adds the signed Linux app to it, and pushes the Docker images to `ghcr.io/worklyn-ai/worklyn` (and to Docker Hub, when the repository has the secrets `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN`).

## License

Worklyn is licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE). The published package also lists the licenses of the third-party libraries its web interface bundles, in `THIRD_PARTY_NOTICES.md`.

Contributions are accepted under the same license.
