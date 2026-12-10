// Plain-JSON shapes of the public scripting API (game.modules.get("pf2e-combater").api).
// Everything here is ids, numbers and strings only, so a value can cross a socket or an MCP bridge.
// These shapes are the API's contract: change them only with an apiVersion bump.

export const API_VERSION = "1.3.0";
export const STEP_EXECUTED_HOOK = "pf2e-combater.stepExecuted";

function point(value) {
  const x = Number(value?.x);
  const y = Number(value?.y);
  return value && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function strings(values) {
  const seen = [];
  for (const value of Array.isArray(values) ? values : []) {
    const text = typeof value === "string" ? value.trim() : "";
    if (text && !seen.includes(text)) seen.push(text);
  }
  return seen;
}

function tokenIdOf(target) {
  return target?.token?.id ?? target?.id ?? null;
}

// Auto-fill stores a target under several aliases (token id, token uuid, actor uuid). The API speaks
// token ids only, so the uuid aliases are dropped when a plain id names the same choice.
function plainIds(values) {
  const ids = strings(values.map(String));
  const plain = ids.filter((id) => !id.includes("."));
  return plain.length ? plain : ids;
}

// The token ids a step is aimed at: the ones stored on a draft step, else the planner's suggestion.
function targetTokenIds(step) {
  if (Array.isArray(step?.targetTokenIds) && step.targetTokenIds.length) return plainIds(step.targetTokenIds);
  const action = step?.action ?? null;
  const target = step?.suggestedTarget ?? step?.preferredTarget ?? step?.target
    ?? action?.suggestedTarget ?? action?.preferredTarget ?? action?.target ?? null;
  if (!target) return [];
  const extras = [step?.extraTargets, action?.extraTargets].find(Array.isArray) ?? [];
  return strings([target, ...extras].map(tokenIdOf).filter(Boolean).map(String));
}

export function serializeStep(step) {
  const action = step?.action ?? step ?? {};
  const cost = Number(step?.actionCost ?? step?.cost ?? action?.actionCost ?? action?.cost);
  const execution = step?.execution ?? null;
  return {
    instanceId: step?.instanceId ?? null,
    slug: String(action?.slug ?? step?.slug ?? action?.id ?? step?.id ?? step?.actionKey ?? ""),
    label: String(step?.name ?? action?.name ?? ""),
    cost: Number.isFinite(cost) ? cost : 0,
    targetTokenIds: targetTokenIds(step),
    destination: point(step?.destination),
    status: execution?.status ?? "pending",
    ...(execution?.result ? { result: String(execution.result) } : {}),
    ...(execution?.error ? { error: String(execution.error) } : {}),
    reasons: strings([
      ...(Array.isArray(step?.autoFillReasons) ? step.autoFillReasons : []),
      step?.autoFillReason,
      ...(Array.isArray(step?.reasons) ? step.reasons : []),
      step?.reason,
    ]),
  };
}

export function serializePlan(plan) {
  const score = Number(plan?.score);
  return {
    planId: String(plan?.id ?? ""),
    score: Number.isFinite(score) ? score : 0,
    summary: String(plan?.summary ?? ""),
    reasons: strings([plan?.reason, ...(Array.isArray(plan?.reasons) ? plan.reasons : [])]),
    steps: (Array.isArray(plan?.steps) ? plan.steps : []).map((step) => {
      const { instanceId: _instanceId, status: _status, ...shape } = serializeStep(step);
      return shape;
    }),
  };
}

export function serializeDraft(combatantId, draft, remainingActions = null) {
  return {
    combatantId: combatantId ?? null,
    planId: draft?.autoFillPlanId ?? null,
    steps: (Array.isArray(draft?.steps) ? draft.steps : []).map(serializeStep),
    remainingActions,
  };
}

// Copied field by field: a result may be handed back to a caller, never the engine's own objects.
function rollShapes(rolls) {
  return (Array.isArray(rolls) ? rolls : []).map((roll) => ({
    messageId: String(roll?.messageId ?? ""),
    type: String(roll?.type ?? "roll"),
    outcome: roll?.outcome ?? null,
    total: Number.isFinite(roll?.total) ? roll.total : null,
    dc: Number.isFinite(roll?.dc) ? roll.dc : null,
  }));
}

export function serializeExecution(step, result, extra = {}) {
  const error = result?.error ?? result?.patch?.execution?.error ?? null;
  const reason = result?.reason ?? error;
  return {
    status: result?.status ?? "failed",
    instanceId: step?.instanceId ?? null,
    ...(Array.isArray(result?.choices) && result.status === "needs-choice" ? { choices: strings(result.choices) } : {}),
    ...(reason ? { reason: String(reason) } : {}),
    chatMessageIds: strings(result?.chatMessageIds),
    rolls: rollShapes(result?.rolls),
    ...extra,
  };
}
