# Worklyn — Architecture (MVP)

**Status:** Draft for review · **Date:** 2026-12-02 · **Decisions:** `../decisions/decision-log.md` · **Requirements:** `../PRD.md`

## 1. Shape in one picture

```mermaid
flowchart LR
    subgraph USER["Browser"]
        UI["Web UI<br/>React + shadcn/ui + Motion"]
    end

    subgraph SERVER["npx worklyn  (one Node process)"]
        API["Fastify REST + OpenAPI"]
        WSU["WebSocket: UI events"]
        WSW["WebSocket: worker channel"]
        ORCH["Orchestrator<br/>(plans, DAG, dispatch, leases)"]
        SYNC["Flow Sync<br/>(outbox + MCP client)"]
        LW["Built-in local worker"]
        DB[("SQLite (default)<br/>or PostgreSQL")]
        FS[("Data dir: logs, artifacts")]
    end

    subgraph REMOTE["npx worklyn worker  (other machines)"]
        RW["Worker"]
        CC2["Claude Code (headless)"]
        WT2["git worktrees"]
    end

    FLOW["Flow MCP server"]

    UI <--> API
    UI <--> WSU
    API --> ORCH
    ORCH --> DB
    ORCH <--> WSW
    LW <--> ORCH
    RW <-->|outbound WSS| WSW
    RW --> CC2 --> WT2
    ORCH --> SYNC --> FLOW
    API --> FS
```

**Principle (kept from the original doc):** the server decides, workers execute, humans supervise. Organization ≠ Agent ≠ Runtime ≠ Worker ≠ Task.

## 2. Packages (monorepo)

```
worklyn/
├─ apps/
│  ├─ server/     Fastify API, orchestrator, WS hubs, Flow sync, serves built web UI
│  ├─ web/        React + Vite + shadcn/ui + Tailwind + Motion
│  └─ worker/     Worker runtime + Claude Code adapter + git worktree manager
├─ packages/
│  ├─ shared/     zod schemas: API DTOs, WS protocol messages, plan schema, enums
│  ├─ db/         Drizzle schema + migrations (SQLite & PostgreSQL)
│  └─ cli/        `worklyn` bin: `worklyn` (server+local worker), `worklyn worker`, `worklyn doctor`
└─ docs/
```

The published npm package `worklyn` bundles server, built web assets, and worker so `npx worklyn` needs nothing else.

## 3. Domain model (core entities)

| Entity          | Key fields                                                                                                            | Notes                                             |
| --------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Organization    | id, name                                                                                                              | One row in MVP                                    |
| User            | id, email, password_hash, role                                                                                        | Owner + optional members                          |
| Project         | id, org_id, name, repo_url/path, default_branch, flow_project_id?                                                     |                                                   |
| AgentDefinition | id, org_id, role, name, instructions, allowed_tools[], max_turns, runtime=`claude-code`                               | 5 seeded roles                                    |
| Worker          | id, org_id, name, token_hash, os, capabilities, max_concurrency, last_seen_at, status                                 |                                                   |
| Goal            | id, project_id, prompt, status, created_by                                                                            |                                                   |
| Plan            | id, goal_id, version, status (proposed/approved/rejected), json                                                       | Versioned: regenerate/edit creates new version    |
| Task            | id, goal_id, plan_id, key, title, description, role, acceptance_criteria, depends_on[], status, branch, flow_task_id? | **Business status**                               |
| Execution       | id, task_id, attempt, worker_id, status, lease_expires_at, started/ended_at, exit_reason, tokens_in/out, cost_usd?    | **One attempt**; separate from task status        |
| ExecutionEvent  | id, execution_id, seq, type, payload, ts                                                                              | Streamed log/tool events; large blobs to data dir |
| Approval        | id, subject_type (plan/task/merge), subject_id, decision, comment, user_id, ts                                        | Agents can never write here                       |
| AuditLog        | id, org_id, actor, action, subject, data, ts                                                                          | Append-only                                       |
| SyncOutbox      | id, target=`flow`, op, payload, status, attempts, next_attempt_at, last_error                                         | Reliable Flow sync                                |

Every org-owned table has `organization_id`; all queries go through a repository layer that injects it (no ad-hoc queries).

## 4. State machines

**Task (business status)**

```mermaid
stateDiagram-v2
    [*] --> Pending: plan approved
    Pending --> Ready: deps completed
    Ready --> Running: execution leased
    Running --> Review: execution succeeded
    Running --> Failed: execution failed / lost
    Failed --> Ready: human retry
    Review --> Ready: rework requested
    Review --> Accepted: human accepts
    Accepted --> Merged: merge approved & done
    Accepted --> MergeConflict: conflict
    MergeConflict --> Accepted: human resolved
    Pending --> Cancelled
    Ready --> Cancelled
    Running --> Cancelled
    Merged --> [*]
```

**Branching (D29):** on plan approval the server creates the goal branch `worklyn/<person>/goal-<id>` (D213) from the default branch. Task branches `worklyn/<task-id>` start from the goal branch; `Merged` means merged **into the goal branch**. A task's dependents become `Ready` only when it is Merged (so downstream agents see upstream code).

**Conflicts (D26):** before merging, the worker rebases the task branch onto the goal branch. If the rebase is clean → merge. If it conflicts → the task returns to `Ready` with a "resolve conflict" rework execution for the same agent → human review → merge approval again.

**Goal completion:** when all tasks are Merged or Cancelled, the goal waits in `AwaitingFinalApproval`; the human approves one merge (or PR) of the goal branch into the default branch, then the push policy (D27: never / ask / auto) applies. Goal → `Done`.

**Execution (attempt status):** `queued → leased → running → succeeded | failed | cancelled | lost`. `lost` = lease expired without heartbeat; never auto-retried (REQ-N02) — the task goes to `Failed` with reason, human decides.

## 5. Task delivery (DB queue + leases)

- Dispatcher loop (every ~1 s and on events) selects `Ready` tasks, picks a worker with free capacity, and creates an `Execution(queued)` — **idempotency key = (task_id, attempt)** (unique constraint).
- Assignment is pushed over the worker WebSocket; worker replies `accept` → execution `leased`, `lease_expires_at = now + 60s`.
- Worker heartbeats every 15 s per execution → lease extended.
- Lease expiry → `lost`, and an automatic continuation is queued (at most 2 in a row, D94). If the worker comes back still running it (reconnect, heartbeat or result) before anyone started the task again, the run is taken back and the waiting continuation dropped; otherwise the worker is told to stop it. After a server restart or a detected sleep, running tasks get a fresh lease first.
- Atomic claim via a single conditional `UPDATE … WHERE status='queued' … RETURNING` (works in SQLite and PostgreSQL).
- All behind `TaskQueue` interface so NATS can replace it later.

## 6. Worker protocol (WebSocket, JSON, zod-validated, versioned)

| Direction | Message                                                          | Purpose                                     |
| --------- | ---------------------------------------------------------------- | ------------------------------------------- |
| W→S       | `hello {workerId, version, caps, runningExecutions[]}`           | Connect/reconnect; reconcile in-flight work |
| S→W       | `welcome {protocolVersion}` / `reconcile {keep[], abort[]}`      |                                             |
| W→S       | `heartbeat {executionIds[], load}`                               | Liveness + lease renewal                    |
| S→W       | `assign {execution, task, agentDefinition, repo, baseRef}`       |                                             |
| W→S       | `accept` / `reject {reason}`                                     |                                             |
| W→S       | `event {executionId, seq, type, data}`                           | Activity stream (dedup by seq)              |
| W→S       | `result {executionId, status, branch, headSha, diffStat, usage}` |                                             |
| S→W       | `cancel {executionId}`                                           |                                             |
| S→W       | `merge {taskId, branch, into, push}` → W→S `mergeResult`         | Only after human merge approval             |

Enrollment: owner creates a one-time token in UI → `worklyn worker --server URL --token T` exchanges it (HTTPS) for a long-lived worker credential stored locally; server stores only its hash; revocable.

## 7. Claude Code runtime adapter

```ts
interface RuntimeAdapter {
  detect(): Promise<{ available: boolean; version?: string }>;
  run(input: RunInput, signal: AbortSignal): AsyncIterable<RuntimeEvent>;
}
```

- Launch: `claude -p <prompt> --output-format stream-json --verbose` with `cwd` = task worktree, role instructions appended to the system prompt, per-role tool allowlist, and a max-turns limit. (Exact flags to be pinned against the installed Claude Code version in the worker slice; `worklyn doctor` checks it.)
- The stream-json events are mapped to normalized `RuntimeEvent`s: `thinking`, `tool_use(Edit|Write|Bash|Read…)`, `tool_result`, `message`, `usage`, `done`.
- These drive the UI animation states (§10).
- Repo (D25): the worker clones the project's remote URL once into `<cache>/<project>` using the machine's own git credentials, and runs `git fetch` before each task.
- Worktree: `git worktree add <cache>/<project>/wt/<task-id> -b worklyn/<task-id> worklyn/goal-<id>`; removed after merge or cancel.
- **Manager planning** is also an execution (role = Manager) that must output JSON matching the `Plan` zod schema; the server validates (schema, unique keys, known roles, acyclic DAG) and asks the Manager to fix invalid output once before showing an error.
- Role tool policy (initial): Manager/Architect/QA — read-only + tests (no Edit outside docs for Architect); Backend/Frontend — Edit/Write/Bash within worktree. No agent gets `git push`; merges are performed by the worker only on a `merge` message.

## 8. Flow sync (one-way, outbox)

- Domain events (`plan.approved`, `task.status_changed`, `task.reviewed`, `task.merged`) write `SyncOutbox` rows **in the same transaction**.
- A sync worker drains the outbox via an MCP client (`@modelcontextprotocol/sdk`) to the Flow MCP server: create tasks in the linked Flow project, update status, post comments (result summary, review decision, branch/merge).
- Retries with backoff; failures are shown in the UI, never blocking execution (REQ-F23). Flow IDs stored on Task (`flow_task_id`) for idempotent updates.
- Status mapping (Worklyn → Flow) configured per project; default: Pending/Ready → To do, Running/Review/Accepted → In progress, Merged → Done, Cancelled → Cancelled.
- **Connection (D24):** Flow MCP URL + access token entered in Settings, stored encrypted, verified with a "Test connection" call (e.g. `flow_get_my_profile`). Action: confirm how Flow issues tokens for server use.

## 9. Security (MVP)

| Boundary  | Control                                                                                                                                               |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity  | Users: password (argon2) + HTTP-only session cookie. Workers: hashed revocable credential. Agents: no identity that can call the API.                 |
| Approval  | Approvals only via authenticated human UI/API; no code path from agent events to `Approval`                                                           |
| Execution | Git worktree per task; Claude Code tool allowlist per role; no push rights for agents; timeouts and max-turns                                         |
| Network   | Workers connect outbound only; TLS recommended for remote (`--server https://…`); server binds to localhost by default, LAN/remote exposure is opt-in |
| Secrets   | No AI keys stored (Claude login is per machine); Flow credential stored encrypted with a key in the data dir                                          |
| Audit     | Append-only audit log for approvals, merges, enrollments, config changes                                                                              |

**Accepted MVP risk:** worktrees are not a sandbox — an agent with Bash can reach outside its folder. Mitigated by role allowlists and trusted internal use; Docker isolation is a later option behind the same adapter.

## 10. UI and live experience

- Stack: React + Vite + shadcn/ui + Tailwind + Motion; TanStack Query for REST; one WS connection for live events.
- Screens: New chat (the first screen, D194) · Projects · Goal (plan editor + task board) · Task/Execution detail (log, tool timeline, diff) · Workers · Agents · Approvals inbox · Settings (Flow, enrollment tokens).
- **Agent states → animation:**

| State (from RuntimeEvent) | Animation idea                                             |
| ------------------------- | ---------------------------------------------------------- |
| idle                      | Avatar breathing gently, dimmed                            |
| thinking                  | Pulsing aura + animated thought dots                       |
| editing (Edit/Write)      | Typing-cursor shimmer, file name ticker, live line counter |
| running command (Bash)    | Terminal glyph spinner, scrolling output preview           |
| waiting for review        | Bell wiggle + badge on Approvals                           |
| failed / lost             | Shake + red fade; reconnecting dots for lost workers       |
| task moves column         | Shared-layout card slide on the board                      |

- All motion disabled/reduced under `prefers-reduced-motion`.

## 11. Configuration & deployment

- Data dir: `~/.worklyn` (override `WORKLYN_DATA_DIR`): SQLite file, logs, artifacts, encryption key.
- `DB_TYPE=sqlite|postgres`, `DB_URL`, `WORKLYN_PORT` (default 5678-style single port), `WORKLYN_LOCAL_WORKER=true|false`.
- Docker image runs the same entrypoint; mount data dir as a volume.
- `worklyn doctor`: checks Node version, git, Claude Code presence/login, DB connectivity, server reachability.

## 12. Key risks

| Risk                                          | Mitigation                                                                                    |
| --------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Claude Code CLI output format changes         | Adapter isolates parsing; version check in `doctor`; contract tests on recorded streams       |
| Parallel branches conflict at merge           | Dependents wait for Merged; rebase attempt; conflicts go to human                             |
| Token cost runaway (no cap in MVP)            | Max-turns per role, usage recorded and visible per task/goal; cost cap is first post-MVP item |
| SQLite write contention with many workers     | WAL mode; Postgres option for larger installs                                                 |
| Agent escapes worktree                        | Allowlists, internal trust; Docker isolation later                                            |
| Flow MCP availability/auth for server process | Outbox decouples; confirm Q1 early                                                            |
