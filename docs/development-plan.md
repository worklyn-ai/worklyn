# Worklyn — Development Plan (MVP)

**Status:** Steps 0–8 implemented (2026-12-02) · **Date:** 2026-12-02 · **Inputs:** `decisions/decision-log.md`, `PRD.md`, `architecture/architecture.md`

## Working rules

- **Step by step.** Each step ends in something runnable and demoable, then a commit. Stopping after any step leaves a working product.
- **One step = one branch → PR to `main`.** Commit and push only with the owner's approval.
- **Definition of done (every step):** builds, lint + typecheck clean, tests for the step pass (SQLite; Postgres from Step 2), README/docs updated if behavior changed, demo instructions written in the PR.
- **Token discipline:** no speculative features; anything not in the step goes to the backlog section below.

## Environment (verified 2026-12-02)

Node 24.20 · pnpm (installed) · git 2.55 · Claude Code 2.1.334 · Windows 11 (dev machine). Target support: Node LTS (≥ 22) on Windows, macOS, Linux.

## Steps

### Step 0 — Repository bootstrap

- git init, `main` branch, remote `origin` = the project GitHub repository.
- `.gitignore`, `.editorconfig`, docs committed.
- **Demo:** repo on GitHub with docs.

### Step 1 — Skeleton and one-command start

- pnpm workspace + Turborepo: `apps/server`, `apps/web`, `apps/worker`, `packages/shared`, `packages/db`, `packages/cli`.
- TypeScript strict, ESLint + Prettier, Vitest, shared tsconfig.
- Fastify server: `/api/health`, serves built web UI; single port; data dir `~/.worklyn`.
- Web: React + Vite + Tailwind + shadcn/ui; app shell (sidebar, header, empty Dashboard) with a first Motion animation (animated empty-state agent avatar).
- CLI: `worklyn` starts server and opens browser; `worklyn doctor` checks Node, git, Claude Code.
- GitHub Actions CI: install, lint, typecheck, test, build.
- **Demo:** `pnpm dev` and `node packages/cli start` → browser shows the animated empty dashboard; `worklyn doctor` prints checks.
- **Covers:** REQ-F01 (partial), REQ-N01.

### Step 2 — Data layer, auth, projects, agents

- Kysely + `node:sqlite` schema and migrations for SQLite and PostgreSQL (D30); every org-owned query goes through a `Scope` that applies `organization_id`.
- First-run owner signup, login/logout, session cookie (scrypt, D31); same-origin check on writes; login rate limit.
- Projects CRUD (remote URL, default branch, push policy, Flow project id placeholder).
- Seed 5 agent definitions; agent list + edit screen.
- Audit log table and writes for config changes.
- CI runs tests against SQLite and PostgreSQL.
- **Demo:** sign up, create a project, view/edit agents.
- **Covers:** REQ-F02, F03, F04, F09, F10, F21 (partial), REQ-N04.

### Step 3 — Built-in worker runs one task (the core loop)

- Worker runtime inside the server process (local worker); WebSocket protocol v1 (shared zod schemas).
- DB task queue with leases, heartbeats, `lost` detection.
- Repo cache clone + fetch; git worktree per task.
- Claude Code adapter: headless stream-json → normalized `RuntimeEvent`s; usage capture.
- "Run single task" (manual task, chosen role) → live log + tool timeline in UI; cancel.
- **Demo:** create a manual task on a real repo, watch Claude Code work live, see the branch and diff.
- **Covers:** REQ-F05, F13 (single), F14, F17 (cancel), F19, REQ-N02 (partial), N07.

### Step 4 — Goals, Manager plan, approval, DAG execution

- Goal creation; Manager execution produces plan JSON; zod + DAG validation; one auto-repair attempt.
- Plan editor (edit tasks, dependencies, roles, acceptance criteria), approve/reject/regenerate.
- Goal branch creation; dispatcher runs Ready tasks in dependency order, in parallel up to worker capacity.
- Goal tree view (live), plan editor, sidebar status counters.
- Accept & merge into the goal branch, which unlocks dependent tasks (moved up from Step 5, D39).
- **Demo:** goal → plan → approve → tasks run in order.
- **Covers:** REQ-F11, F12, F13, F20.

### Step 5 — Review, merge, conflicts, goal completion

- Task review (accept / rework with comment → new execution attempt).
- Conflict handling: rebase onto goal branch; on conflict → rework execution for the agent (basic merge into the goal branch shipped in Step 4).
- Goal final approval: merge or PR into default branch; push policy.
- Retry for failed/lost executions; approvals inbox.
- **Demo:** full goal lifecycle including one rework and one conflict.
- **Covers:** REQ-F15, F16, F17 (retry), F21, REQ-N02, N03.

### Step 6 — Remote workers

- `worklyn worker --server --token`: enrollment, credential storage, outbound WebSocket, reconnect + reconcile.
- Workers page: status, capabilities, load, revoke; enrollment token UI.
- Kill-worker-mid-task scenario handled.
- **Demo:** second machine joins; tasks spread across both; kill test.
- **Covers:** REQ-F06, F07, F08.

### Step 7 — Flow sync

- Settings: Flow MCP URL + token (encrypted), test connection.
- Outbox + MCP client sync: create tasks on plan approval, status mirror, comments.
- Sync status/errors visible in UI.
- **Prerequisite:** owner confirms how Flow issues server tokens.
- **Covers:** REQ-F22, F23.

### Step 8 — Live animation polish and packaging

- Agent "floor" dashboard with full state animations; board card transitions; reduced-motion.
- Publishable `worklyn` npm package bundling server + web + worker; Docker image.
- **Demo:** the MVP success scenario from PRD §8 end-to-end, installed via `npx` on two machines.
- **Covers:** REQ-F18, REQ-N05, REQ-F01 (final).

## Backlog (post-MVP, not scheduled)

Cost caps · desktop wrapper · Docker sandbox · OpenHands adapter · central model gateway · SSO · teammate logins/roles · two-way Flow sync · NATS queue · multi-company tenancy (RLS) · license choice before public release.
