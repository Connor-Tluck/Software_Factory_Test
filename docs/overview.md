# Overview

Software Factory is a local workbench for running and steering coding agents against
a LaunchDarkly-governed release pipeline. It is a desktop-shaped app — a Next.js UI
talking to a daemon on your own machine — that connects to the git repositories you
already have checked out, runs agents in them, and shows you the diff, the tool calls,
and the approval gates as they happen.

It is built on the [LaunchDarkly AutoFactory](https://github.com/launchdarkly-labs/launchdarkly-auto-factory)
core, which it consumes as a git submodule rather than forking.

## The problem it was built for

AutoFactory already solved the hard part. It treats agent behavior as live
LaunchDarkly configuration: which tools an agent may call is a capability list in an
AI Config, whether a step needs a human is an approval policy flag, and every agent's
output is scored by a judge against the real git diff rather than against its own
claims about what it did. A change it ships arrives with a flag, metrics, tests, and
a guarded rollout that can re-measure and revert on its own.

What it did not have was a place to watch that happen. Its front ends were a GitHub
Action, a VS Code sidebar, and a CLI. The Action runs where nobody is looking, the
sidebar is a panel, and in the CLI an approval gate is a process that exits with code
3. All three are fine ways to *use* governance and poor ways to *see* it.

Software Factory is the missing surface. The same gate that exits the CLI becomes a
card with two buttons. The same judge score becomes a number next to the step it
graded. The same capability list becomes the reason a tool call stopped and asked.

## Why this matters to LaunchDarkly

**It makes the agent-governance story demonstrable.** The argument for AI Configs and
agent graphs is difficult to make from a slide and easy to make from a screen where a
six-agent chain is visibly pausing for a human, calling only the tools it is allowed
to call, and being graded on its work. This app is the artifact that turns the
platform capability into something a customer can watch.

**The app governs itself, which makes the claim non-rhetorical.** Every policy
decision in Software Factory — which harness a new task defaults to, which execution
modes exist at all, how many agents you may supervise at once — is a flag in the
factory project, read in the browser through the LaunchDarkly JS SDK and streamed.
Flipping `swf-run-modes-enabled` in LaunchDarkly removes cloud mode from the UI while
someone is looking at it, with no deploy and no reload. A tool that ships software
with feature flags being itself shipped with feature flags is both the honest way to
build it and the whole demo.

**It exercises the platform end to end in one place.** A single chain run touches AI
Configs, agent graphs, the tools library, approval policies, judges, flag creation,
metric creation, and guarded rollouts — plus the LaunchDarkly MCP server on the agent
harness side. That breadth is hard to assemble from individual feature demos.

**The two-project split models the enterprise concern.** Agents read their
configuration from a *factory* project and are only ever allowed to create flags and
metrics in a separate *app* project. That separation of control plane from data plane
is the answer to the first question a platform team asks about agentic AI, which is
what stops it from touching something it should not.

## Why this matters to developers

The bottleneck in agent-assisted development moved. Producing a diff is no longer the
slow part; deciding whether to trust one is. Software Factory is built around that
shift.

- **Review is the primary surface, not an afterthought.** The task page is a
  transcript on the left and a diff on the right. You can stage, unstage, discard, and
  revert individual hunks, and leave inline comments that batch into a single
  follow-up the way a GitHub review does — so the agent gets all of your feedback at
  once instead of thrashing on each note.
- **Parallelism you can actually supervise.** Worktree mode gives each task its own
  branch and its own directory, so several agents can work at the same time without
  fighting over your checkout. Command Center puts up to nine of them on one grid and
  surfaces the ones that need you first.
- **Governance you can inspect rather than take on faith.** Every tool call, every
  gate, and every judge score is on screen. When a run is confined, you can see what
  confined it.
- **One surface from local to cloud.** The same task moves between your checkout, a
  dedicated worktree, and a GitHub Actions run without changing tools or losing the
  conversation.

## Two harnesses, one interface

| Harness | What it is | When to reach for it |
| --- | --- | --- |
| **Agent** (`claude`) | Open-ended work through the Claude Agent SDK, with LaunchDarkly tools available over MCP | You want something built, changed, or investigated |
| **AutoFactory chain** (`autofactory`) | Six governed agents — research, manifest, flag, metrics, tests, review — walking a LaunchDarkly agent graph with approval gates between them | You have a change and you want it flagged, measured, tested, and reviewed |

Both harnesses emit exactly the same normalized event stream, which is what lets one
UI render both without growing harness-specific branches. Adding a third harness means
writing an adapter to that event union, never widening the interface.

## What is deliberately not here

The signals inbox, channels and memory, and the multiplayer surfaces are out of scope
for v1. The substrate for signals already exists on the LaunchDarkly side — error
groups, sessions, logs, traces, flag evaluations, guarded-rollout reverts, stale-flag
and flag-health checks — so bringing them in is a wiring job rather than a build.

## Where to go next

- [Getting started](/docs/getting-started) — install, credentials, and your first run
- [Using the factory](/docs/using-the-factory) — the day-to-day walkthrough
- [Architecture](/docs/architecture) — how the three processes fit together
