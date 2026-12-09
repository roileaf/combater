// What a step posted to chat while it ran, for the scripting API (API.md): the cards' ids, and the
// rolls on them as plain JSON so a script needn't know each system's message flags.

// Collects the ids of chat cards this user posts until stop() is called.
export function collectChatMessages() {
  const hooks = globalThis.Hooks;
  const ids = [];
  if (typeof hooks?.on !== "function" || typeof hooks?.off !== "function") return { ids, stop: () => ids };
  let hookId = hooks.on("createChatMessage", (message) => {
    // Another user's card posted meanwhile is not this step's.
    const authorId = message?.author?.id ?? null;
    const userId = globalThis.game?.user?.id ?? null;
    if (authorId && userId && authorId !== userId) return;
    const id = message?.id ?? message?._id;
    if (id && !ids.includes(id)) ids.push(id);
  });
  return {
    ids,
    stop() {
      if (hookId !== null) hooks.off("createChatMessage", hookId);
      hookId = null;
      return ids;
    },
  };
}

function finite(value) {
  const number = Number(value);
  return value !== null && value !== undefined && value !== "" && Number.isFinite(number) ? number : null;
}

// PF2e/SF2e: flags.<system>.context = { type: "attack-roll", outcome: "success", dc: { value } }.
// D&D 5e: flags.dnd5e.roll.type = "attack" | "damage" | "save"; it records no outcome.
function rollShape(message) {
  const rolls = Array.isArray(message?.rolls) ? message.rolls : [];
  if (!rolls.length) return null;
  const flags = message.flags ?? {};
  const context = flags.pf2e?.context ?? flags.sf2e?.context ?? null;
  const type = context?.type ?? flags.dnd5e?.roll?.type ?? "roll";
  const outcome = context?.outcome ?? null;
  return {
    messageId: String(message.id ?? message._id ?? ""),
    type: String(type),
    outcome: typeof outcome === "string" && outcome ? outcome : null,
    total: finite(rolls.reduce((sum, roll) => sum + (Number(roll?.total) || 0), 0)),
    dc: finite(context?.dc?.value),
  };
}

export function readRolls(messageIds, messages = globalThis.game?.messages) {
  const found = [];
  for (const id of Array.isArray(messageIds) ? messageIds : []) {
    const shape = rollShape(messages?.get?.(id));
    if (shape) found.push(shape);
  }
  return found;
}

// A Strike that hit: the outcome of the attack roll it posted, or null when it missed or had no DC.
export function hitOutcome(rolls) {
  const attack = (Array.isArray(rolls) ? rolls : []).find((roll) => roll.type === "attack-roll");
  return attack?.outcome === "success" || attack?.outcome === "criticalSuccess" ? attack.outcome : null;
}
