/**
 * The governed harness: LaunchDarkly's AutoFactory chain.
 *
 * A port of `vendor/autofactory/packages/phase1-cli/src/run.ts` with two
 * substitutions and nothing else changed:
 *
 *  - the CLI's `console.log` reporter becomes the `FactoryEvent` bus, using the
 *    `WalkEvent` stream the upstream walker already emits "for live UIs";
 *  - the CLI's exit-code-3-then-re-run approval becomes a promise the browser
 *    settles, which `GateController.resolve` explicitly supports.
 *
 * Everything else — provider resolution, the knowledge graph, cross-repo
 * research, judges with verified working-tree evidence, and the deterministic
 * handoff verifier — is the upstream assembly, deliberately unmodified.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AgentRunner,
  AnthropicAgentRunner,
  type AssembledGraph,
  type JudgeHook,
  KNOWLEDGE_GRAPH_FLAG_KEY,
  LdClient,
  LdResourceWriter,
  type StallInfo,
  type WalkEvent,
  appConnection,
  assembleKnowledgeGraph,
  buildHandoffVerifier,
  buildWorkingTreeContext,
  buildWorkingTreeVariables,
  createAnthropicJudgeCompletion,
  createJudgeHook,
  createPolicyGate,
  createWorkingTreeEvidence,
  decideApproval,
  getLdSdk,
  hasChangeToProcess,
  interpretWalk,
  loadRelatedRepos,
  normalizeReleaseIntent,
  pipelineContext,
  readRepoState,
  resolveAiProvider,
  resolveApprovalPolicy,
  walkGraph,
  withProvider,
} from "@auto-factory/shared";
import { nodeTitle } from "@swf/contracts";
import type { Emitter } from "../bus.js";
import { DEFAULT_GRAPH_KEY } from "../setup.js";
import { flagUrl, metricUrl } from "./claude.js";
import type { Harness, HarnessContext, HarnessResult } from "./types.js";

class ChainSetupError extends Error {}

/**
 * The `WalkEvent` → `FactoryEvent` adapter.
 *
 * Isolated from the run so the mapping can be tested without LaunchDarkly
 * credentials or a live graph — this translation is the whole reason the UI can
 * treat a governed six-agent chain and an open-ended agent identically.
 *
 * `onTags` accumulates routing tags as they are produced, because the approval
 * gate needs the research planner's risk score and only learns the node key.
 */
export function createWalkReporter(options: {
  emit: Emitter;
  appProjectKey: string;
  onTags: (tags: Record<string, string>) => void;
}): (event: WalkEvent) => void {
  const { emit, appProjectKey, onTags } = options;

  return (event) => {
    switch (event.type) {
      case "node-start":
        emit({
          type: "step.started",
          key: event.configKey,
          index: event.index,
          title: nodeTitle(event.configKey),
        });
        return;

      case "node-complete":
        onTags(event.run.tags);
        emit({
          type: "step.finished",
          key: event.run.configKey,
          index: event.index,
          title: nodeTitle(event.run.configKey),
          status: event.run.status,
          tags: event.run.tags,
          output: event.run.output?.slice(0, 4000),
        });
        emitResources(emit, event.run.tags, appProjectKey);
        // Agents edit in place, so the tree may have moved on every node.
        emit({ type: "diff.changed", files: [] });
        return;

      case "node-verified": {
        const { verification } = event;
        emit({
          type: "log",
          level: verification.ok ? "info" : "error",
          message: verification.ok
            ? `Deterministic checks passed after ${verification.node}: ${verification.passed
                .map((check) => check.name)
                .join(", ")}.`
            : `Deterministic check failed after ${verification.node}: ${verification.failures
                .map((check) => `[${check.name}] ${check.detail}`)
                .join("; ")}`,
        });
        return;
      }

      case "stalled":
        emit({ type: "log", level: "warn", message: describeStall(event.stall) });
        return;

      case "awaiting-approval":
        emit({
          type: "log",
          level: "warn",
          message:
            `Halted before '${nodeTitle(event.node)}' awaiting approval. Nothing was created for this step ` +
            "or any step after it.",
        });
        return;
    }
  };
}

function describeStall(stall: StallInfo): string {
  const edges = stall.unmet
    .map(
      (unmet) =>
        `edge → ${unmet.target} requires ${Object.entries(unmet.requireMissing)
          .map(([key, value]) => `${key}=${value}`)
          .join(", ")} (never produced)`,
    )
    .join("; ");
  return `Chain stalled at '${stall.node}'; ${edges}. Downstream agents did not run.`;
}

/** Read-only mode. Nothing is created in LaunchDarkly and no files are edited. */
function isDryRun(): boolean {
  return process.env.SWF_DRY_RUN === "true";
}

export const autoFactoryHarness: Harness = {
  kind: "autofactory",

  async run(context: HarnessContext): Promise<HarnessResult> {
    const { emit, workspacePath: root } = context;

    if (!process.env.LD_SDK_KEY) {
      throw new ChainSetupError("LD_SDK_KEY is not set — the factory project's server SDK key.");
    }
    if (!process.env.LD_PROJECT_KEY) {
      throw new ChainSetupError("LD_PROJECT_KEY is not set — the factory project key.");
    }
    if (!process.env.ANTHROPIC_API_KEY) {
      throw new ChainSetupError("ANTHROPIC_API_KEY is not set — local runs always execute on the Anthropic runner.");
    }

    const state = await readRepoState(root, context.base);
    if (!hasChangeToProcess(state)) {
      throw new ChainSetupError(
        `Nothing to process: '${state.branch ?? "(detached)"}' has no commits ahead of ` +
          `${state.resolvedBase ?? context.base} and no working-tree changes. ` +
          "The chain reviews a change you have already written — make the edit first, then run it.",
      );
    }

    const { ldClient, aiClient } = await getLdSdk();
    let ldContext = pipelineContext();

    // Pinned to Anthropic regardless of what the provider flag serves: Vega runs
    // agents server-side and cannot touch this tree, and a Cursor local agent
    // carries native git that escapes the sandbox tools' working-tree contract.
    const served = await resolveAiProvider(ldClient, ldContext);
    if (served !== "anthropic") {
      emit({
        type: "log",
        level: "info",
        message:
          `The auto-factory-ai-provider flag serves '${served}', but local and worktree runs require the ` +
          "sandboxed Anthropic runner. Using Anthropic. Hand the task to the cloud to run on " +
          `${served}.`,
      });
    }
    ldContext = withProvider(ldContext, "anthropic");

    const changeContext = await buildWorkingTreeContext(root, state);
    const appProjectKey = process.env.LD_APP_PROJECT_KEY || process.env.LD_PROJECT_KEY;
    const variables = buildWorkingTreeVariables(changeContext, appProjectKey);

    const graphDefinition = await aiClient.agentGraph(DEFAULT_GRAPH_KEY, ldContext, variables);
    if (!graphDefinition.enabled) {
      throw new ChainSetupError(
        `Agent graph '${DEFAULT_GRAPH_KEY}' is disabled or unavailable. The usual cause is that LD_SDK_KEY ` +
          "belongs to the app project rather than the factory project that holds the AI configs and graph.",
      );
    }
    const graphTracker = graphDefinition.createTracker();

    emit({
      type: "log",
      level: "info",
      message:
        `Walking '${DEFAULT_GRAPH_KEY}' over ${changeContext.REPO ?? root} @ ${state.branch ?? "(detached)"} ` +
        `vs ${state.resolvedBase ?? context.base} — ${state.aheadOfBase} commit(s) ahead, ${state.dirtyFiles} dirty file(s).`,
    });

    const dryRun = isDryRun();
    const writer = dryRun ? undefined : buildWriter();
    emit({
      type: "log",
      level: dryRun ? "warn" : "info",
      message: dryRun
        ? "Dry run: no flags or metrics will be created and no files will be edited."
        : `Writes enabled — flags and metrics land in app project '${writer?.projectKey}'. Edits stay uncommitted.`,
    });

    const knowledgeGraph = await maybeAssembleKnowledgeGraph(context, ldClient, ldContext, state, changeContext);
    const relatedRepos = loadRelatedRepos(root);
    const reposToken = process.env.AUTOFACTORY_REPOS_TOKEN || process.env.GITHUB_TOKEN;
    if (relatedRepos.length > 0) {
      emit({
        type: "log",
        level: reposToken ? "info" : "warn",
        message: reposToken
          ? `Cross-repo research over ${relatedRepos.map((repo) => repo.repo).join(", ")}.`
          : `${relatedRepos.length} related repo(s) registered but no GitHub token — cross-repo research is disabled.`,
      });
    }

    const runner: AgentRunner = new AnthropicAgentRunner({
      sandboxRoot: root,
      codeChangesEnabled: !dryRun,
      gitMode: "workingTree",
      apiKey: process.env.ANTHROPIC_API_KEY,
      ...(writer ? { writer } : {}),
      ...(state.branch ? { prBranch: state.branch } : {}),
      ...(state.resolvedBase ? { prBaseRef: state.resolvedBase } : {}),
      ...(knowledgeGraph ? { knowledgeGraph: knowledgeGraph.graph, changedFiles: knowledgeGraph.changedFiles } : {}),
      ...(relatedRepos.length > 0 && reposToken ? { relatedRepos, githubToken: reposToken } : {}),
    });

    // Approval policy compiles into pre-execution gates. Unlike the CLI, the
    // answer is interactive: the walk parks on a promise the UI resolves.
    const policy = await resolveApprovalPolicy(ldClient, ldContext);
    let latestTags: Record<string, string> = {};
    const gate = createPolicyGate(policy, (nodeKey) =>
      context.requestGate({
        node: nodeKey,
        kind: "approval",
        risk: parseRisk(latestTags.risk_score),
        detail: `Approval policy is '${policy.mode}'. Nothing has been created for this step yet.`,
      }),
    );
    emit({
      type: "log",
      level: "info",
      message: gate
        ? `Approval mode '${policy.mode}' gates: ${gate.steps.join(", ")}.`
        : `Approval mode '${policy.mode}' — the chain runs unattended.`,
    });

    // Agents never commit in working-tree mode, so judge evidence is the
    // node-scoped working-tree diff rather than the commit-scoped one.
    const judgeCompletion = createAnthropicJudgeCompletion(process.env.ANTHROPIC_API_KEY);
    const baseJudgeHook = judgeCompletion
      ? createJudgeHook({
          aiClient,
          ldContext,
          variables,
          completion: judgeCompletion,
          provider: "anthropic",
          evidence: createWorkingTreeEvidence(root),
        })
      : undefined;
    const judgeHook: JudgeHook | undefined = baseJudgeHook
      ? async (args) => {
          const results = await baseJudgeHook(args);
          for (const result of results) {
            if (result.sampled && typeof result.score === "number") {
              emit({
                type: "judge.score",
                node: args.configKey,
                judge: result.judgeConfigKey ?? result.metricKey ?? "judge",
                score: result.score,
                reasoning: result.reasoning,
              });
            }
          }
          return results;
        }
      : undefined;

    const verifier = buildHandoffVerifier({ sandboxRoot: root, ...(writer ? { writer } : {}) });

    const walk = await walkGraph(
      graphDefinition,
      runner,
      changeContext,
      graphTracker,
      createWalkReporter({
        emit,
        appProjectKey,
        onTags: (tags) => {
          latestTags = { ...latestTags, ...tags };
        },
      }),
      gate,
      judgeHook,
      verifier,
    );

    // The gated step and everything downstream did not run, so nothing was
    // created for them. This is a pause, not a failure.
    if (walk.pendingApproval) {
      return {
        outcome: "gated",
        summary: `Halted before '${nodeTitle(walk.pendingApproval.node)}'. Nothing was created for this or later steps.`,
      };
    }

    const verdict = interpretWalk(walk.tags);
    const decision = decideApproval(verdict);

    const manifestRelative = changeContext.PR_NUMBER
      ? `.release-flags/pr-${changeContext.PR_NUMBER}.json`
      : undefined;
    if (manifestRelative) {
      reportManifest(context, root, manifestRelative);
    }

    if (walk.stalledAt) {
      emit({ type: "log", level: "warn", message: describeStall(walk.stalledAt) });
    }
    if (walk.verificationFailed) {
      emit({
        type: "error",
        fatal: false,
        message:
          `Deterministic check failed after '${walk.verificationFailed.node}': ` +
          walk.verificationFailed.failures.map((failure) => `[${failure.name}] ${failure.detail}`).join("; "),
      });
    }

    emit({ type: "diff.changed", files: [] });

    if (walk.verificationFailed) return { outcome: "rejected", summary: decision.reason };
    if (walk.stalledAt) return { outcome: "stalled", summary: describeStall(walk.stalledAt) };
    if (decision.apply || decision.noop) return { outcome: "approved", summary: decision.reason };
    return { outcome: "rejected", summary: decision.reason };
  },
};

function buildWriter(): LdResourceWriter {
  if (!process.env.LD_API_KEY) {
    throw new ChainSetupError("LD_API_KEY is not set — required to create flags and metrics.");
  }
  if (!process.env.LD_APP_PROJECT_KEY) {
    throw new ChainSetupError(
      "LD_APP_PROJECT_KEY is not set. Refusing to create flags in the factory project — agents must never " +
        "write to the project that defines them.",
    );
  }
  return new LdResourceWriter(new LdClient(appConnection()));
}

function parseRisk(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Turn the routing tags the flag and metric tools set into resource cards. The
 * tags are trustworthy for this because they are written by the tool that
 * performed the action, never asserted by the agent.
 */
function emitResources(emit: Emitter, tags: Record<string, string>, appProjectKey: string): void {
  if (tags.flag_key) {
    emit({
      type: "ld.resource",
      kind: "flag",
      key: tags.flag_key,
      url: flagUrl(tags.flag_key, appProjectKey),
      detail: tags.flag_variation ? `This change lives under variation ${tags.flag_variation}.` : undefined,
    });
  }
  for (const key of (tags.metric_keys ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)) {
    emit({ type: "ld.resource", kind: "metric", key, url: metricUrl(key, appProjectKey) });
  }
}

/**
 * Validate the manifest's human-authored release intent here, where someone can
 * still fix it, rather than at deploy time where Beacon fails closed to a hold.
 */
function reportManifest(context: HarnessContext, root: string, relativePath: string): void {
  const absolute = join(root, relativePath);
  if (!existsSync(absolute)) return;
  context.emit({ type: "ld.resource", kind: "manifest", key: relativePath });
  try {
    const manifest = JSON.parse(readFileSync(absolute, "utf8")) as Record<string, unknown>;
    const { issues } = normalizeReleaseIntent(manifest.releaseIntent);
    if (issues.length > 0) {
      context.emit({
        type: "log",
        level: "warn",
        message: `Release intent in ${relativePath} needs attention or Beacon will hold the release: ${issues.join("; ")}`,
      });
    }
  } catch (error) {
    context.emit({
      type: "log",
      level: "warn",
      message: `Could not validate ${relativePath}: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
}

/**
 * Knowledge-graph enrichment, behind the `auto-factory-knowledge-graph` flag.
 * Every source degrades to a warning, so a missing one never fails a run.
 */
async function maybeAssembleKnowledgeGraph(
  context: HarnessContext,
  ldClient: Awaited<ReturnType<typeof getLdSdk>>["ldClient"],
  ldContext: Parameters<typeof resolveAiProvider>[1],
  state: Awaited<ReturnType<typeof readRepoState>>,
  changeContext: Awaited<ReturnType<typeof buildWorkingTreeContext>>,
): Promise<AssembledGraph | undefined> {
  const enabled = (await ldClient.variation(KNOWLEDGE_GRAPH_FLAG_KEY, ldContext, false)) === true;
  if (!enabled) return undefined;

  const hasLdSources = Boolean(process.env.LD_API_KEY && process.env.LD_APP_PROJECT_KEY);
  const assembled = await assembleKnowledgeGraph({
    sandboxRoot: context.workspacePath,
    ...(state.resolvedBase ? { prBaseRef: state.resolvedBase } : {}),
    ...(state.head ? { sha: state.head } : {}),
    ...(hasLdSources
      ? {
          o11y: {
            apiKey: process.env.LD_API_KEY as string,
            projectKey: process.env.LD_APP_PROJECT_KEY as string,
          },
          codeRefs: {
            apiKey: process.env.LD_API_KEY as string,
            projectKey: process.env.LD_APP_PROJECT_KEY as string,
            ...(changeContext.REPO ? { repoName: changeContext.REPO.split("/").pop() as string } : {}),
          },
        }
      : {}),
  });

  const serviceEdges = assembled.graph.edges.filter((edge) => edge.kind === "service_calls").length;
  const wrapPoints = assembled.graph.edges.filter((edge) => edge.kind === "flag_wraps").length;
  context.emit({
    type: "log",
    level: "info",
    message:
      `Knowledge graph on: ${assembled.graph.services.length} services, ${serviceEdges} service edges from traces, ` +
      `${wrapPoints} flag wrap points from code references, ${assembled.graph.gaps.length} coverage gaps.`,
  });
  for (const warning of assembled.warnings) {
    context.emit({ type: "log", level: "warn", message: `Knowledge graph: ${warning}` });
  }
  return assembled;
}
