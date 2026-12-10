# Worklyn — Product Requirements (MVP, lean)

**Status:** Draft for review · **Date:** 2026-12-02 · **Decisions:** see `decisions/decision-log.md`

## 1. Problem

Running several Claude Code sessions across machines is manual: you split work in your head, start each session yourself, watch terminals, and copy results around. There is no shared plan, no supervision point, no record, and no team visibility.

## 2. Product

**Worklyn** is an open-source, install-in-one-command platform where a human gives a software goal, an AI Manager proposes a plan, specialist AI agents execute it on one or more connected machines, and the human approves every consequential step — while watching the agents work live.

> One command to install. One goal in. A supervised AI dev team out.

## 3. Users (MVP)

| User                                   | Needs                                                               |
| -------------------------------------- | ------------------------------------------------------------------- |
| **Owner / developer** (primary)        | Turn a goal into supervised, parallel AI work across their machines |
| **Teammates** (secondary, read-mostly) | See progress — mainly through Flow                                  |

## 4. Core user journey

1. `npx worklyn` → browser opens → create owner account (org created automatically).
2. Create a **project**: point to a git repository, optionally link a Flow project.
3. Local machine is already a worker (built-in). Optionally connect another machine: `npx worklyn worker --server <url> --token <token>`.
4. Enter a **goal** ("Add customer search with paging").
5. **Manager agent** proposes a plan: subtasks, dependencies, agent role per task.
6. Human edits/approves plan → tasks appear in Flow.
7. Agents run on workers, each in its own git worktree/branch; UI shows animated live activity.
8. Each finished task enters **Review** → human accepts or sends back for rework (with comment).
9. Human approves **merge** → worker merges branch (and pushes if configured).
10. Goal completes; history, logs, diffs and token usage remain inspectable.

## 5. Functional requirements

| ID                      | Requirement                                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| **Setup & identity**    |                                                                                                                              |
| REQ-F01                 | Start server + web UI with a single command (`npx worklyn` or `docker run`), no external DB required                         |
| REQ-F02                 | First-run owner signup; built-in email/password login; sessions                                                              |
| REQ-F03                 | Single organization auto-created; all owned data carries `organization_id`                                                   |
| **Projects**            |                                                                                                                              |
| REQ-F04                 | Create/edit project: name, git repo (local path or remote URL), default branch, optional linked Flow project                 |
| **Workers**             |                                                                                                                              |
| REQ-F05                 | Built-in local worker starts with the server (can be disabled)                                                               |
| REQ-F06                 | Remote worker enrollment via one-time token; worker connects outbound only                                                   |
| REQ-F07                 | Worker list with online/offline, capabilities (OS, Claude Code available + version, concurrency), current load               |
| REQ-F08                 | Worker reconnects automatically; in-flight executions are reconciled after reconnect or lease expiry                         |
| **Agents**              |                                                                                                                              |
| REQ-F09                 | Ship 5 agent definitions: Manager, Architect, Backend Dev, Frontend Dev, QA/Reviewer (role, instructions, allowed tools)     |
| REQ-F10                 | Agent definitions editable (instructions, allowed tools, max turns)                                                          |
| **Goals, plans, tasks** |                                                                                                                              |
| REQ-F11                 | Create goal in a project; Manager agent produces a structured plan (tasks, dependencies, role, acceptance criteria)          |
| REQ-F12                 | Plan validated (schema, no dependency cycles, known roles); human can edit, regenerate, approve, or reject                   |
| REQ-F13                 | Orchestrator dispatches ready tasks (all dependencies completed) to available workers; parallel where independent            |
| REQ-F14                 | Each execution runs Claude Code headless in a dedicated git worktree on branch `worklyn/<task-id>`                           |
| REQ-F15                 | Task result review: accept, or request rework with a comment (rework creates a new execution attempt)                        |
| REQ-F16                 | Merge approval: human approves merge of task branch into project branch; optional push                                       |
| REQ-F17                 | Cancel a running task; retry a failed task (human-authorized)                                                                |
| **Visibility**          |                                                                                                                              |
| REQ-F18                 | Live activity: agent state (idle / thinking / editing / running command / waiting for review) streamed to UI with animations |
| REQ-F19                 | Execution detail: streamed log, tool calls, changed files/diff, duration, token usage                                        |
| REQ-F20                 | Task board (kanban by status) per goal/project, live-updating                                                                |
| REQ-F21                 | Audit log of approvals, rejections, merges, enrollments, config changes                                                      |
| **Flow**                |                                                                                                                              |
| REQ-F22                 | On plan approval, create Flow tasks in the linked Flow project; mirror status changes and post result/review comments        |
| REQ-F23                 | Flow sync failures never block execution; they are retried and visible in UI                                                 |

## 6. Non-functional requirements

| ID      | Requirement                                                                                                                                                           |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| REQ-N01 | **Zero setup:** works on Windows, macOS, Linux with Node LTS + git + Claude Code installed                                                                            |
| REQ-N02 | **Reliability:** at-least-once delivery, idempotent task handling; no duplicate merges; executions with unknown outcome are surfaced, not silently retried            |
| REQ-N03 | **Security:** agents cannot approve their own work or change permissions; worker tokens hashed and revocable; per-role tool allowlists; no AI keys stored by platform |
| REQ-N04 | **Portability:** same code runs on SQLite and PostgreSQL (CI tests both)                                                                                              |
| REQ-N05 | **UX:** live updates < 1 s perceived latency on LAN; animations respect reduced-motion                                                                                |
| REQ-N06 | **Extensibility:** runtime, queue, and integration behind interfaces (`RuntimeAdapter`, `TaskQueue`, `IntegrationSync`)                                               |
| REQ-N07 | **Observability:** structured logs with correlation IDs (goal/task/execution/worker)                                                                                  |

## 7. Out of scope (MVP)

Multi-company tenancy · desktop app · non-Claude runtimes · central API keys / model gateway · Docker sandbox · cost caps · SSO · two-way Flow sync · non-software agent roles · marketplace / billing / analytics.

## 8. MVP success criteria (the demo)

On two machines (server PC + one remote worker):

1. Install with one command on each machine.
2. Create a project on a real repo, linked to a Flow project.
3. Enter a goal → Manager plan with ≥ 4 tasks across ≥ 3 roles → approve.
4. Tasks run in parallel on both machines with live animated activity.
5. Review, request one rework, accept, approve merges.
6. Flow shows the tasks with correct final statuses and comments.
7. Kill a worker mid-task → platform detects it, marks the execution, and lets the human retry.

## 9. Resolved questions

| #   | Question                            | Decision                                                                                                        |
| --- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Q1  | Flow MCP connection from the server | URL + access token in Settings, encrypted, test button (D24). **Action:** confirm how Flow issues server tokens |
| Q2  | How workers get the repo            | Worker clones from remote URL into its cache, fetches before each task, uses machine git credentials (D25)      |
| Q3  | Merge conflicts                     | Clean rebase → else agent resolves as rework → human review + merge approval (D26)                              |
| Q4  | Push to remote                      | Per-project: never / ask (default) / auto after merge approval (D27)                                            |
| Q5  | Teammate logins                     | Owner only in MVP; teammates follow in Flow (D28)                                                               |
| Q6  | Merge target                        | Goal integration branch `worklyn/goal-<id>`, then one final approved merge/PR into default branch (D29)         |

## 10. Requirement changes from resolved questions

- REQ-F04: project stores **git remote URL** (+ default branch, push policy, optional Flow project).
- REQ-F16: merge approval merges the task branch into the **goal branch**; a new **goal completion approval** merges (or opens a PR from) the goal branch into the default branch, then pushes per policy.
- REQ-F02: only the owner account in MVP.
