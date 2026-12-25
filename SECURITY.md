# Security

Worklyn runs AI coding agents on your machines with access to your code. This page explains how
it is protected, what it trusts, and how to report a problem.

## Reporting a vulnerability

Please **don't open a public issue** for a security problem. Use GitHub's private reporting
instead: the repository's **Security** tab → **Report a vulnerability**. Include what you found,
how to reproduce it and what it lets someone do. You will get an answer within a few days, and
credit in the release notes if you'd like it.

Only the latest release gets security fixes.

## What Worklyn trusts

- **People on your team.** Owners and members are trusted to ask agents for work on your
  projects. Members can't change projects, workers, integrations or the team.
  An owner can let a member open only some projects (D217): Worklyn hides the others completely
  and never sends their code to that member's machine. This is not a sandbox between projects:
  if a member's task runs on a machine that also holds a hidden project (yours or a Shared one),
  they could ask the agent to read its folder. Let such members use their own machine, and on
  Workers switch on **Only (your name)'s work** for yours.
- **Business people** (D218) ask for work in plain words, follow it and try the result. They are
  refused everything that isn't on a short list: no code, tasks, goals, workers, git, integrations,
  Telegram or access tokens, and no code goes to a computer of theirs. The AI that talks with them
  only reads, without connected services or reference projects, and is told never to show code or
  secrets. That last part is an instruction, not a wall: it reads the repository to answer, so
  don't open a project to someone who must not learn what it does. Drafts it draws (D219) are shown
  in a sandboxed frame where nothing from the AI runs or loads.
- **Clients** (D224) are outside your team. They reach an even shorter list, get no AI chat, and see
  only their own company's requests in the projects you named, never what is marked
  **Only our team**. To check, open Settings → Team → **See what they see** (D225): an owner sees
  exactly what that client can open, read-only, without the client's Inbox.
- **Machines you add as workers.** A worker runs agents with the files and accounts of the
  person signed in on it. Add only machines you control.
- **The coding AIs.** Agents run as Claude Code, Codex or Gemini CLI with an allow-list of tools. Worklyn is not a
  sandbox: an agent can do what its tools allow on the worker. Run workers in a VM or container
  if a project's code or tasks aren't trusted.

Repository content (code, issues, chat attachments) is **not** trusted: it may contain
instructions written to mislead an agent. The protections below limit what such an agent can
reach.

## How it is protected

**Server**

- Listens on `127.0.0.1` only, unless you set `WORKLYN_HOST`.
- A fresh server can only be claimed with the one-time setup link it prints, so whoever reaches
  it first can't become its owner.
- Answers only to its own host names (DNS rebinding defense). Behind a reverse proxy, set
  `WORKLYN_PUBLIC_URL` (and `WORKLYN_TRUST_PROXY=true`), or add names to
  `WORKLYN_ALLOWED_HOSTS`.
- Strict Content-Security-Policy, no framing, `nosniff`, `no-referrer`, HSTS over HTTPS.
- Same-origin check on every change, `SameSite=Lax`, `HttpOnly` session cookies (`Secure` over
  HTTPS), and JSON-only request bodies.
- Passwords hashed with scrypt; sign-in attempts limited per address and per account.
- Tokens for Flow and git hosts are stored encrypted (AES-256-GCM) with a key in the data
  folder (`~/.worklyn/secret.key`). Protect that folder like a password store.
- Calls to addresses people enter (integration servers) refuse link-local and cloud-metadata
  addresses.

**Workers and agents**

- Workers authenticate with a credential (stored hashed on the server) and can be revoked at
  any time from the Workers page.
- A worker can fetch a project only while it runs a task there, and push only its own task
  branches: never the default branch, goal branches, tags or another task's branch.
- Repository hooks never run. A repository's `.claude` settings load only for projects whose
  owner turned on its harness, and MCP servers start only if the owner named them.
- Agents get the worker's environment without credentials: no Worklyn token and no
  `*_TOKEN`, `*_KEY` or `*_SECRET`-style variables, except Claude Code's own sign-in.
- Agents are denied reading well-known credential files (`~/.ssh`, `~/.aws`, git and npm
  credentials, Worklyn's database and key). This is defense in depth, not a sandbox.
- Auto-merge never merges a change to agent settings, instructions or CI (`.claude/`,
  `CLAUDE.md`, `AGENTS.md`, `.mcp.json`, `.github/workflows/`, git hooks) without a person.
- Self-updating workers install only a package whose sha256 matches the build the server
  announced, with install scripts off, and only from an HTTPS server or the same machine
  (`WORKLYN_ALLOW_HTTP_UPDATES=1` for a network you trust).

## Running it safely

- Across networks you don't control, put the server behind HTTPS (a reverse proxy) or a VPN.
- If teammates can reach your server, its built-in worker runs their tasks on your machine.
  Start with `WORKLYN_LOCAL_WORKER=false` if you don't want that.
- Workspace connections (integrations) and reference projects reach agents of every member who
  works there: connect accounts that see only what the whole team may see.
- Keep `~/.worklyn` private and back it up; it holds the database and the encryption key.
- Review goals before shipping, and keep pull requests (not direct pushes) for important
  branches.
