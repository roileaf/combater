import assert from "node:assert/strict";

// api.turn.reactionPrompts: the prompt cards of the turn under way as plain data, for other HUDs.
const names = ["game", "ui"];
const previous = Object.fromEntries(names.map((name) => [name, globalThis[name]]));
const { reactionPrompts, skipReactionPrompt, useReactionPrompt } = await import("../../api/reactions.js");

try {
  const gm = { id: "gm", isGM: true, active: true };
  const player = { id: "bob", isGM: false, active: true };
  const strike = { type: "strike", slug: "longsword", label: "Longsword", totalModifier: 15, ready: true, item: { isMelee: true, system: {} }, variants: [{}] };
  const actor = { id: "a", items: new Map(), system: { actions: [strike] }, testUserPermission: (user) => user === player };
  const fighter = { id: "fighter", tokenId: "tf", name: "Valeros", actor, flags: {} };
  const goblin = { id: "goblin", tokenId: "tg", name: "Goblin", actor: { id: "g", items: new Map(), testUserPermission: () => false }, flags: {} };
  const combatants = new Map([["fighter", fighter], ["goblin", goblin]]);
  const combat = { id: "k", started: true, round: 2, turn: 1, turns: [fighter, goblin], combatants, combatant: goblin, flags: {} };
  const shown = { reactionPromptsShown: true };
  const flag = (extra = {}) => ({
    eventId: "e", combatId: "k", stamp: "k:2:1", round: 2, sentence: "Goblin moves out of reach.",
    rows: [{ combatantId: "fighter", actorId: "a", tokenId: "tf", name: "Valeros", img: "v.webp", state: "pending",
      options: [{ reactionId: "rs", slug: "reactive-strike", name: "Reactive Strike", confidence: "certain", note: "", triggerText: "", strikes: [{ id: "strike-longsword", label: "Longsword" }], strikeTargetTokenId: "tg" }] }],
    ...extra,
  });
  const message = (id, prompt) => ({
    id, visible: true, whisper: ["bob"], flags: { "pf2e-combater": { reactionPrompt: prompt } },
    async update(changes) { this.flags["pf2e-combater"].reactionPrompt.rows = changes["flags.pf2e-combater.reactionPrompt.rows"]; },
  });
  const live = message("live", flag());
  const messages = [message("old", flag({ stamp: "k:2:0" })), message("list", flag({ manual: true })), message("rerolled", flag({ superseded: true })), { ...message("other", flag()), visible: false }, live];
  messages.get = (id) => messages.find((entry) => entry.id === id) ?? null;
  globalThis.ui = { notifications: { warn() {} } };
  globalThis.game = {
    user: gm, users: { activeGM: gm, get: (id) => (id === "bob" ? player : gm) }, system: { id: "pf2e" }, messages, combat,
    combats: new Map([["k", combat]]), modules: { get: () => null }, i18n: { localize: (key) => key }, settings: { get: (_module, key) => shown[key] },
  };

  const [prompt, ...others] = reactionPrompts();
  assert.equal(others.length, 0, "only the live prompts of this turn that this user can see");
  assert.equal(prompt.messageId, "live");
  assert.equal(prompt.state, "pending");
  assert.equal(prompt.asked, false, "the GM posted it, the player is asked");
  assert.equal(prompt.canUse, true);
  assert.equal(prompt.options[0].certain, true);
  assert.equal(prompt.options[0].target, "Goblin");
  assert.deepEqual(prompt.options[0].strikes, [{ id: "strike-longsword", label: "Longsword", bonus: 15 }]);
  assert.doesNotThrow(() => JSON.stringify(prompt), "plain data");

  globalThis.game.user = player;
  assert.equal(reactionPrompts()[0].asked, true);
  globalThis.game.pf2e = { settings: { tokens: { nameVisibility: true } } };
  goblin.playersCanSeeName = false;
  assert.equal(reactionPrompts()[0].options[0].target, "", "a hidden name stays hidden");
  shown.reactionPromptsShown = false;
  assert.deepEqual(reactionPrompts(), [], "a user who hid the cards gets none here either");
  shown.reactionPromptsShown = true;
  globalThis.game.user = gm;

  assert.equal(await useReactionPrompt("nothing", "fighter", "rs"), false);
  assert.equal(await skipReactionPrompt("live", "goblin"), false, "no such row");
  assert.equal(await skipReactionPrompt("live", "fighter"), true);
  assert.equal(reactionPrompts()[0].state, "skipped", "the chat card and the HUD agree");
  assert.equal(await skipReactionPrompt("live", "fighter"), false, "only once");
  assert.equal(await useReactionPrompt("live", "fighter", "rs"), false, "too late");
} finally {
  for (const name of names) globalThis[name] = previous[name];
}

console.log("Reaction prompt API tests passed.");
