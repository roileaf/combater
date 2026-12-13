import { t } from "../../i18n.js";
import { revertEnvelope } from "./results.js";

// The chat card an action posted: PF2e returns it bare (an NPC action's use message), as
// `{ message }` (a cast), or in an array.
export function chatMessageFromResult(nativeResult) {
  if (!nativeResult || typeof nativeResult !== "object") return null;
  const candidates = [
    nativeResult,
    nativeResult.message,
    Array.isArray(nativeResult) ? nativeResult[0] : null,
    Array.isArray(nativeResult.messages) ? nativeResult.messages[0] : null,
  ];
  return candidates.find((candidate) => candidate && typeof candidate === "object"
    && (candidate.documentName === "ChatMessage" || candidate.constructor?.name === "ChatMessage"
      || candidate === nativeResult.message)
    && (candidate.id ?? candidate._id)) ?? null;
}

export function chatMessageIdFromResult(nativeResult) {
  if (!nativeResult || typeof nativeResult !== "object") return null;
  const candidates = [
    nativeResult,
    nativeResult.message,
    Array.isArray(nativeResult) ? nativeResult[0] : null,
    Array.isArray(nativeResult.messages) ? nativeResult.messages[0] : null,
  ];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "object") continue;
    const isMessage = candidate.documentName === "ChatMessage"
      || candidate.constructor?.name === "ChatMessage"
      || candidate === nativeResult.message;
    const id = candidate.id ?? candidate._id;
    if (isMessage && id) return id;
  }
  return null;
}

// Best-effort revert for chat-producing actions: delete traceable chat, restore tracked resources,
// and warn for target-side effects that cannot be reliably undone.
export function chatActionRevert(nativeResult, action, { target = null, slotOp = null } = {}) {
  const ops = [];
  const manualWarnings = [];
  const messageId = chatMessageIdFromResult(nativeResult);
  if (messageId) ops.push({ kind: "chat", messageId });
  if (nativeResult?.consumableRevertOp) ops.push(nativeResult.consumableRevertOp);
  if (nativeResult?.frequencyRevertOp) ops.push(nativeResult.frequencyRevertOp);

  if (slotOp) {
    ops.push(slotOp);
  } else if (action?.item && (action?.slotId ?? action?.location) != null) {
    ops.push({
      kind: "slot",
      entryId: action.spellcastingEntryId ?? null,
      entryUuid: action.spellcastingEntryUuid ?? null,
      rank: action.castRank ?? action.rank ?? null,
      slotId: action.slotId ?? action.location ?? null,
      slotIdExplicit: action.slotId !== undefined && action.slotId !== null,
    });
  }

  const targetName = String(target?.label ?? "").replace(/^Target:\s*/i, "").trim();
  const effectsWarning = targetName
    ? t("Exec.ManualEffects", "{action} may have applied effects to {target} - undo them manually.", { action: action?.name ?? t("Exec.ThisActionCap", "This action"), target: targetName })
    : null;
  const untrackedWarning = messageId
    ? null
    : t("Exec.ManualUndo", "Undo {action} manually; its chat output could not be tracked.", { action: action?.name ?? t("Exec.ThisAction", "this action") });
  const envelope = revertEnvelope(ops, [effectsWarning, untrackedWarning].filter(Boolean));
  // Which warnings the executor may settle once it knows what the step posted (adoptStepChat).
  if (envelope && untrackedWarning) envelope.untrackedChatWarning = untrackedWarning;
  if (envelope && effectsWarning) envelope.targetEffectsWarning = effectsWarning;
  return envelope;
}

// The step's native result named no chat card (PF2e's Strike roll returns none), but the executor
// saw the cards this user posted while the step ran. Undo deletes those, and a Strike whose attack
// missed has applied nothing to its target. Drops the markers so the stored revert stays minimal.
export function adoptStepChat(result, messageIds = [], rolls = []) {
  const revert = result?.patch?.execution?.revert;
  if (result?.status !== "done" || !revert || (!revert.untrackedChatWarning && !revert.targetEffectsWarning)) return result;
  const { untrackedChatWarning, targetEffectsWarning, ...rest } = revert;
  const ops = [...(rest.ops ?? [])];
  let warnings = [...(rest.manualWarnings ?? [])];
  const ids = (Array.isArray(messageIds) ? messageIds : []).filter(Boolean);
  if (untrackedChatWarning && ids.length) {
    const tracked = new Set(ops.filter((op) => op?.kind === "chat").map((op) => op.messageId));
    for (const messageId of ids) if (!tracked.has(messageId)) ops.push({ kind: "chat", messageId });
    warnings = warnings.filter((warning) => warning !== untrackedChatWarning);
  }
  const attacks = (Array.isArray(rolls) ? rolls : []).filter((roll) => roll?.type === "attack-roll");
  if (targetEffectsWarning && attacks.length && attacks.every((roll) => roll.outcome === "failure" || roll.outcome === "criticalFailure")) {
    warnings = warnings.filter((warning) => warning !== targetEffectsWarning);
  }
  return { ...result, patch: { ...result.patch, execution: { ...result.patch.execution, revert: { ...rest, ops, manualWarnings: warnings } } } };
}
