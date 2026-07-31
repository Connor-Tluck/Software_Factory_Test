# Development

## Layout

```
apps/
  web/                 Next.js 16 App Router — the UI and the daemon proxy
    src/app/           routes: /, /tasks/[id], /command-center, /repos, /setup, /docs
    src/components/    UI, all client components
    src/lib/           api client, store, flags, theme, docs loader
  daemon/              Hono server — git, harnesses, persistence, LaunchDarkly
    src/routes/        one module per resource group
    src/harness/       claude.ts, autofactory.ts
    test/              node:test unit tests
packages/
  contracts/           shared types, event union, Zod schemas, flag definitions
docs/                  the markdown these pages are rendered from
patches/               local fixes against vendor/autofactory
vendor/autofactory/    upstream, as a submodule
```

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Daemon and web app together |
| `npm run dev:daemon` | Daemon only, on `127.0.0.1:4319` |
| `npm run dev:web` | Web only, on `localhost:4318` |
| `npm run build` | Contracts, the vendored packages, then the daemon. Does not build the web app |
| `npm run typecheck` | Contracts, vendor, daemon, and web |
| `npm test` | `node --test` over the daemon and contracts test suites |
| `npm run lint` | ESLint on the web app |

To build the web app for production: `npm run build -w @swf/web`, then
`npm run start -w @swf/web`.

## The submodule and the patches

`vendor/autofactory` is upstream, consumed and never forked. Fixes live as patches in
`patches/` so they stay visible and can be dropped when upstream lands them:

| Patch | Why |
| --- | --- |
| `autofactory-bootstrap-backticks.patch` | Syntax error in `bootstrap/create.mjs` that stops provisioning |
| `autofactory-create-metric-description-limit.patch` | LaunchDarkly caps tool descriptions at 1024 bytes |

Apply with `git -C vendor/autofactory apply ../../patches/<name>.patch`.

## Conventions worth knowing

**`packages/contracts` may not import Node built-ins.** The web app compiles it for the
browser. If a type needs `node:fs`, it belongs in the daemon.

**New daemon capabilities start with a schema.** Add the Zod schema to
`packages/contracts/src/api.ts`, then the route, then the client method. Doing it in
that order is what makes a drift between the two sides a compile error.

**A new harness writes an adapter, not a UI branch.** The point of the `FactoryEvent`
union is that the transcript, timeline, and Command Center never learn which harness
produced what.

**Style comes from tokens.** No hex outside the palette blocks in `globals.css`.
Controls sit on the 28px/32px height grid. Color is spent, not sprinkled: state gets a
tint or a text color, never a tint and a border and a bold weight at once.

## Keeping these docs true

**These docs are part of the app, and a change that makes them wrong is an incomplete
change.** They are the only description of the system that a person reads before
touching it, and stale documentation is worse than none — it is confidently wrong.

The source of truth is the markdown in `docs/`. The pages under `/docs` render it; they
are not written separately.

When you change app code, update the page that describes it:

| Change | Page to update |
| --- | --- |
| A daemon route added, removed, or renamed | [Daemon API](/docs/daemon-api) |
| A change to the `FactoryEvent` union | [Events and state](/docs/events-and-state) |
| A SQLite schema change in `store.ts` | [Events and state](/docs/events-and-state) |
| A new or changed environment variable | [Configuration](/docs/configuration) |
| A new, removed, or retyped `swf-*` flag | [Configuration](/docs/configuration), and the flag table in [Overview](/docs/overview) if the effect is user-visible |
| A new harness, run mode, or process boundary | [Architecture](/docs/architecture), plus [Using the factory](/docs/using-the-factory) |
| Anything that changes what a user clicks or sees | [Using the factory](/docs/using-the-factory) |
| A change to install steps, ports, or required credentials | [Getting started](/docs/getting-started) |
| A change to scripts, layout, or conventions | This page |

Adding a page means creating the markdown in `docs/` and registering it in
`apps/web/src/lib/docs.ts`, which owns the order and the summaries in the sidebar. A
file that is not registered will not appear.

Two things to check after editing:

- Internal links use `/docs/<slug>` and resolve to a registered page.
- The first line of every file is a single `#` heading. It is the page title and the
  sidebar label.
