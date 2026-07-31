# LaunchDarkly Software Factory

A workbench for running and steering coding agents, built on top of the
[LaunchDarkly AutoFactory](https://github.com/launchdarkly-labs/launchdarkly-auto-factory)
core. Two interchangeable harnesses run behind one UI: the Claude Agent SDK for
open-ended work, and AutoFactory's governed graph walker for the flag → metrics →
tests → review chain.

The interesting part is the governance. AutoFactory already treats agent behavior
as live LaunchDarkly configuration — capability-gated tools, pre-execution approval
gates, judges scoring each step against the real git diff, guarded rollouts that
re-measure and revert on their own. Its only front ends were a GitHub Action, a
VS Code sidebar, and a CLI. This is the missing surface.

## Requirements

- Node **22.13+** (uses `node:sqlite`, so no native build step)
- git
- A LaunchDarkly account, for anything involving the chain
- Either `GITHUB_TOKEN` or an authenticated `gh` CLI, for shipping

## Getting started

```bash
git clone --recurse-submodules <this repo>
cd SWF_Version_2
npm install
git -C vendor/autofactory apply ../../patches/autofactory-bootstrap-backticks.patch  # see patches/README.md
npm run build
npm run dev
```

`npm run dev` starts the daemon on `127.0.0.1:4319` and the web app on
`localhost:4318`. Open the web app and work through **Setup**, which checks
credentials, probes both LaunchDarkly projects, and provisions the factory
project.

Plain agent tasks need only Anthropic credentials (an `ANTHROPIC_API_KEY`, or a
logged-in Claude Code install). The AutoFactory chain needs the full set.

## Documentation

Full docs live in [`docs/`](docs/) and render inside the app at
`localhost:4318/docs`.

| Page | What's in it |
| --- | --- |
| [Overview](docs/overview.md) | Why this exists, and what it's worth to LaunchDarkly and to developers |
| [Getting started](docs/getting-started.md) | Requirements, install, credentials, first run |
| [Using the factory](docs/using-the-factory.md) | Harnesses, run modes, review, gates, shipping, Command Center |
| [Architecture](docs/architecture.md) | The three processes and how they fit |
| [Events and state](docs/events-and-state.md) | The event union, the SSE streams, the SQLite schema |
| [Configuration](docs/configuration.md) | Credentials, environment variables, every flag |
| [Daemon API](docs/daemon-api.md) | Every endpoint |
| [Development](docs/development.md) | Layout, scripts, conventions, and the docs contract |

Changing app behavior means updating the page that describes it — see
[Development](docs/development.md#keeping-these-docs-true).

## Architecture

Three processes. The daemon is the only one that touches disk, git, or a model
provider; the browser never holds a credential.

- **`apps/web`** — Next.js 16 App Router, Tailwind v4. Talks to the daemon only
  through `/api/daemon/*` route handlers, which hold the pairing token
  server-side and stream SSE through untouched.
- **`apps/daemon`** — Hono on loopback. Owns git and worktrees, both harnesses,
  the event bus, and SQLite state at `~/.ldfactory/factory.db`. Requires a bearer
  token on every route but `/health`.
- **`packages/contracts`** — the `FactoryEvent` union, domain types, REST
  schemas, and the control-plane flag definitions. The only thing the two sides
  share, so a drift between them is a compile error.
- **`vendor/autofactory`** — the upstream repo as a submodule, globbed into the
  npm workspaces so `@auto-factory/shared` resolves. Consumed, never forked:
  `sandboxTools.ts` in particular is the security boundary for agent file access.

Both harnesses emit the same normalized `FactoryEvent` stream, which is what
keeps the UI from growing harness-specific branches. `WalkEvent` from
AutoFactory's graph walker was documented as being for exactly this, and
`GateController.resolve()` may return a promise — so an approval gate that makes
the CLI exit with code 3 becomes a button in the browser.

## Run modes

- **local** — your checkout, current branch. Edits land uncommitted for review.
- **worktree** — a dedicated branch under `~/.ldfactory/worktrees/`. This is what
  makes Command Center parallelism safe.
- **cloud** — pushes the branch, opens the pull request, and follows the
  AutoFactory GitHub Action the PR triggers. A genuine cloud run with no new
  infrastructure, and the only path where the Cursor and Vega providers work.

Local and worktree runs pin the Anthropic runner regardless of what
`auto-factory-ai-provider` serves: a Cursor local agent carries its own shell and
git, and escapes the sandbox-tool confinement.

## The app governs itself

Every policy decision here is a flag in the factory project, read in the browser
through the LaunchDarkly JS SDK and streamed:

| Flag | Effect |
| --- | --- |
| `swf-harness-default` | Which harness a new task starts on |
| `swf-run-modes-enabled` | Which execution targets appear at all |
| `swf-command-center-max-cells` | Ceiling on concurrent Command Center cells |

Create them from the Setup page. Until they exist, the daemon evaluates
server-side and falls back to built-in defaults; the UI says which of the three
it is using rather than pretending.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Daemon and web app together |
| `npm run build` | Contracts, the vendored packages we use, then the daemon |
| `npm run typecheck` | Both apps |
| `npm test` | Daemon and contracts unit tests |

## Not in v1

The signals Inbox, channels and memory, and the multiplayer surfaces. The
substrate for signals already exists on the LaunchDarkly side — error groups,
sessions, logs, traces, flag evaluations, guarded-rollout reverts, stale-flag and
flag-health checks — so that is a wiring job rather than a build.
