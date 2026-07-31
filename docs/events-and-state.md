# Events and state

Everything the UI shows is derived from one ordered event stream per task. There is no
second source of truth for what a run did.

## The event union

Defined in `packages/contracts/src/events.ts`. Both harnesses emit exactly this union.

| Event | Payload | Meaning |
| --- | --- | --- |
| `run.started` | `runId`, `harness`, `mode`, `workspacePath` | A run began |
| `run.finished` | `runId`, `outcome`, `summary?` | A run ended |
| `step.started` | `key`, `index`, `title` | A unit of work began — one agent node for the chain, one assistant turn for Claude |
| `step.finished` | `key`, `index`, `title`, `status`, `tags?`, `output?` | That unit ended. `tags` carries agent routing signals such as `flag_ready` and `risk_score` |
| `message.delta` | `text` | Streaming assistant text, appended to the current step |
| `message` | `role`, `text` | A complete message, for persistence and non-streaming providers |
| `thinking` | `text` | Reasoning output |
| `tool.call` | `id`, `name`, `input?` | A tool was invoked |
| `tool.result` | `id`, `name`, `ok`, `summary?` | It returned |
| `gate.awaiting` | `gateId`, `node`, `kind`, `risk?`, `detail?` | A human decision is now blocking the run |
| `gate.resolved` | `gateId`, `approved` | Someone answered |
| `diff.changed` | `files` | The working tree changed; refetch the diff |
| `ld.resource` | `kind`, `key`, `url?`, `detail?` | A LaunchDarkly flag, metric, manifest, or judge was created or reused |
| `judge.score` | `node`, `judge`, `score`, `reasoning?` | A judge scored an agent's output against verified git-diff evidence |
| `log` | `level`, `message` | Daemon notice. Warnings here are visible but never fatal |
| `error` | `message`, `fatal` | Something went wrong |

## The envelope

What travels over the wire wraps the event:

```ts
interface FactoryEventEnvelope {
  seq: number;      // monotonic per task
  taskId: string;
  runId?: string;
  ts: string;
  event: FactoryEvent;
}
```

`seq` is the reconnect mechanism. A client that drops reconnects with `?fromSeq=<last>`
and gets only what it missed, instead of replaying an hour-long transcript. Every event
is persisted before it is published, so the stream and the database cannot disagree.

## Streams

| Endpoint | Scope |
| --- | --- |
| `GET /tasks/:id/events` | One task. Supports `?fromSeq=` |
| `GET /events` | The firehose — every task, used by the sidebar and Command Center |
| `GET /tasks/:id/transcript` | The same history as JSON, for a cold load |
| `GET /setup/events` | Provisioning progress on its own channel |

Command Center subscribes to the firehose exactly once and fans out in the client.
Browsers cap concurrent SSE connections per origin at six, and a 3×3 grid of
per-cell subscriptions would exceed that.

## Persistence

SQLite via the built-in `node:sqlite`, at `~/.ldfactory/factory.db`. No ORM, no
migration files — the schema is created idempotently on boot by `migrate()` in
`apps/daemon/src/store.ts`.

### `repos`

`id`, `name`, `path` (unique), `slug`, `default_branch`, `created_at`

`webUrl` is deliberately *not* stored. It is derived per request from the remote, so it
follows a remote that gets changed after the repo was added.

### `tasks`

`id`, `repo_id`, `title`, `prompt`, `mode`, `harness`, `status`, `branch`,
`workspace_path`, `session_id`, `pr_number`, `pr_url`, `created_at`, `updated_at`

`session_id` is the provider session, which is what makes follow-ups resume rather than
restart. It is on the task rather than the workspace, which is why a local ↔ worktree
handoff keeps the conversation.

### `runs`

`id`, `task_id`, `harness`, `status`, `outcome`, `started_at`, `finished_at`

A task has many runs: the initial one, plus one per follow-up or review batch.

### `events`

`seq` (autoincrement primary key), `task_id`, `run_id`, `ts`, `payload`

The payload is the JSON-encoded `FactoryEvent`. Indexed on `(task_id, seq)`, which is
the only access pattern that matters.

### `gates`

`id`, `task_id`, `run_id`, `node`, `kind`, `risk`, `detail`, `created_at`,
`resolved_at`, `approved`

`kind` is `approval` (a chain policy gate between agent nodes) or `tool` (a
capability-gated tool call in the Agent harness). An unresolved row is a run that is
still waiting on a person.

### `review_comments`

`id`, `task_id`, `path`, `start_line`, `end_line`, `text`, `created_at`, `submitted`

Inline diff comments queue here until the batch is submitted, at which point they
become a single follow-up run.

## Domain types

All in `packages/contracts/src/models.ts` and shared verbatim with the browser.

```ts
type RunMode     = "local" | "worktree" | "cloud";
type HarnessKind = "claude" | "autofactory";
type TaskStatus  = "idle" | "running" | "awaiting_approval"
                 | "completed" | "failed" | "stopped";
type RunOutcome  = "approved" | "rejected" | "stalled"
                 | "gated" | "completed" | "error" | "stopped";
```

## Chain node identity

The chain's six nodes have stable keys, a canonical order, and human titles, all in
`packages/contracts/src/events.ts`:

| Key | Title |
| --- | --- |
| `autofactory-research-planner` | Research & plan |
| `autofactory-manifest-steward` | Release manifest |
| `autofactory-flag-implementer` | Flag implementation |
| `autofactory-metrics-author` | Metrics & instrumentation |
| `autofactory-flag-testing` | Flag tests |
| `autofactory-code-reviewer` | Code review |

The order is used to draw pending steps before they run, so the timeline shows where a
run is in the sequence rather than only what it has already done. An unknown key — a
renamed agent, a custom graph — falls back to displaying the key itself.
