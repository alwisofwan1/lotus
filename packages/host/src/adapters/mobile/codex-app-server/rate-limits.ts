import type { ProviderUsage } from "../../../types/provider-bridge.js";

type ObjectValue = Record<string, unknown>;

function object(value: unknown): ObjectValue | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as ObjectValue
    : undefined;
}

/** The primary Codex bucket applies across models. Extra buckets need model-level attribution. */
export function codexRateLimit(params: unknown): ProviderUsage | undefined {
  const limit = object(object(params)?.["rateLimits"]);
  if (limit === undefined) return undefined;
  const id = limit["limitId"];
  if (typeof id === "string" && id !== "codex") return undefined;
  const reason = limit["rateLimitReachedType"];
  if (limit["spendControlReached"] === true ||
      (typeof reason === "string" && reason !== "rate_limit_reached")) {
    return { status: "rejected", window: "usage" };
  }

  const credits = object(limit["credits"]);
  const covered = credits?.["hasCredits"] === true || credits?.["unlimited"] === true;
  const windows = [limit["primary"], limit["secondary"]]
    .map(object)
    .filter((window): window is ObjectValue => window !== undefined && typeof window["usedPercent"] === "number");
  const exhausted = covered ? [] : windows.filter((window) => Number(window["usedPercent"]) >= 100);
  // If any exhausted window has no reset, we cannot promise that the others' reset is enough.
  const latest = exhausted.find((window) => !epoch(window["resetsAt"])) ??
    exhausted.sort((a, b) => Number(b["resetsAt"]) - Number(a["resetsAt"]))[0];
  if (latest === undefined) {
    if (reason === "rate_limit_reached") return { status: "rejected", window: "usage" };
    return windows.length === 0 ? undefined : { status: "allowed", window: "usage" };
  }

  const minutes = latest["windowDurationMins"];
  const window = minutes === 300 ? "five_hour" : minutes === 10080 ? "weekly" : "usage";
  const resetsAt = latest["resetsAt"];
  return {
    status: "rejected", window,
    ...(typeof minutes === "number" && Number.isSafeInteger(minutes) && minutes > 0 ? { windowMinutes: minutes } : {}),
    ...(epoch(resetsAt) ? { resetsAt } : {}),
  };
}

function epoch(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
