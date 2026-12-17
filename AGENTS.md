# AGENTS.md

Guide for coding agents (and humans) contributing to My Local Office. Read `README.md` for what the product does; this file covers how the code is laid out and the rules for changing it.

## What this is

A local "virtual office" for Claude Code agents: one employee per git repository, grouped in departments. Each task is a `claude -p` process (stream-json) running in the employee's repo or worktree. A built-in MCP server (`office`) lets agents look up colleagues, ask them questions, delegate tasks and ask the user (the "boss"); permission prompts go through the same MCP and show up in the UI. A Node server + SQLite keeps state and streams events over SSE to a React + Phaser UI. A Tauri app wraps the same server for the desktop.

## Commands

Node 22.18+ and pnpm (versions in `.tool-versions`, `packageManager` in `package.json`).

```bash
pnpm install
pnpm dev          # server (node --watch) + Vite on http://127.0.0.1:5173 (proxies /api to the server)
pnpm start        # built UI + server on http://127.0.0.1:4410, data in ./data
pnpm typecheck    # tsc on server and web
pnpm test         # node:test on apps/server/src/*.test.*
pnpm build        # web build (tsc + vite)
pnpm desktop dev  # Tauri app (needs Rust, see .tool-versions)
```

If the installed app is already running on port 4410, run dev with another port: `OFFICE_PORT=4420 pnpm dev` (the Vite proxy follows `OFFICE_PORT`).

Before opening a PR, run what CI runs: `pnpm typecheck && pnpm test && pnpm build`, plus `bash -n scripts/*.sh` if you touched scripts and `cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml -- -D warnings` if you touched the desktop app.

## Layout

| Path | |
|---|---|
| `apps/server/src/main.ts` | HTTP server: the `routes` table (REST), `/api/events` (SSE), `/mcp`, `/bridge/:id`, uploads, static UI |
| `apps/server/src/office.ts` | Domain logic: departments, employees, tasks, queue, approvals, consultations, delegation, profiles, costs |
| `apps/server/src/runner.ts` | Spawns `claude -p` per run and turns its stream-json into office events |
| `apps/server/src/mcp.ts` | Minimal `office` MCP server (`directory`, `ask_colleague`, `delegate_task`, `ask_boss`, `approve`) |
| `apps/server/src/policy.ts` | What needs the boss's permission (external / destructive actions, read-only commands, allow rules) |
| `apps/server/src/access.ts` | Remote access: tokens, cookies, origin checks, tunnels |
| `apps/server/src/certs.ts` | Trusts the system CAs on top of Node's bundled ones (networks that inspect HTTPS) |
| `apps/server/src/bridge.js` | Anthropic Messages ↔ OpenAI Chat Completions bridge for OpenAI-compatible providers |
| `apps/server/src/folders.ts` | Folder picking for hiring: native system dialog (local only) or directory listing |
| `apps/server/src/db.ts` | SQLite schema, additive migrations, row types, `all`/`get`/`run` helpers |
| `apps/server/src/bus.ts` | `publish()` events (persisted in `events` and pushed over SSE) and employee activity |
| `apps/server/src/i18n.ts` | Server messages shown to the user (en/pt/es) |
| `apps/web/src/store.ts` | zustand store: state, `api()` helper, SSE subscription, replay |
| `apps/web/src/components/` | React UI |
| `apps/web/src/office/` | Isometric floor plan and Phaser scene |
| `apps/web/src/i18n/` | UI strings: `en.ts` is the source, `pt.ts` and `es.ts` are typed by it |
| `apps/desktop/src-tauri` | Tauri app (Rust) that supervises the server, tray and notifications |
| `scripts/` | `install.sh`, `uninstall.sh`, `start.sh`, `stage-app.sh`, `build-release.sh`, service install |

## Conventions

- **No build step on the server.** Node runs the TypeScript directly (type stripping, `erasableSyntaxOnly`): no `enum`, `namespace` or constructor parameter properties. Server imports use the `.ts` extension (`./office.ts`); web imports don't.
- **No runtime dependencies on the server.** Use Node built-ins (`node:sqlite`, `node:http`, `node:test`…). Don't add a dependency to the server or the web app for what a few lines can do.
- **Database.** The schema lives in `db.ts`. Migrations are additive only: new tables with `CREATE TABLE IF NOT EXISTS`, new columns with `addColumn(...)`. Never drop or rename columns; existing user databases must keep working after an update.
- **API.** New endpoints go in the `routes` table in `main.ts`; the logic lives in `office.ts` (or its own module). Signal errors with `throw new HttpError(status, msg().someKey)` (`HttpError` from `office.ts`, `msg` from `i18n.ts`).
- **Events.** State changes the UI must see go through `publish(type, data, { employeeId, taskId })` in `bus.ts`; the web store reacts to them. Task timelines are replayed from the `events` table, so keep event payloads self-contained.
- **Languages.** Text shown to the user is translated: UI strings in `apps/web/src/i18n/{en,pt,es}.ts` (add the key to `en.ts` first; missing translations fail typecheck), server messages in `apps/server/src/i18n.ts`. Prompts, system prompts and MCP tool descriptions go to agents and stay in English.
- **Permissions and access are security-sensitive.** Changes to `policy.ts` or `access.ts` need tests covering the new cases (see `policy.test.ts`, `access.test.ts`). When in doubt, a command should require permission rather than run silently.
- **Tests** use `node:test` + `node:assert/strict`, next to the code as `*.test.ts`. Tests that touch the database set `OFFICE_DATA` to a temp dir and `OFFICE_CLAUDE_BIN=false` *before* importing `db.ts`/`office.ts` (see `office.test.ts`), so they never touch real data or start a real agent.
- **Style.** No formatter or linter is configured: match the surrounding code (2 spaces, single quotes, semicolons, compact code). Identifiers, logs and error messages in English. Comment only the non-obvious *why*.
- **Don't commit** runtime data or build output: `data/`, `apps/web/dist/`, `dist/`, `apps/desktop/src-tauri/{target,app,gen}/`.

## Commits and pull requests

- **Language: English.** Commit messages, PR titles and PR descriptions are written in English (older history has Portuguese; new work doesn't).
- **Format: [Conventional Commits](https://www.conventionalcommits.org).** `<type>(<scope>): <description>`, imperative and lowercase, e.g. `feat(runner): resume sessions from another worktree`, `fix(web): keep the chat scrolled on new messages`.
  - Types: `feat`, `fix`, `docs`, `chore`, `refactor`, `perf`, `test`, `ci`, `build`, `style`. Add `!` for breaking changes (`feat(server)!: ...`).
  - Common scopes: `server`, `web`, `office`, `runner`, `mcp`, `policy`, `access`, `bridge`, `desktop`, `scripts`.
- **PR titles matter:** Release Drafter labels PRs by title and builds the changelog from them (`feat` → minor, `fix`/`chore`/`docs`/others → patch, `!` → major). The title becomes the release note line.
- Work on a branch named `<type>/<short-description>` (e.g. `feat/chat-attachments`); never commit directly to `main`.
- Keep PRs focused, and describe what changed and how you tested it. Include a screenshot for UI changes.
