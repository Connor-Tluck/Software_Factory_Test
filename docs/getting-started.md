# Getting started

## Requirements

- **Node 22.13 or newer.** The daemon stores state in `node:sqlite`, so there is no
  native module to compile — but that module only exists on 22.13+.
- **git**, for repositories, worktrees, diffs, and shipping.
- **A LaunchDarkly account** with two projects, for anything involving the AutoFactory
  chain. Plain agent tasks do not need one.
- **`GITHUB_TOKEN` or an authenticated `gh` CLI**, if you want to open pull requests or
  hand a task to the cloud.

## Install

```bash
git clone --recurse-submodules <this repo>
cd SWF_Version_2
npm install
git -C vendor/autofactory apply ../../patches/autofactory-bootstrap-backticks.patch
npm run build
npm run dev
```

The `--recurse-submodules` matters: `vendor/autofactory` is a submodule and is globbed
into the npm workspaces, so `@auto-factory/shared` will not resolve without it. If you
already cloned without it, run `git submodule update --init --recursive`.

The patch step is not optional — upstream `bootstrap/create.mjs` has a syntax error that
stops provisioning. `patches/README.md` in this repo lists the full set and when each is
needed.

`npm run dev` starts both processes: the daemon on `127.0.0.1:4319` and the web app on
`http://127.0.0.1:4318`. Both bind loopback only, so neither is reachable from another
machine on your network.

## First run

Open `http://localhost:4318`. The sidebar footer tells you whether the daemon is
reachable and whether LaunchDarkly is configured. On a fresh install you will see
"Daemon connected" and "LD setup".

### 1. Work through Setup

Go to **Setup**. The page is three numbered steps plus a control-plane card, and the
chain harness stays unusable until they are all green. Nothing here is onboarding
polish — AutoFactory resolves its agent graph live from LaunchDarkly and does literally
nothing until a factory project has been provisioned.

**Step 1 — Two LaunchDarkly projects.** You need two. The *factory* project is the
control plane: it holds the agent configs, the graph, and the tools library. The *app*
project is the data plane: it is the only place agents are allowed to create flags and
metrics. That separation is what bounds a run's blast radius, and the daemon probes
both with your API token before it will call itself ready.

**Step 2 — Credentials.** Five are required for the chain, one is optional:

| Key | Required | What it unlocks |
| --- | --- | --- |
| `LD_SDK_KEY` | Yes | Reads the agent graph, AI configs, and operational flags from the factory project |
| `LD_API_KEY` | Yes | Creates flags and metrics. Needs write access to both projects |
| `LD_PROJECT_KEY` | Yes | The factory project — agents never write here |
| `LD_APP_PROJECT_KEY` | Yes | The app project — where agents create things |
| `ANTHROPIC_API_KEY` | Yes | Executes the agents |
| `GITHUB_TOKEN` | No | Pull requests, review comments, and cloud handoff |

They are written to `~/.ldfactory/.env` with owner-only permissions and applied to the
running daemon immediately, so readiness goes green without a restart. Nothing lands in
the repository. A variable already exported in the daemon's environment always wins
over what is stored here, which is what makes a shell-level override work.

**Step 3 — Provision the factory project.** This runs AutoFactory's own bootstrap
script, which creates the AI configs, the tools library, the six-node agent graph, and
the operational flags. Progress streams into the log box below the button. It is safe
to re-run: it reconciles rather than duplicates.

When the graph is found, the page shows a green "Ready" card with the node count.

**Control plane.** The last card provisions this app's own `swf-*` flags and shows
where its current values came from — live from LaunchDarkly, evaluated by the daemon,
or built-in defaults. Until the flags exist, the UI runs on defaults and says so rather
than pretending. See [Configuration](/docs/configuration) for what each flag does.

### 2. Connect a repository

Go to **Repos** and enter an absolute path to a git working tree (`~` is expanded). The
daemon validates that it is a git repo, then records its default branch and parses
`owner/name` off the origin remote if there is one.

Nothing is copied. Worktree tasks branch from the repo's default branch, and local
tasks edit the checkout in place.

### 3. Start a task

Back on **Tasks**, the composer appears once you have at least one repo. Pick a repo,
a harness, and a run mode, describe what you want, and press **Start task** or `⌘↵`.
You land on the task page with the transcript already streaming.

For your very first run, use the **Agent** harness in **worktree** mode. It needs only
the Anthropic key, and worktree mode keeps your checkout untouched while you get a feel
for it.

## What gets written where

Everything the daemon owns lives under `~/.ldfactory` (override with `SWF_HOME`):

| Path | Contents |
| --- | --- |
| `~/.ldfactory/config.json` | The pairing token the Next.js server presents to the daemon. Generated on first boot, mode 0600 |
| `~/.ldfactory/.env` | Credentials saved through Setup, mode 0600 |
| `~/.ldfactory/factory.db` | SQLite: repos, tasks, runs, events, gates, review comments |
| `~/.ldfactory/worktrees/` | One directory per worktree-mode task |

Your repositories are never copied or moved, and removing a repo from the app deletes
nothing on disk.

## Troubleshooting

**"Daemon unreachable" in the sidebar.** The daemon is not running or crashed on boot.
Check the `daemon` pane of `npm run dev`. It binds loopback only, so nothing outside
your machine can reach it either way.

**The AutoFactory chain option warns that it is not ready.** Setup is incomplete. The
warning links you there; the specific blockers are listed at the bottom of that page.

**A "config drift" warning on Setup.** The graph in LaunchDarkly was provisioned from a
different version of the AutoFactory config than the checkout you are reading. Runs
still work, but they will not reflect the prompts and tools in your working copy.
Re-run provisioning to reconcile.

**Provisioning fails on a metric description.** Apply
`patches/autofactory-create-metric-description-limit.patch` — LaunchDarkly caps tool
descriptions at 1024 bytes and upstream exceeds it.
