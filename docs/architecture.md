# Architecture

Three processes. The daemon is the only one that touches disk, git, or a model
provider; the browser never holds a credential.

```
Browser
  │  fetch / EventSource
  ▼
Next.js server  (apps/web, :4318)
  │  /api/daemon/* — reads the pairing token from ~/.ldfactory, adds Authorization
  ▼
Daemon  (apps/daemon, 127.0.0.1:4319)
  ├── SQLite            ~/.ldfactory/factory.db
  ├── git + worktrees   your checkouts, ~/.ldfactory/worktrees
  ├── harnesses         Claude Agent SDK  |  AutoFactory chain (6 LD AI configs via agent graph)
  └── LaunchDarkly      server SDK, AI SDK, REST API, MCP (Agent harness only)
```

## The workspaces

| Workspace | Responsibility |
| --- | --- |
| `apps/web` | Next.js 16 App Router, React 19, Tailwind v4. Talks to the daemon only through `/api/daemon/*` |
| `apps/daemon` | Hono on loopback. Owns git, both harnesses, the event bus, and all persistence |
| `packages/contracts` | The `FactoryEvent` union, domain types, Zod request schemas, and the control-plane flag definitions |
| `vendor/autofactory` | The upstream repo as a submodule, globbed into the npm workspaces so `@auto-factory/shared` resolves |

`packages/contracts` is the only thing the two sides share, which is deliberate: a
drift between the daemon's response and the client's expectation is a compile error
rather than a runtime 400. Nothing in it may import a Node built-in, because
`apps/web` compiles it for the browser too.

`vendor/autofactory` is consumed, never forked. Local fixes live as patches in
`patches/` so they stay visible and can be dropped when upstream lands them.
`sandboxTools.ts` in particular is the security boundary for agent file access and is
not something to reimplement.

## Why a daemon at all

Three reasons, in order of weight.

**Credentials.** A browser tab cannot be trusted with an Anthropic key or a
LaunchDarkly API token. Keeping every secret in a separate process, reachable only
over loopback and only with a pairing token, means the front end has nothing worth
stealing.

**Lifetime.** Agent runs outlive page loads. The daemon holds the run, the git
worktree, and the open approval gate; the browser is a view that can disconnect and
reattach without the work noticing.

**Filesystem and git.** Worktrees, hunk-level staging, and `git apply` are not things
a Next.js route handler should be doing, and they need to keep working while nobody
has the app open.

## The proxy and the pairing token

On first boot the daemon generates a random token and writes it to
`~/.ldfactory/config.json` at mode 0600. Every route but `/health` requires it as a
bearer token.

`apps/web/src/app/api/daemon/[...path]/route.ts` is a catch-all that reads the token
from disk server-side and forwards the request. Server-Sent Events pass through
untouched — `experimental.proxyTimeout: 0` in `next.config.ts` is what stops Next from
buffering a stream that is supposed to be live.

The browser therefore addresses `/api/daemon/tasks`, never `127.0.0.1:4319/tasks`, and
the only client-side module allowed to read the token is
`apps/web/src/lib/daemon-server.ts`, which is marked `server-only` so importing it from
a client component fails the build rather than leaking at runtime.

Holding the token means the proxy has to decide who is allowed to spend it. It refuses
any request whose `Sec-Fetch-Site` is not `same-origin`, whose `Origin` is not loopback,
or whose `Host` is not loopback — the last of those is what stops a hostname an attacker
controls from resolving to 127.0.0.1 and passing the origin test. Without it, any page
the user had open could start a run, since a cross-origin POST still takes effect even
though its response is unreadable. Requests carrying none of those headers are local
scripts rather than pages and are forwarded.

Both Next.js processes bind `127.0.0.1` explicitly rather than taking Next's default of
all interfaces, so nothing on the local network can reach the proxy at all.

CORS on the daemon allows `localhost` and `127.0.0.1` origins only.

## Server and client components

The App Router split here is unusual and worth stating plainly: almost everything is a
client component. The app is a live view over a streaming daemon, so state lives in a
React context fed by SSE rather than in server-rendered HTML.

The exceptions are the root layout, the daemon proxy route, `lib/daemon-server.ts`, and
the docs pages — which read markdown off disk at build time and are the only place in
the app rendering static content.

## The harnesses

Both harnesses are drivers for the same interface, and both emit exactly the same
[event union](/docs/events-and-state). That constraint is what keeps the UI
harness-agnostic: a transcript renders identically whether the work came from the
Claude Agent SDK or from a LaunchDarkly agent-graph walk.

**`claude`** (`apps/daemon/src/harness/claude.ts`) drives the Claude Agent SDK with the
LaunchDarkly MCP server attached. Tool permission requests become tool gates. The SDK's
session id is captured from the init message and stored on the task, which is what
makes follow-ups continuations rather than cold starts.

**`autofactory`** (`apps/daemon/src/harness/autofactory.ts`) walks the agent graph
using upstream `@auto-factory/shared`. Two upstream design decisions make this fit
without a fork: `WalkEvent` was documented as being for exactly this kind of adapter,
and `GateController.resolve()` may return a promise — so an approval gate that makes
the CLI exit with code 3 can instead await a button press in a browser.

Adding a third harness means writing an adapter to the event union. It must never mean
widening the UI.

## The six LaunchDarkly agents

The AutoFactory chain is not six hardcoded prompts in Software Factory. It is six
**LaunchDarkly AI configs** wired together by an **agent graph** in the factory project.
Software Factory fetches that graph at run time, walks it node by node, and renders
each step in the UI — but the instructions, models, tools, approval policy, and judges
all live in LaunchDarkly.

The **`claude` harness never runs these six agents.** Only an **AutoFactory chain**
task (local, worktree, or cloud) walks the graph. The Agent harness is a separate,
open-ended path.

### Where they live

| Layer | Location | Role |
| --- | --- | --- |
| **Source of truth (git)** | `vendor/autofactory/config/agentcontrol/` | JSON for the six AI configs, the graph, tools, approval flags, and judges |
| **Provisioned copy (LaunchDarkly)** | Factory project (`LD_PROJECT_KEY`) | Live AI configs, agent graph (`gha-auto-factory` by default), operational flags |
| **Runtime fetch** | `apps/daemon/src/harness/autofactory.ts` | `aiClient.agentGraph(...)` resolves the graph; each node loads its AI config from LD |
| **Execution** | `vendor/autofactory/packages/shared/src/graphWalker.ts` | Walks edges in order; calls `AnthropicAgentRunner.runNode()` per config key |
| **UI** | Task page **Chain** tab, gate cards, **LaunchDarkly** tab | `step.started` / `step.finished` events keyed by config key; `ld.resource` for flags and metrics created in the app project |

Setup pushes the git configs into the factory project. Until that provisioning step
succeeds, the chain harness has nothing to walk.

### The six agents (in pipeline order)

Each row is one **AI config key** in LaunchDarkly. These are the nodes the graph walks
when you start an AutoFactory chain task:

| # | AI config key | Step in the UI | Job |
| --- | --- | --- | --- |
| 1 | `autofactory-research-planner` | Research & plan | Reads the diff, explores the repo, produces a brief for downstream agents |
| 2 | `autofactory-manifest-steward` | Release manifest | Writes or updates the release manifest for the change |
| 3 | `autofactory-flag-implementer` | Flag implementation | Creates or updates the feature flag in the **app** project |
| 4 | `autofactory-metrics-author` | Metrics & instrumentation | Creates metrics and instruments the code path |
| 5 | `autofactory-flag-testing` | Flag tests | Adds or updates flag tests |
| 6 | `autofactory-code-reviewer` | Code review | Reviews the full change set and approves or rejects |

Between nodes, **approval gates** (from `auto-factory-approval-gates` and related flags
in the factory project) can pause the walk until you press Approve or Deny in the UI.
**Judges** (`autofactory-judge-metrics-quality`, `autofactory-judge-implementation-quality`)
are separate AI configs attached to nodes; they score output against the git diff and
emit `judge.score` events — they are not extra steps on the Chain tab.

### How a chain run flows through the architecture

```
Task (harness = autofactory)
  │
  ▼
runner.ts — prepares workspace, starts harness
  │
  ▼
autofactory.ts
  ├── LD server SDK + AI SDK  →  fetch graph `gha-auto-factory` from FACTORY project
  ├── resolveApprovalPolicy   →  read gate flags from FACTORY project
  └── walkGraph()
        │
        ├── for each of the 6 config keys (in graph order):
        │     ├── gate?  →  gate card in UI (daemon holds run open)
        │     ├── runNode(configKey)  →  Anthropic + sandbox tools
        │     ├── judgeHook?  →  judge AI configs score the step
        │     └── step.started / step.finished  →  event bus  →  Chain tab
        │
        └── flag/metric writes  →  REST API (LD_API_KEY)  →  APP project
                                      └── ld.resource events  →  LaunchDarkly tab
```

Local and worktree runs execute each node via the **Anthropic runner** in the daemon,
but the **prompt, instructions, model, and tool attachments** for each node come from
the LaunchDarkly AI config the graph resolved. Cloud handoff runs the same graph in
GitHub Actions; the daemon follows that run and republishes its steps as the same
event types.

### What the Agent harness uses instead

The **`claude` harness** does not walk the six-agent graph. It uses the Claude Agent SDK
with optional **LaunchDarkly MCP** (`@launchdarkly/mcp-server`) for ad hoc flag and
metric access. That path is for open-ended coding tasks, not the governed release
pipeline.

## Run modes and workspaces

The runner prepares a workspace before it starts a harness:

- **local** — the repo path itself, on whatever branch you are on
- **worktree** — `git worktree add` under `~/.ldfactory/worktrees/`, on a branch cut
  from the repo's base branch
- **cloud** — the branch is pushed and the AutoFactory GitHub Action, triggered by the
  pull request, does the work; the daemon follows the run and republishes its jobs,
  steps, and checks as events

Handoff between local and worktree transfers the changes and moves the task's
`workspacePath`. Because the provider session id is on the task rather than the
directory, the conversation survives the move.

## Two LaunchDarkly projects

| Project | Role | Who writes to it |
| --- | --- | --- |
| Factory (`LD_PROJECT_KEY`) | Control plane: agent graph, AI configs, tools, approval policy, operational flags, and this app's own `swf-*` flags | Provisioning, never agents |
| App (`LD_APP_PROJECT_KEY`) | Data plane: the flags and metrics agents create | Agents |

Agents cannot write to the factory project. That is the blast-radius boundary, and it
is enforced by which project key the agent-facing tools are pointed at.

## Flag evaluation, three ways

The UI needs its control-plane flags before it can render, and there are three
situations to handle honestly:

1. **LaunchDarkly JS SDK** — live and streaming, used when a client id resolves
2. **Daemon evaluation** — server-side via the LaunchDarkly server SDK, used when
   `LD_SDK_KEY` is present but the browser SDK has not connected
3. **Built-in defaults** — from `packages/contracts/src/control-plane.ts`

The UI reports which of the three it is using rather than making all three look the
same. "These are defaults because nothing is wired up yet" and "these are live from
LaunchDarkly" are very different statements.

## Related reading

- [Events and state](/docs/events-and-state) — the event union and the SQLite schema
- [Daemon API](/docs/daemon-api) — every endpoint
- [Configuration](/docs/configuration) — environment variables and flags
