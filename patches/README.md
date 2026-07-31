# Patches against `vendor/autofactory`

Fixes we carry locally for the vendored `launchdarkly-labs/launchdarkly-auto-factory`
submodule. Each one is applied in the submodule working tree and kept here so it can
be reapplied after `git submodule update`, and so it is obvious what we changed and
why when pulling upstream.

Apply with:

```bash
git -C vendor/autofactory apply ../../patches/<name>.patch
```

## `autofactory-bootstrap-backticks.patch`

`bootstrap/create.mjs` has two unescaped backticks inside a template literal
(`` `autofactory` `` in the "Next steps" text, added by upstream PR #15). The file
does not parse at all, so `npm run bootstrap` fails with a `SyntaxError` before doing
any work — for either provider, not just `cursor`. Since provisioning is a hard
prerequisite for every chain run, the setup wizard is dead in the water without this.

Worth upstreaming: the fix is escaping the two backticks. Verify with
`node --check vendor/autofactory/bootstrap/create.mjs`.

## `autofactory-create-metric-description-limit.patch`

The `create_metric` tool description is 1102 characters, and LaunchDarkly rejects
AI tool descriptions over 1024 **bytes** — a limit the original text blows past twice
over, since its em dashes, `↔`, `…`, and curly apostrophes cost three bytes each. So
`bridge provision` fails the tool with a 400 and then skips attaching it to both
`autofactory-metrics-author` variations, leaving the metrics agent unable to create
the metrics a guarded rollout needs. Provisioning exits non-zero, which reads as a
total failure even though everything else succeeded.

The patch rewrites the description to 991 bytes: same rules, ASCII punctuation, and
enough headroom that a small future edit will not silently cross the limit again.

Worth upstreaming. Verify the byte length (not the character count) with:

```bash
node -e "const d=require('./vendor/autofactory/config/agentcontrol/tools/create_metric.json').description; console.log(Buffer.byteLength(d,'utf8'))"
```

After applying it to a project that was already provisioned from the unpatched
config, run `npm run bridge -- upgrade` from `vendor/autofactory` — provisioning
treats the existing variations as done and will not retrofit the attachment.
