// The reaction prompts for other HUDs (API.md, "Turn state"): the cards the trigger engine posts in chat,
// as plain data, and their Use and Skip. The chat card stays the record; both go through the same code.

import { collectionValues } from "../foundry-data.js";
import { ROW_STATE, liveRowState, promptFlag } from "../reactions/card.js";
import { liveStamp } from "../reactions/events.js";
import { skipReactionFromCard, useReactionFromCard } from "../reactions/use.js";
import { actorStrikeOptions } from "../readers/action/reader.js";
import { isDnd5e } from "../system.js";
import { reactionPromptsShown } from "../settings.js";
import { canUseReaction, ownsTurn } from "../state/turn-controls.js";

// Prompts are live for one turn, so only the latest messages can hold one.
const LOOK_BACK = 60;

function attackBonus(strike) {
  const bonus = Number(strike?.strike?.totalModifier ?? strike?.strike?.item?.system?.bonus?.value);
  return Number.isFinite(bonus) ? bonus : null;
}

function strikesOf(option, actor) {
  if (!option.strikes?.length) return [];
  let known = [];
  try {
    known = isDnd5e() ? [] : actorStrikeOptions(actor);
  } catch (_error) {
    // The labels alone will do.
  }
  return option.strikes.map(({ id, label }) => ({ id, label, bonus: attackBonus(known.find((strike) => strike.id === id)) }));
}

function rowShape(message, flag, row, combat, user) {
  const combatant = combat?.combatants?.get?.(row.combatantId) ?? null;
  // A name the tracker hides from this reader stays hidden: "".
  const nameOf = (tokenId) => {
    const entry = tokenId ? collectionValues(combat?.combatants).find((candidate) => candidate.tokenId === tokenId) : null;
    const hidden = user?.isGM !== true && globalThis.game?.pf2e?.settings?.tokens?.nameVisibility && entry?.playersCanSeeName === false;
    return hidden ? "" : entry?.name ?? "";
  };
  return {
    messageId: message.id,
    combatantId: row.combatantId,
    tokenId: row.tokenId,
    name: row.name,
    img: row.img,
    sentence: flag.sentence,
    state: liveRowState(flag, row),
    usedName: row.usedName ?? "",
    // Asked of this user, rather than shown to the GM who posted it for a player.
    asked: (message.whisper ?? []).some((entry) => (entry?.id ?? entry) === user?.id),
    canUse: ownsTurn(combatant),
    options: (row.options ?? []).filter((option) => !combatant || canUseReaction(combatant, option, combat)).map((option) => ({
      reactionId: option.reactionId,
      slug: option.slug,
      name: option.name,
      certain: option.confidence === "certain",
      note: option.note ?? "",
      trigger: option.triggerText ?? "",
      target: nameOf(option.strikeTargetTokenId),
      targetTokenId: option.strikeTargetTokenId ?? null,
      strikes: strikesOf(option, combatant?.actor),
    })),
  };
}

/** The prompts of the turn under way that this user may see, oldest first. Empty while they are switched off. */
export function reactionPrompts() {
  const game = globalThis.game;
  if (!reactionPromptsShown()) return [];
  return collectionValues(game?.messages).slice(-LOOK_BACK).flatMap((message) => {
    const flag = promptFlag(message);
    if (!flag || flag.manual || flag.superseded || message.visible === false) return [];
    const combat = game.combats?.get?.(flag.combatId) ?? null;
    if (!combat || flag.stamp !== liveStamp(combat)) return [];
    return (flag.rows ?? []).map((row) => rowShape(message, flag, row, combat, game.user));
  });
}

const messageOf = (messageId) => {
  const message = globalThis.game?.messages?.get?.(messageId);
  return promptFlag(message) ? message : null;
};

async function settle(run) {
  try {
    return Boolean(await run());
  } catch (error) {
    globalThis.ui?.notifications?.warn?.(error?.message ?? String(error));
    return false;
  }
}

/** Uses a reaction as the card's Use does. False when nothing came of it (a closed roll window, a prompt that is over). */
export async function useReactionPrompt(messageId, combatantId, reactionId, { strikeId = null, event = null } = {}) {
  const message = messageOf(messageId);
  return message ? settle(() => useReactionFromCard({ message, combatantId, reactionId, strikeId, event })) : false;
}

/** Skips it as the card's Skip does. No reaction is spent. */
export async function skipReactionPrompt(messageId, combatantId) {
  const message = messageOf(messageId);
  const flag = promptFlag(message);
  const row = flag?.rows?.find((entry) => entry.combatantId === combatantId);
  if (!row || liveRowState(flag, row) !== ROW_STATE.PENDING) return false;
  return settle(() => skipReactionFromCard({ message, combatantId }));
}
