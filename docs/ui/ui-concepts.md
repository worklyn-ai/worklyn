# Worklyn — UI Concepts

**Date:** 2026-12-02 · Inspired by reference screenshots shared by the owner (concepts only — Worklyn keeps its own visual identity: dark glass, aurora backdrop, living robot avatars).

## Principles

1. **Alive, not noisy** — motion always means something is happening (agent state, data arriving). Respect reduced-motion.
2. **One glance = whole team** — status is visible everywhere (sidebar counters, card glows, connection lines).
3. **Human in control** — every approval is one click away, and its context (plan, diff, tests) is next to the button.

## Concepts

| #   | Concept                     | Description                                                                                                                                                                                                                                          | Step    |
| --- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| C1  | **Goal tree**               | Manager card at top, task cards below in dependency order; animated connector lines (flowing dashes while work passes between tasks). Each card: role avatar, status chip, branch (`worklyn/<task>`), progress, quick actions. Click → agent drawer. | 4       |
| C2  | **Agent drawer**            | Right-side panel. Tabs: _Chat_ (follow-up instructions; resumes the Claude Code session as a new execution), _Activity_ (tool timeline), _Files_ (diff), _Tests_, _Worktree_ (branch, changes). Also shows dependencies and sub-tasks.               | 3 → 5   |
| C3  | **Sidebar live counters**   | Running / Waiting review / Blocked / Completed counts with colored dots, updating live.                                                                                                                                                              | 4       |
| C4  | **Approvals inbox**         | List with type badge (Plan / Result / Merge / Goal), age + overdue badge, inline ✓ / ✗, open-in-context. Dashboard shows the top items.                                                                                                              | 5       |
| C5  | **Pinned agent tabs**       | Bottom bar of open agents with status dot; quick switching.                                                                                                                                                                                          | 8       |
| C6  | **Split view**              | Up to 4 executions side by side, each streaming its terminal/activity.                                                                                                                                                                               | 8       |
| C7  | **Constellation**           | Radial graph: org → projects → goals → tasks/agents; glowing nodes colored by type, click a node to read it.                                                                                                                                         | Backlog |
| C8  | **Dependency flow diagram** | Compact left-to-right flow (Manager → roles → tasks → merge → goal done) under the goal tree.                                                                                                                                                        | 4       |

## Mapping to Worklyn semantics

- A reference "prompt box on each agent card" maps to **rework / follow-up instructions** on a task — it creates a new execution attempt that resumes the agent's session, and still goes through review (D17).
- "Sub-agents" map to **tasks** of a goal (one agent role per task), not free-spawning agents (D16, managed collaboration).
