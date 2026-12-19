import { rollRecallKnowledge } from "../engine/execution/recall-knowledge.js";
import { recallKnowledgeAttemptState } from "../rules/recall-knowledge.js";
import { requestRecallKnowledgeResolution } from "../socket.js";
import { t } from "../i18n.js";
import { promptRecallKnowledgeQuestion, resolveRecallKnowledgeRequest } from "./recall-knowledge.js";

// Recall Knowledge from the roller's side, shared by the panel's step and api.turn.recall: the
// question and the secret roll first, the GM's ruling apart, so a caller may go on before it comes.

function notify(level, text) {
  globalThis.ui?.notifications?.[level]?.(text);
}

export function recallKnowledgeBlockedText() {
  return t(
    "RecallKnowledge.Blocked",
    "A failed Recall Knowledge check prevents further attempts against this creature.",
  );
}

function gmUnavailableText() {
  return t("RecallKnowledge.GMUnavailable", "Recall Knowledge requires an active GM and socketlib.");
}

// Asks and rolls. Returns the roll's result (which may have failed) with the payload the GM rules on,
// or null when nothing was rolled: blocked, no GM, or the question was closed.
// `monsterHunter`: the check is Monster Hunter's, made as part of Hunt Prey on this prey.
export async function startRecallKnowledge({ actor, token, targetName = "", beforeRoll = null, monsterHunter = false } = {}) {
  const targetActor = token?.actor ?? token?.document?.actor ?? null;
  const attemptState = recallKnowledgeAttemptState(actor, targetActor);
  if (attemptState.blocked) {
    notify("warn", recallKnowledgeBlockedText());
    return null;
  }
  if (globalThis.game?.user?.isGM !== true && !globalThis.game?.users?.activeGM) {
    notify("warn", gmUnavailableText());
    return null;
  }
  const question = await promptRecallKnowledgeQuestion({
    targetName,
    targetActor,
    rollerActor: actor,
    attempt: (Number(attemptState.attempts) || 0) + 1,
  });
  if (!question) return null;
  beforeRoll?.();
  const rollResult = await rollRecallKnowledge({ actor, target: token, question: question.id });
  return {
    rollResult,
    payload: {
      actorUuid: actor?.uuid ?? null,
      actorName: actor?.name ?? "",
      targetActorUuid: targetActor?.uuid ?? null,
      targetTokenUuid: token?.document?.uuid ?? token?.uuid ?? null,
      targetName: targetActor?.name ?? targetName,
      ...(monsterHunter ? { monsterHunter: true } : {}),
      question: question.id ?? "",
      ...(question.bonus ? { bonusQuestion: question.bonus } : {}),
      messageId: rollResult.messageId,
    },
  };
}

// The GM's ruling on a posted roll, with its notices. `onWaiting(on)` brackets a player's wait for it.
// True once the GM has ruled.
export async function awaitRecallKnowledgeRuling(payload, { onWaiting = async () => {} } = {}) {
  if (!payload.actorUuid || !payload.targetActorUuid) {
    notify("warn", t("RecallKnowledge.DocumentsUnavailable", "Recall Knowledge actor or target is unavailable."));
    return false;
  }
  let result;
  if (globalThis.game?.user?.isGM === true) {
    result = await resolveRecallKnowledgeRequest(payload);
  } else {
    notify("info", t("RecallKnowledge.WaitingGM", "Roll sent. Waiting for the GM to adjudicate Recall Knowledge."));
    await onWaiting(true);
    try {
      result = await requestRecallKnowledgeResolution(payload);
    } finally {
      await onWaiting(false);
    }
  }
  if (!result?.completed) {
    notify("warn", result?.reason ?? gmUnavailableText());
    return false;
  }
  if (result.revealed > 0) {
    notify("info", t(
      "RecallKnowledge.IntelRevealed",
      "GM added {count} Recall Knowledge fact(s) to Intel.",
      { count: result.revealed },
    ));
  }
  return true;
}
