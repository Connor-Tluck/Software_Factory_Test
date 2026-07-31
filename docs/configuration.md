# Configuration

## Credentials

Six keys, managed through the Setup page and stored in `~/.ldfactory/.env` at mode
0600. Saving applies them to the running daemon immediately — no restart.

| Key | Required | Purpose |
| --- | --- | --- |
| `LD_SDK_KEY` | Yes | Factory server SDK key. Reads the agent graph, AI configs, and operational flags |
| `LD_API_KEY` | Yes | LaunchDarkly API token. Creates flags and metrics; needs write access to both projects |
| `LD_PROJECT_KEY` | Yes | Factory project — the control plane |
| `LD_APP_PROJECT_KEY` | Yes | App project — the data plane |
| `ANTHROPIC_API_KEY` | Yes | Executes the agents |
| `GITHUB_TOKEN` | No | Pull requests, review comments, cloud handoff. Falls back to `gh auth token` |
| `LD_BASE_URL` | No | Alternate LaunchDarkly API base |

"Required" means required for the AutoFactory chain. An Agent task in local or worktree
mode needs only `ANTHROPIC_API_KEY`.

### Load order

`loadDotEnvUpwards()` runs at daemon boot and applies, in order:

1. `~/.ldfactory/.env`
2. The nearest `.env` walking up from the working directory, to a depth of four

Neither ever overwrites something already set. A variable exported in the daemon's
shell always wins, which is what makes a per-session override work without editing
stored state.

## Daemon and app settings

Environment variables read by the daemon or the Next.js server. None are required.

| Variable | Default | Effect |
| --- | --- | --- |
| `SWF_HOME` | `~/.ldfactory` | Where all local state lives |
| `SWF_DAEMON_PORT` | `4319` | Daemon listen port |
| `SWF_DAEMON_URL` | `http://127.0.0.1:<port>` | Where the Next.js proxy looks for the daemon |
| `SWF_ENVIRONMENT` | `production` | LaunchDarkly environment for control-plane flags |
| `SWF_GRAPH_KEY` | `gha-auto-factory` | Agent graph to probe and provision |
| `SWF_CLAUDE_MODEL` | SDK default | Override the model the Agent harness uses |
| `SWF_DRY_RUN` | unset | `true` skips real AutoFactory execution, for development |
| `LD_CLIENT_ID` | auto-discovered | Browser SDK environment id, when discovery cannot resolve it |

## This app's control plane

Three flags in the factory project govern Software Factory itself. Definitions live in
`packages/contracts/src/control-plane.ts`; provision them from the control-plane card
on the Setup page.

| Flag | Type | Default | Effect |
| --- | --- | --- | --- |
| `swf-harness-default` | string | `claude` | Which harness a new task starts on. `claude` or `autofactory` |
| `swf-run-modes-enabled` | JSON | `{"local":true,"worktree":true,"cloud":true}` | Which execution targets appear at all. Turning one off hides it everywhere |
| `swf-command-center-max-cells` | number | `9` | Ceiling on Command Center cells. Clamped to 1–9 |

They are evaluated against a fixed context:

```json
{ "kind": "user", "key": "swf-factory-ui", "name": "Software Factory UI" }
```

Values are normalized on the way in, so a flag serving something unexpected degrades to
the default for that field rather than breaking the UI.

Changing one of these in LaunchDarkly takes effect in an open browser without a reload
— the JS SDK streams, and the UI re-renders. That is the point of them.

### Where the values came from

The UI reports its flag source rather than hiding it:

| Source | Meaning |
| --- | --- |
| `launchdarkly` | Live from the JS SDK |
| `daemon` | Server-evaluated, because the browser SDK has not connected |
| `defaults` | Built-in, because nothing is wired up yet |

## AutoFactory operational flags

Provisioned into the factory project by the bootstrap script, and read by the chain
harness. They come from `vendor/autofactory/config/agentcontrol/flags/`.

| Flag | Effect |
| --- | --- |
| `auto-factory-ai-provider` | `anthropic`, `cursor`, or `vega`. Only honored in cloud mode — local and worktree runs are pinned to Anthropic |
| `auto-factory-approval-mode` | The approval policy mode |
| `auto-factory-risk-threshold` | Risk score above which a step needs a human |
| `auto-factory-approval-gates` | Which agent nodes require approval |
| `auto-factory-knowledge-graph` | Observability knowledge-graph enrichment |

Local and worktree runs ignore the provider flag on purpose: a Cursor local agent
carries its own shell and git and escapes the sandbox-tool confinement that makes local
execution safe.

## The agent graph

Key `gha-auto-factory` by default, overridable with `SWF_GRAPH_KEY` or `GRAPH_KEY`.
Its definition, AI configs, tools library, and judges live under
`vendor/autofactory/config/agentcontrol/` and are pushed into LaunchDarkly by the
bootstrap script on the Setup page.

Judges are AI configs too — `autofactory-judge-metrics-quality` and
`autofactory-judge-implementation-quality` — and their output arrives as `judge.score`
events.

Provisioning stamps the config version it came from. When that stamp does not match the
checkout you are running, Setup shows a config-drift warning: runs still work, but they
reflect the prompts and tools that were provisioned rather than the ones in your
working copy. Re-run provisioning to reconcile.

## Ports

| Process | Address |
| --- | --- |
| Web | `http://localhost:4318` |
| Daemon | `http://127.0.0.1:4319` |

The daemon binds loopback only and is unreachable from another machine regardless of
the token.
