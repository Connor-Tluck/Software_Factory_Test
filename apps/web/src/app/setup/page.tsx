"use client";

/**
 * The setup wizard. AutoFactory resolves its agent graph live from LaunchDarkly
 * and does nothing at all until a factory project has been provisioned, so this
 * page is load-bearing rather than onboarding polish: the chain harness is
 * unusable until every step here is green.
 */

import type { FactoryEventEnvelope, SetupStatus } from "@swf/contracts";
import clsx from "clsx";
import { AlertTriangle, ArrowRight, Check, ExternalLink, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Badge, Button, Card, Eyebrow, Field, Spinner, inputClass } from "@/components/ui";
import { api, subscribeToSetupEvents } from "@/lib/api";
import { useFlags } from "@/lib/flags";
import { useStore } from "@/lib/store";

type StepState = "done" | "blocked" | "pending";
type Tone = "success" | "error" | "muted";

const CREDENTIAL_FIELDS: Record<string, { placeholder: string; secret: boolean }> = {
  LD_SDK_KEY: { placeholder: "sdk-…", secret: true },
  LD_API_KEY: { placeholder: "api-…", secret: true },
  LD_PROJECT_KEY: { placeholder: "auto-factory", secret: false },
  LD_APP_PROJECT_KEY: { placeholder: "my-app", secret: false },
  ANTHROPIC_API_KEY: { placeholder: "sk-ant-…", secret: true },
  GITHUB_TOKEN: { placeholder: "ghp_… (optional)", secret: true },
};

export default function SetupPage() {
  const { setup, refreshSetup } = useStore();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string>();
  const [logLines, setLogLines] = useState<{ level: string; message: string }[]>([]);
  const [provisioning, setProvisioning] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  const appendEnvelope = useCallback(
    (envelope: FactoryEventEnvelope) => {
      const event = envelope.event;
      if (event.type === "log") {
        setLogLines((lines) => [...lines, { level: event.level, message: event.message }]);
      } else if (event.type === "run.finished") {
        setProvisioning(false);
        void refreshSetup();
      }
    },
    [refreshSetup],
  );

  useEffect(() => {
    void api
      .setupLog()
      .then(({ events }) => events.forEach(appendEnvelope))
      .catch(() => {
        // An empty provisioning log is the normal first-run state.
      });
    return subscribeToSetupEvents(appendEnvelope);
  }, [appendEnvelope]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [logLines]);

  const save = async () => {
    setSaving(true);
    setError(undefined);
    try {
      await api.saveCredentials(draft);
      setDraft({});
      await refreshSetup();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  };

  const recheck = async () => {
    setChecking(true);
    await refreshSetup();
    setChecking(false);
  };

  const provision = async () => {
    setError(undefined);
    setLogLines([]);
    setProvisioning(true);
    try {
      await api.bootstrap();
    } catch (caught) {
      setProvisioning(false);
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  const credentials = setup?.credentials ?? [];
  const missingRequired = credentials.filter((credential) => credential.required && !credential.present);
  const projectsResolved = Boolean(setup?.factoryProject?.reachable && setup?.appProject?.reachable);
  const graphFound = Boolean(setup?.graph?.found);

  const projectsState: StepState = projectsResolved
    ? "done"
    : missingRequired.length > 0
      ? "pending"
      : "blocked";
  const graphState: StepState = graphFound ? "done" : projectsResolved ? "blocked" : "pending";

  return (
    <div className="mx-auto max-w-4xl px-8 py-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <Eyebrow>Setup</Eyebrow>
          <h1 className="mt-1 font-display text-[22px] font-semibold">Factory readiness</h1>
          <p className="mt-2 max-w-2xl text-sm text-fg-muted">
            The chain harness reads its agent graph, tools, and approval policy live from LaunchDarkly, so
            everything below has to be in place before an AutoFactory run will start. Plain agent tasks only
            need the Anthropic key.
          </p>
        </div>
        <Button variant="secondary" onClick={recheck} disabled={checking}>
          {checking ? <Spinner /> : <RefreshCw className="size-4" />}
          Re-check
        </Button>
      </div>

      {setup?.ready ? (
        <Card className="mt-6 flex items-center gap-3 border-success-border bg-success-bg p-4">
          <Check className="size-5 shrink-0 text-success-text" />
          <div className="text-sm">
            <p className="font-medium">
              Ready. Both projects resolve and the graph has {setup.graph?.nodeCount} nodes.
            </p>
            <p className="text-fg-muted">
              Start a chain run from the{" "}
              <Link href="/" className="text-accent-text underline-offset-2 hover:underline">
                task list
              </Link>
              .
            </p>
          </div>
        </Card>
      ) : null}

      {error ? (
        <Card className="mt-6 flex items-start gap-3 border-danger-border bg-danger-bg p-4 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger-text" />
          <span>{error}</span>
        </Card>
      ) : null}

      <Step
        index={1}
        title="Two LaunchDarkly projects"
        state={projectsState}
        description="AutoFactory splits the control plane from the data plane. The factory project holds the agent configs, graph, and tools; the app project is the only place agents create flags and metrics. That separation is what bounds a run's blast radius."
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <ProjectCard
            label="Factory project"
            role="Control plane — agent configs, graph, tools"
            project={setup?.factoryProject}
          />
          <ProjectCard
            label="App project"
            role="Data plane — flags and metrics agents create"
            project={setup?.appProject}
          />
        </div>
      </Step>

      <Step
        index={2}
        title="Credentials"
        state={missingRequired.length === 0 && credentials.length > 0 ? "done" : "blocked"}
        description="Saved to ~/.ldfactory/.env with owner-only permissions and applied immediately — no daemon restart, and nothing lands in the repo. A variable already exported in the daemon's environment always wins over what is stored here."
      >
        <div className="space-y-3">
          {credentials.map((credential) => {
            const field = CREDENTIAL_FIELDS[credential.key] ?? { placeholder: "", secret: true };
            return (
              <Field
                key={credential.key}
                label={
                  <span className="flex flex-wrap items-center gap-2">
                    {/* Required-but-empty is the starting state of this form, not a fault. */}
                    <Dot tone={credential.present ? "success" : "muted"} />
                    {credential.label}
                    <code className="rounded bg-raised px-1 py-0.5 font-mono text-[11px] text-fg-muted">
                      {credential.key}
                    </code>
                    {credential.required ? null : <Badge tone="neutral">optional</Badge>}
                  </span>
                }
                hint={credential.description}
              >
                <input
                  type={field.secret ? "password" : "text"}
                  value={draft[credential.key] ?? ""}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={credential.present ? "•••••••• set — type to replace" : field.placeholder}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, [credential.key]: event.target.value }))
                  }
                  className={inputClass}
                />
              </Field>
            );
          })}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button variant="primary" onClick={save} disabled={saving || Object.keys(draft).length === 0}>
              {saving ? <Spinner /> : null}
              Save credentials
            </Button>
            <a
              href="https://app.launchdarkly.com/settings/authorization"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-fg-muted hover:text-fg"
            >
              Create an API token <ExternalLink className="size-3" />
            </a>
          </div>
        </div>
      </Step>

      <Step
        index={3}
        title="Provision the factory project"
        state={graphState}
        description="Runs AutoFactory's own bootstrap script, which creates the AI configs, the tools library, the six-node agent graph, and the operational flags. Safe to re-run — it reconciles rather than duplicates."
      >
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="primary"
            onClick={provision}
            disabled={provisioning || missingRequired.length > 0}
          >
            {provisioning ? <Spinner /> : <ArrowRight className="size-4" />}
            {provisioning ? "Provisioning…" : graphFound ? "Re-run provisioning" : "Provision"}
          </Button>
          {setup?.graph ? (
            <span className="text-xs text-fg-muted">
              Graph <code className="font-mono text-fg">{setup.graph.key}</code>
              {setup.graph.found ? ` — ${setup.graph.nodeCount} nodes` : " — not found"}
            </span>
          ) : null}
          {missingRequired.length > 0 ? (
            <span className="text-xs text-fg-muted">Save the required credentials first.</span>
          ) : null}
        </div>

        {logLines.length > 0 ? (
          <div
            ref={logRef}
            className="mt-3 max-h-64 overflow-y-auto rounded-md border border-line bg-canvas p-3 font-mono text-[11px] leading-relaxed"
          >
            {logLines.map((line, index) => (
              <div key={index} className={line.level === "error" ? "text-danger-text" : "text-fg-muted"}>
                {line.message}
              </div>
            ))}
          </div>
        ) : null}
      </Step>

      <ControlPlaneCard />

      {setup?.configDrift ? (
        <Card className="mt-6 border-warning-border bg-warning-bg p-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-text" />
            <div className="text-sm">
              <p className="font-medium">Config drift</p>
              <p className="mt-1 font-mono text-xs text-fg-muted">{setup.configDrift}</p>
              <p className="mt-2 text-fg-muted">
                The graph in LaunchDarkly was provisioned from a different version of the AutoFactory config
                than this checkout carries. Runs still work, but they will not reflect the prompts and tools
                you are reading locally. Re-run provisioning to reconcile.
              </p>
            </div>
          </div>
        </Card>
      ) : null}

      {setup && setup.problems.length > 0 ? (
        <Card className="mt-6 p-4">
          <Eyebrow>Blocking issues</Eyebrow>
          <ul className="mt-2 space-y-1.5 text-sm text-fg-muted">
            {setup.problems.map((problem) => (
              <li key={problem} className="flex gap-2">
                <span className="text-danger-text">•</span>
                <span>{problem}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

/**
 * The app's own control plane. Provisioning these flags is what makes the demo
 * true rather than rhetorical: after this, changing the factory's behavior is a
 * flag flip in LaunchDarkly, not a deploy.
 */
function ControlPlaneCard() {
  const { flags, source, status, refresh } = useFlags();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const provision = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api.provisionControlPlane();
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const missing = status ? Object.values(status.provisioned).filter((exists) => !exists).length : 3;
  const sourceLabel =
    source === "launchdarkly"
      ? "live from LaunchDarkly"
      : source === "daemon"
        ? "evaluated by the daemon"
        : "built-in defaults";

  return (
    <Card className="mt-6 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-[15px] font-semibold">Control plane</h2>
        <Badge tone={source === "launchdarkly" ? "success" : source === "daemon" ? "accent" : "neutral"}>
          {sourceLabel}
        </Badge>
        <Button className="ml-auto" disabled={busy} onClick={() => void provision()}>
          {busy ? <Spinner /> : null}
          {missing === 0 ? "Re-provision flags" : `Create ${missing} flag${missing === 1 ? "" : "s"}`}
        </Button>
      </div>

      <p className="mt-1 text-sm text-fg-muted">
        This app is governed by flags in the factory project, the same way it governs everything else. Change
        one in LaunchDarkly and this UI follows without a reload.
      </p>

      <dl className="mt-3 grid gap-2 sm:grid-cols-3">
        <FlagValue name="swf-harness-default" value={flags.harnessDefault} />
        <FlagValue
          name="swf-run-modes-enabled"
          value={
            (Object.keys(flags.runModesEnabled) as (keyof typeof flags.runModesEnabled)[])
              .filter((mode) => flags.runModesEnabled[mode])
              .join(", ") || "none"
          }
        />
        <FlagValue name="swf-command-center-max-cells" value={String(flags.commandCenterMaxCells)} />
      </dl>

      {status?.reason ? <p className="mt-2 text-xs text-fg-subtle">{status.reason}</p> : null}
      {error ? <p className="mt-2 text-xs text-danger-text">{error}</p> : null}
    </Card>
  );
}

function FlagValue({ name, value }: { name: string; value: string }) {
  return (
    <div className="rounded-md border border-line bg-canvas p-2.5">
      <dt className="truncate font-mono text-[11px] text-fg-subtle">{name}</dt>
      <dd className="mt-0.5 truncate text-[13px] text-fg">{value}</dd>
    </div>
  );
}

function Dot({ tone }: { tone: Tone }) {
  return (
    <span
      className={clsx(
        "size-2 shrink-0 rounded-full",
        tone === "success" ? "bg-success" : tone === "error" ? "bg-danger" : "bg-fg-subtle",
      )}
    />
  );
}

function Step({
  index,
  title,
  state,
  description,
  children,
}: {
  index: number;
  title: string;
  state: StepState;
  description: string;
  children: ReactNode;
}) {
  return (
    <Card className="mt-6 p-5">
      <div className="flex items-start gap-3">
        {/*
          A step you haven't done yet is not a failure. Marking all three red on
          a fresh install makes the page look broken when it is merely empty, so
          only completion gets a color.
        */}
        <span
          className={clsx(
            "tabular mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
            state === "done" ? "bg-success-bg text-success-text" : "bg-raised text-fg-muted",
          )}
        >
          {state === "done" ? <Check className="size-3.5" strokeWidth={2.5} /> : index}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-[15px] font-semibold">{title}</h2>
          <p className="mt-1 text-sm text-fg-muted">{description}</p>
          <div className="mt-4">{children}</div>
        </div>
      </div>
    </Card>
  );
}

function ProjectCard({
  label,
  role,
  project,
}: {
  label: string;
  role: string;
  project?: NonNullable<SetupStatus["factoryProject"]>;
}) {
  return (
    <div className="rounded-md border border-line bg-canvas p-3">
      <div className="flex items-center gap-2">
        {/* Red means configured but unreachable. Not configured yet is just quiet. */}
        <Dot tone={project?.reachable ? "success" : project ? "error" : "muted"} />
        <span className="eyebrow">{label}</span>
      </div>
      <p className="mt-2 truncate font-mono text-sm">{project?.key ?? "not configured"}</p>
      <p className="mt-1 text-xs text-fg-muted">
        {project?.reachable ? project.name : project ? "unreachable with this API token" : "no project key set"}
      </p>
      <p className="mt-1 text-xs text-fg-subtle">{role}</p>
    </div>
  );
}
