# Using the factory

This is the day-to-day walkthrough: what each screen is for, what the choices mean, and
how a change gets from a sentence you typed to a merged pull request.

## The mental model

A **repo** is a git checkout you have connected. A **task** is one unit of intent
against that repo — a prompt, a harness, and a run mode. A task can have many **runs**:
the first one, then one per follow-up. Everything a run does is recorded as an ordered
stream of **events**, which is what the transcript, the step timeline, and the Command
Center cells are all reading.

A task is long-lived. You start it, review what came back, comment on it, let the agent
respond, and eventually ship it. It is closer to a pull request than to a chat message.

## Choosing a harness

**Agent** is open-ended. Describe what you want built and the agent writes it, with
LaunchDarkly tools and skills available over MCP. Tool calls can be gated, so a
sensitive action stops and asks before it runs.

**AutoFactory chain** is the governed path. Six agents run in order:

1. Research & plan
2. Release manifest
3. Flag implementation
4. Metrics & instrumentation
5. Flag tests
6. Code review

It works on a change you already wrote rather than writing one from scratch — the
prompt is where you describe that change or leave a note for the reviewer. Approval
gates sit between the nodes according to the policy in LaunchDarkly, and judges score
the agents' output against the actual git diff.

The default comes from `swf-harness-default`; picking one explicitly always wins.

## Choosing a run mode

| Mode | What happens to your machine |
| --- | --- |
| **Local** | Runs in your checkout, on the branch you are already on. Edits land uncommitted for you to review. Fastest, but only safe one task at a time |
| **Worktree** | Gets its own branch and its own folder under `~/.ldfactory/worktrees/`, cut from the repo's base branch. Your checkout is untouched, so several tasks can run side by side |
| **Cloud** | Commits, pushes a branch, opens a pull request, and runs in GitHub Actions. Close the app and walk away — progress still streams back |

Which modes appear at all is controlled by `swf-run-modes-enabled`.

Local and worktree runs are pinned to the Anthropic runner regardless of what
`auto-factory-ai-provider` serves. A Cursor local agent carries its own shell and git
and would escape the sandbox-tool confinement, so cloud is the only path where the
Cursor and Vega providers are used.

## Creating a task

The composer on the **Tasks** page takes a prompt, a repo, a harness, and a mode.
`⌘↵` (or `Ctrl+↵`) submits without reaching for the button. The task's title is the
first non-empty line of your prompt, trimmed to 72 characters.

Creating a task starts it immediately by default, and you are redirected to the task
page.

## The task page

The header carries the title, repo, branch, harness badge, live status, and a
mode switch. The body is split: transcript on the left, a tabbed panel on the right,
and a ship bar along the bottom.

### Transcript

Assistant text streams in as it is generated, interleaved with thinking, tool calls,
and tool results. Below it sits the composer for follow-ups, which is disabled while a
run is live — stop the run first, or wait for it to finish. `↵` sends; `Shift+↵`
inserts a newline.

A follow-up resumes the provider session rather than starting a cold conversation, so
the agent still remembers the diff it just wrote. That session id lives on the task,
not on the directory, which is why it survives a mode handoff.

### Changes

The diff for the task's workspace. You can:

- **Stage and unstage** individual files
- **Discard** a file's changes
- **Revert a single hunk**, when most of a file is right and one piece is not
- **Comment inline** on a line or a range

Lock files, minified bundles, `dist/`, snapshots, and very large diffs are marked
generated and collapsed until you ask for them.

Inline comments queue up rather than firing one at a time. **Submit review** sends the
whole batch as a single follow-up, which is the same shape as submitting a GitHub
review and produces far better results than reacting to each note in isolation. Each
comment reaches the agent anchored to its file and line range.

### Steps / Chain

For an Agent task this tab is **Steps**: one entry per assistant turn. For a chain task
it is **Chain**: the six nodes in canonical order, with pending nodes drawn before they
run so you can see where you are in the sequence. Judge scores appear against the steps
they graded.

### LaunchDarkly

Every flag, metric, manifest, and judge the run created or reused, with links into
LaunchDarkly. The tab shows a count once there is anything in it. This is the tab that
answers "what did this run actually do to my LaunchDarkly project".

## Approval gates

When a run hits a gate it stops and the task goes to **needs approval** — the only
status in the app that animates, because it is the only one waiting on a person. A gate
card appears under the transcript with what is being asked and, for risk-conditional
gates, the research planner's numeric risk score.

Approve and the run continues from where it paused. Deny and it does not. Nothing times
out on its own; the daemon holds the run open.

Two kinds of gate exist. **Approval** gates come from the chain's policy in
LaunchDarkly and sit between agent nodes. **Tool** gates come from the Agent harness
when a capability-gated tool is invoked.

## Moving a task between local and worktree

The mode switch in the header hands a task from your checkout to a dedicated worktree
or back. The branch and every change travel with it, and the conversation follows
because the session id is on the task.

Two rules apply. You cannot hand off while a run is live — stop it first. And handing
off *to* local fails if your repo has uncommitted changes of its own, because merging
two sets of uncommitted work is not something the app should guess at. Commit or stash
first.

Cloud is not part of this switch; use the ship bar.

## Shipping

The ship bar at the bottom of the task page shows the branch, the base, how many files
are uncommitted, whether the branch is pushed, and the pull request if there is one.

**Open PR** commits anything outstanding, pushes the branch, and creates or updates the
pull request. If the repo has a PR template, it is used.

**Cloud handoff** ships the PR and then adds the `autofactory` label, which is what the
AutoFactory GitHub Action triggers on. The run it starts is followed from here: jobs,
steps, and checks stream into the transcript as they progress. This is a genuine cloud
run with no new infrastructure — the action already existed, and the app is just
driving and watching it.

Once a PR exists, its inline review comments are pulled in and each one gets three
actions: **fix** turns the comment into work for the agent, **ask** sends a question
back to the reviewer, and **reply** posts a plain response. Comments whose lines have
since disappeared from the diff are marked resolved.

Nothing is shippable without an origin remote; the bar says so rather than failing at
the push.

## Command Center

Command Center is the parallel-supervision surface: a grid of live agent sessions, up
to 3×3. It mirrors tasks you have already started rather than creating any.

Pick a layout, then assign tasks to cells — or press **Fill**, which drops in the ones
that most need you: open approval gates first, then running, then failed, then most
recently updated. Cells with an open gate get an amber border and a link straight to
the review; failed ones get a red border. Zoom scales the whole grid between 70% and
120% so you can trade cell count against readability.

**Clear** empties the grid without touching the runs. **Stop all** stops every running
task on it; work already written to disk stays.

Your layout persists in `localStorage`. The cell ceiling is a flag
(`swf-command-center-max-cells`), and lowering it shrinks a grid that is already open
rather than being silently ignored.

Every cell reads from one shared event stream rather than opening its own, because
browsers cap concurrent SSE connections per origin at six and a 3×3 grid would blow
straight through that.

## Stopping, deleting, and cleaning up

**Stop** aborts a live run and leaves everything it had already written in place. If
the daemon has lost track of a run — the process that was hosting it died — pressing
stop reconciles the record instead, so the task stops claiming to be running.

**Delete task** stops the run, removes the worktree if it had one, and drops the task
and its history from the database.

**Remove repo** deletes the repo and its tasks from the factory. The checkout on disk
is left completely alone.

## Task statuses

| Status | Meaning |
| --- | --- |
| `idle` | Created but not running. Open it to start the agent or send a follow-up |
| `running` | An agent is working on it right now |
| `needs approval` | A gate is open and the run is paused until someone answers |
| `done` | The run finished. Review the diff and ship when ready |
| `failed` | The run ended with an error. Read the log and retry |
| `stopped` | Someone stopped it. Work already done is still there |
