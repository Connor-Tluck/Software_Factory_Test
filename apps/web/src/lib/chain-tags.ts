/**
 * Human labels for routing tags AutoFactory agents emit on `step.finished`.
 *
 * The raw keys (`flag_key`, `metrics_created`, …) are for graph routing; in the
 * Chain tab they read better as short phrases.
 */

const TAG_LABELS: Record<string, string> = {
  flag_key: "Flag",
  flag_variation: "Variation",
  flag_action: "Action",
  flag_worthy: "Flag-worthy",
  flag_created: "Flag created",
  flag_ready: "Flag ready",
  risk_score: "Risk",
  risk_level: "Risk",
  review_approved: "Approved",
  tests_last_run: "Tests",
  needs_tests: "Needs tests",
  metrics_created: "Metrics created",
  metric_keys: "Metrics",
  metric_event_keys: "Events",
};

const TAG_TONE: Record<string, "success" | "warning" | "danger" | "accent" | "neutral"> = {
  flag_created: "success",
  flag_ready: "success",
  metrics_created: "success",
  review_approved: "success",
  tests_last_run: "success",
  needs_tests: "warning",
  risk_level: "warning",
  risk_score: "warning",
  flag_worthy: "accent",
};

function formatValue(key: string, value: string): string {
  if (key === "review_approved") return value === "true" ? "yes" : "no";
  if (key === "flag_worthy" || key === "flag_created" || key === "flag_ready" || key === "metrics_created") {
    return value === "true" ? "yes" : value === "false" ? "no" : value;
  }
  if (key === "needs_tests") return value === "true" ? "yes" : "no";
  if (key === "tests_last_run") return value;
  return value;
}

export interface ChainTag {
  key: string;
  label: string;
  value: string;
  tone: "success" | "warning" | "danger" | "accent" | "neutral";
}

/** Tags that duplicate information shown elsewhere in the row. */
const HIDDEN_TAGS = new Set(["risk_score"]);

export function formatChainTags(tags: Record<string, string>): ChainTag[] {
  return Object.entries(tags)
    .filter(([key]) => !HIDDEN_TAGS.has(key))
    .map(([key, raw]) => {
      const value = formatValue(key, raw);
      const prefix = TAG_LABELS[key];
      return {
        key,
        label: prefix ? `${prefix}: ${value}` : `${key}: ${value}`,
        value,
        tone: TAG_TONE[key] ?? "neutral",
      };
    });
}
