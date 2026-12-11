# Contributing to Worklyn

Thanks for helping. Small fixes are as welcome as big features.

## Find something to work on

- Issues labelled [good first issue](https://github.com/worklyn-ai/worklyn/labels/good%20first%20issue) are small and explain where to start.
- For anything bigger, open an issue first so we can agree on the approach before you write code.
- Found a security problem? Please follow [SECURITY.md](SECURITY.md) instead of opening an issue.

## Set up

You need **Node 22.16+**, **git**, and (to run agents) a coding AI signed in: Claude Code, Codex or Gemini CLI.

```bash
corepack enable
git clone https://github.com/<you>/worklyn.git   # your fork
cd worklyn
pnpm install
pnpm build
pnpm worklyn          # http://127.0.0.1:5690
```

For the web app with hot reload, keep `pnpm worklyn` running and start `pnpm --filter @worklyn/web dev` in a second terminal (it forwards `/api` to the server).

## Before you open a pull request

```bash
pnpm lint
pnpm format:check     # pnpm format fixes it
pnpm test
pnpm build
```

- Keep a pull request to one change, and add or update tests for behaviour you change.
- Bigger product or design choices go in [docs/decisions/decision-log.md](docs/decisions/decision-log.md) as a new row.
- Use neutral sample names in code, tests and docs (for example `acme`, `my-app`), never real company or customer names.
- Write user-facing text in plain, short sentences.

CI runs the same checks on Linux and Windows. A maintainer reviews every pull request.

## License

By contributing you agree that your work is released under the [Apache-2.0 license](LICENSE).
