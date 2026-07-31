/**
 * The open-ended harness: the Claude Agent SDK, adapted to `FactoryEvent`.
 *
 * Three things make this LaunchDarkly-aware rather than a generic coding agent:
 * the LaunchDarkly MCP server is attached so the agent can read and write flags,
 * metrics, and observability data; `settingSources` is set explicitly so the
 * installed LaunchDarkly skills load; and every tool call that is not
 * auto-approved becomes a gate the UI can answer.
 */

import { query } from "@anthropic-ai/claude-agent-sdk";
import type { McpServerConfig, Options, PermissionResult, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { Harness, HarnessContext, HarnessResult } from "./types.js";

/** Tools that edit the tree. Their completion is what should refresh the diff. */
const EDIT_TOOLS = "Edit|Write|MultiEdit|NotebookEdit";

/**
 * Content-block shape shared by assistant and user messages. Declared locally
 * rather than imported so a change in the SDK's beta types cannot break the
 * build over fields we only read defensively.
 */
interface ContentBlock {
  type: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  is_error?: boolean;
  content?: unknown;
}

function blocksOf(value: unknown): ContentBlock[] {
  const content = (value as { message?: { content?: unknown } } | undefined)?.message?.content;
  return Array.isArray(content) ? (content as ContentBlock[]) : [];
}

/**
 * The LaunchDarkly MCP server, when an API token is available. Without it the
 * agent still runs; it just cannot see flags or metrics, which is worth saying
 * out loud rather than failing mysteriously later.
 */
function launchDarklyMcp(): Record<string, McpServerConfig> {
  const apiKey = process.env.LD_API_KEY;
  if (!apiKey) return {};
  const args = ["-y", "--package", "@launchdarkly/mcp-server", "--", "mcp", "start", "--api-key", apiKey];
  if (process.env.LD_BASE_URL) args.push("--server-url", process.env.LD_BASE_URL);
  return { launchdarkly: { type: "stdio", command: "npx", args } };
}

/**
 * State the workspace explicitly on a fresh run.
 *
 * Worktree tasks run in `~/.ldfactory/worktrees/…`, which is not where the model
 * would assume it is. Without this it invents plausible absolute paths, and the
 * write then lands outside the workspace — caught by a permission gate, but only
 * after wasting a turn and a human decision. Resumed runs already have it.
 */
function buildPrompt(context: HarnessContext): string {
  if (context.task.sessionId) return context.prompt;
  const branch = context.task.branch ? ` on branch \`${context.task.branch}\`` : "";
  return [
    `You are working in the git repository at \`${context.workspacePath}\`${branch}.`,
    "Every file you read or write must be inside that directory — use paths relative to it.",
    "Do not commit or push; your changes are reviewed as uncommitted edits.",
    "",
    context.prompt,
  ].join("\n");
}

/** First non-empty line of a turn, used to title the step in the timeline. */
function deriveStepTitle(text: string, fallback: string): string {
  const line = text.split("\n").find((candidate) => candidate.trim().length > 0);
  if (!line) return fallback;
  const trimmed = line.replace(/^#+\s*/, "").trim();
  return trimmed.length > 80 ? `${trimmed.slice(0, 77)}…` : trimmed;
}

function summarizeToolResult(block: ContentBlock): string | undefined {
  const raw = block.content;
  if (typeof raw === "string") return raw.slice(0, 400);
  if (Array.isArray(raw)) {
    const text = (raw as ContentBlock[])
      .map((entry) => entry.text ?? "")
      .join(" ")
      .trim();
    return text ? text.slice(0, 400) : undefined;
  }
  return undefined;
}

export const claudeHarness: Harness = {
  kind: "claude",

  async run(context: HarnessContext): Promise<HarnessResult> {
    const controller = new AbortController();
    if (context.signal.aborted) controller.abort();
    else context.signal.addEventListener("abort", () => controller.abort(), { once: true });

    const mcpServers = launchDarklyMcp();
    if (Object.keys(mcpServers).length === 0) {
      context.emit({
        type: "log",
        level: "warn",
        message: "LD_API_KEY is not set — the agent is running without LaunchDarkly tools.",
      });
    }

    const options: Options = {
      cwd: context.workspacePath,
      abortController: controller,
      // Edits are the point of a task, so they land without prompting and are
      // reviewed in the diff panel. Anything riskier falls through to canUseTool.
      permissionMode: "acceptEdits",
      // Explicit, because the SDK loads no settings by default: this is what
      // brings in the installed LaunchDarkly skills and the repo's CLAUDE.md.
      settingSources: ["user", "project", "local"],
      includePartialMessages: true,
      mcpServers,
      ...(context.task.sessionId ? { resume: context.task.sessionId } : {}),
      ...(process.env.SWF_CLAUDE_MODEL ? { model: process.env.SWF_CLAUDE_MODEL } : {}),

      canUseTool: async (toolName, input): Promise<PermissionResult> => {
        const approved = await context.requestGate({
          node: toolName,
          kind: "tool",
          detail: describeToolInput(input),
        });
        return approved
          ? { behavior: "allow", updatedInput: input }
          : { behavior: "deny", message: "Denied by the operator in LaunchDarkly Software Factory." };
      },

      hooks: {
        PostToolUse: [
          {
            matcher: EDIT_TOOLS,
            hooks: [
              async (hookInput) => {
                const path = (hookInput as { tool_input?: { file_path?: string } }).tool_input?.file_path;
                context.emit({ type: "diff.changed", files: path ? [path] : [] });
                return {};
              },
            ],
          },
        ],
      },
    };

    let sessionId = context.task.sessionId;
    let turn = 0;
    let openStep: { index: number; text: string } | undefined;
    let finalText = "";
    let outcome: HarnessResult["outcome"] = "completed";

    const closeStep = (): void => {
      if (!openStep) return;
      context.emit({
        type: "step.finished",
        key: `turn-${openStep.index}`,
        index: openStep.index,
        title: deriveStepTitle(openStep.text, `Turn ${openStep.index + 1}`),
        status: "completed",
      });
      openStep = undefined;
    };

    for await (const message of query({ prompt: buildPrompt(context), options }) as AsyncIterable<SDKMessage>) {
      if (controller.signal.aborted) break;

      switch (message.type) {
        case "system": {
          if (message.subtype !== "init") break;
          sessionId = message.session_id;
          const failed = message.mcp_servers.filter((server) => server.status !== "connected");
          for (const server of failed) {
            context.emit({
              type: "log",
              level: "warn",
              message: `MCP server '${server.name}' is ${server.status} — its tools are unavailable this run.`,
            });
          }
          if (message.skills.length > 0) {
            context.emit({
              type: "log",
              level: "info",
              message: `${message.skills.length} skill(s) loaded: ${message.skills.slice(0, 8).join(", ")}`,
            });
          }
          break;
        }

        case "stream_event": {
          const event = message.event as { type?: string; delta?: { type?: string; text?: string } };
          if (event.type === "content_block_delta" && event.delta?.type === "text_delta" && event.delta.text) {
            if (openStep) openStep.text += event.delta.text;
            context.emit({ type: "message.delta", text: event.delta.text });
          }
          break;
        }

        case "assistant": {
          if (!openStep) {
            openStep = { index: turn, text: "" };
            context.emit({
              type: "step.started",
              key: `turn-${turn}`,
              index: turn,
              title: `Turn ${turn + 1}`,
            });
            turn++;
          }
          for (const block of blocksOf(message)) {
            if (block.type === "text" && block.text) {
              finalText = block.text;
              if (!openStep.text) openStep.text = block.text;
              context.emit({ type: "message", role: "assistant", text: block.text });
            } else if (block.type === "thinking" && block.thinking) {
              context.emit({ type: "thinking", text: block.thinking });
            } else if (block.type === "tool_use") {
              context.emit({
                type: "tool.call",
                id: block.id ?? "unknown",
                name: block.name ?? "unknown",
                input: block.input,
              });
              maybeEmitLdResource(context, block);
            }
          }
          break;
        }

        case "user": {
          for (const block of blocksOf(message)) {
            if (block.type !== "tool_result") continue;
            context.emit({
              type: "tool.result",
              id: block.tool_use_id ?? "unknown",
              name: "",
              ok: block.is_error !== true,
              summary: summarizeToolResult(block),
            });
          }
          closeStep();
          break;
        }

        case "result": {
          closeStep();
          if (message.subtype === "success") {
            finalText = message.result || finalText;
            outcome = message.is_error ? "error" : "completed";
          } else {
            outcome = "error";
            context.emit({
              type: "error",
              message: `Agent run ended: ${message.subtype}`,
              fatal: false,
            });
          }
          break;
        }

        default:
          break;
      }
    }

    closeStep();
    if (controller.signal.aborted) outcome = "stopped";

    // The tree almost always changed by the end of a run; one final nudge means
    // the diff panel is never stale even if a hook was missed.
    context.emit({ type: "diff.changed", files: [] });

    return { outcome, summary: finalText.slice(0, 2000), sessionId };
  },
};

/** A short, human-readable rendering of a tool's arguments for the gate card. */
function describeToolInput(input: Record<string, unknown>): string {
  const command = input.command ?? input.file_path ?? input.path ?? input.pattern;
  if (typeof command === "string") return command.slice(0, 300);
  const json = JSON.stringify(input);
  return json.length > 300 ? `${json.slice(0, 297)}…` : json;
}

/**
 * Surface LaunchDarkly writes made through MCP as first-class resource events,
 * so a flag the agent created shows up as a card rather than being buried in a
 * tool-call payload.
 */
function maybeEmitLdResource(context: HarnessContext, block: ContentBlock): void {
  const name = block.name ?? "";
  if (!name.includes("launchdarkly")) return;
  const input = (block.input ?? {}) as Record<string, unknown>;
  const key = typeof input.key === "string" ? input.key : undefined;
  if (!key) return;
  if (name.includes("create-flag")) {
    context.emit({ type: "ld.resource", kind: "flag", key, url: flagUrl(key) });
  } else if (name.includes("create-metric")) {
    context.emit({ type: "ld.resource", kind: "metric", key, url: metricUrl(key) });
  }
}

function ldBaseUrl(): string {
  return (process.env.LD_BASE_URL || "https://app.launchdarkly.com").replace(/\/+$/, "");
}

export function flagUrl(key: string, project = process.env.LD_APP_PROJECT_KEY ?? "default"): string {
  return `${ldBaseUrl()}/${project}/~/features/${encodeURIComponent(key)}`;
}

export function metricUrl(key: string, project = process.env.LD_APP_PROJECT_KEY ?? "default"): string {
  return `${ldBaseUrl()}/${project}/metrics/${encodeURIComponent(key)}/details`;
}
