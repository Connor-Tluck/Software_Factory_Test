# Daemon API

The daemon is a Hono server bound to `127.0.0.1:4319`. Every route except `/health`
requires the pairing token from `~/.ldfactory/config.json`, presented as
`Authorization: Bearer <token>` or a `?token=` query parameter.

From the browser you never call these directly. The Next.js catch-all at
`/api/daemon/[...path]` holds the token server-side and forwards, so
`GET /tasks` becomes `GET /api/daemon/tasks`.

Request bodies are validated against the Zod schemas in
`packages/contracts/src/api.ts`. The web client infers its argument types from the same
schemas, so a mismatch is a compile error rather than a runtime 400.

## Health

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/health` | The only unauthenticated route. Returns `{ ok, service, version }` |

## Setup

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/setup/status` | Credential presence, both project probes, graph node count, config drift, blocking problems |
| `POST` | `/setup/credentials` | `{ values }`. Writes `~/.ldfactory/.env` and applies to the live process. Unknown keys are ignored |
| `POST` | `/setup/bootstrap` | Runs AutoFactory's provisioning script. Returns immediately; progress arrives on the setup event channel |
| `GET` | `/setup/events` | SSE. Provisioning progress |
| `GET` | `/setup/log` | The same provisioning log as JSON, for a cold load |

## Control plane

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/control-plane` | Current `swf-*` values, which of them exist, the flag source, and the browser SDK client id |
| `POST` | `/control-plane/provision` | Creates any missing `swf-*` flags in the factory project |

## Repos

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/repos` | All repos, each with a freshly derived `webUrl` |
| `POST` | `/repos` | `{ path, name? }`. Validates the git work tree, records the default branch, parses the origin slug |
| `GET` | `/repos/:id/state` | Current branch and dirtiness |
| `DELETE` | `/repos/:id` | Removes the repo and its tasks. Nothing on disk is touched |

## Tasks

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/tasks` | All tasks, each with `running` and `openGates` |
| `POST` | `/tasks` | `{ repoId, prompt, title?, mode?, harness?, base?, start? }`. `mode` defaults to `local`, `harness` to `claude`, `start` to `true`. Returns 201 |
| `GET` | `/tasks/:id` | Task, repo, runs, open gates, and live status. Reconciles a run abandoned by a dead process |
| `POST` | `/tasks/:id/start` | Starts a run. 409 if one is already live |
| `POST` | `/tasks/:id/messages` | `{ text, anchor? }`. A follow-up, resuming the provider session. 409 while running. `anchor` prefixes the prompt with a file and line range |
| `POST` | `/tasks/:id/stop` | Aborts the live run, or reconciles an abandoned one |
| `POST` | `/runs/stop-all` | Stops every running task. Returns the count |
| `POST` | `/tasks/:id/handoff` | `{ mode }`. Moves between `local` and `worktree`, carrying the branch and changes. 409 while running, or if handing off to local with a dirty repo |
| `DELETE` | `/tasks/:id` | Stops the run, removes the worktree, deletes the task and its history |

## Diff and review

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/tasks/:id/diff` | Parsed diff: files, hunks, lines, staged state, and generated-file marking |
| `POST` | `/tasks/:id/diff/stage` | `{ paths }` |
| `POST` | `/tasks/:id/diff/unstage` | `{ paths }` |
| `POST` | `/tasks/:id/diff/discard` | `{ paths }` |
| `POST` | `/tasks/:id/diff/revert-hunk` | `{ path, hunkIndex }` |
| `GET` | `/tasks/:id/comments` | Queued inline comments not yet submitted |
| `POST` | `/tasks/:id/comments` | Queue one comment |
| `DELETE` | `/tasks/:id/comments/:commentId` | Drop a queued comment |
| `POST` | `/tasks/:id/review` | `{ comments }`. Submits the batch as a single follow-up run |

## Shipping

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/tasks/:id/ship` | Shippability, branch, base, uncommitted count, push state, PR summary, PR template path, GitHub auth state |
| `POST` | `/tasks/:id/pr` | `{ title?, body?, draft? }`. Commits, pushes, creates or updates the pull request |
| `GET` | `/tasks/:id/pr/comments` | Inline review comments, with resolved-line detection |
| `POST` | `/tasks/:id/pr/comments` | `{ commentId, action, text? }` where action is `reply`, `fix`, or `ask` |
| `POST` | `/tasks/:id/cloud` | Ships the PR, applies the `autofactory` label, and starts following the Action run |
| `GET` | `/tasks/:id/cloud` | Current Action run: jobs, steps, and checks |

## Gates

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/tasks/:id/gates` | Open gates for a task |
| `POST` | `/gates/:gateId` | `{ approved }`. Releases the waiting run |

## Events

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/tasks/:id/events` | SSE for one task. `?fromSeq=` resumes without replaying |
| `GET` | `/events` | SSE firehose across every task |
| `GET` | `/tasks/:id/transcript` | The task's event history as JSON |

Every event is an envelope with a monotonic per-task `seq`. See
[Events and state](/docs/events-and-state) for the payload union.

## Errors

`HTTPException`s surface with their own status and message. Anything else becomes a
`500` with `{ error }`. An unmatched route returns `404` with
`{ error: "No route for <METHOD> <path>" }`.

Common statuses:

| Status | When |
| --- | --- |
| `400` | Body failed schema validation, or a referenced repo does not exist |
| `401` | Missing or wrong pairing token |
| `404` | Unknown task, repo, or route |
| `409` | The task is running when the operation requires it not to be, or the repo is dirty on a handoff to local |
