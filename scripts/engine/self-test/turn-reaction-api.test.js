import assert from "node:assert/strict";

// api.turn.setReaction: a guardian's reactions are PF2e Guarder's to count, everyone else's Combater's.
const globals = ["game", "foundry"];
const previous = Object.fromEntries(globals.map((name) => [name, globalThis[name]]));
// Combater's windows extend ApplicationV2 at import time.
globalThis.foundry = { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (Base) => class extends Base {} } } };
const { createTurnApi } = await import("../../api/turn.js");
const { reactionUsed } = await import("../../state/turn-controls.js");

try {
  const updates = [];
  const combatant = (id, slugs) => ({
    id, flags: {}, actor: { id, items: slugs.map((slug) => ({ slug })), testUserPermission: () => false },
    update: async (changes) => { updates.push([id, changes]); },
  });
  const guardian = combatant("guardian", ["intercept-attack"]);
  const fighter = combatant("fighter", []);
  const combatants = new Map([["guardian", guardian], ["fighter", fighter]]);
  let pool = { general: 1, guardian: 1 };
  const guarder = {
    active: true,
    api: {
      reactions: () => pool,
      spendReaction: async () => {
        if (pool.guardian) pool = { ...pool, guardian: 0 };
        else if (pool.general) pool = { ...pool, general: 0 };
        else return false;
        return true;
      },
      restoreReaction: async () => { pool = { ...pool, general: 1 }; return true; },
    },
  };
  const user = { id: "gm", isGM: true, active: true };
  globalThis.game = {
    user, users: { activeGM: user, get: () => user }, system: { id: "pf2e" },
    modules: { get: (id) => (id === "pf2e-guarder" ? guarder : null) },
    i18n: { localize: (key) => key }, settings: { get: () => undefined },
    combat: { id: "k", started: true, round: 1, turn: 0, turns: [...combatants.values()], combatants, combatant: guardian, flags: {} },
  };
  globalThis.game.combats = new Map([["k", globalThis.game.combat]]);
  const api = createTurnApi();

  assert.equal(await api.setReaction("guardian", true), true);
  assert.deepEqual(pool, { general: 1, guardian: 0 }, "one reaction, as Guarder spends it");
  assert.equal(await api.setReaction("guardian", true), true);
  assert.equal(reactionUsed(guardian), true, "none left");
  assert.equal(await api.setReaction("guardian", true), false, "nothing to spend");
  assert.equal(await api.setReaction("guardian", false), true);
  assert.equal(reactionUsed(guardian), false, "given back");
  assert.deepEqual(updates, [], "Combater's own marker stays out of it");

  assert.equal(await api.setReaction("fighter", true), true);
  assert.deepEqual(updates.map(([id]) => id), ["fighter"], "anyone else keeps Combater's marker");

  // api.turn.tactic: the creature's role, for whoever may use Auto-fill on it.
  const npc = { id: "guardian", type: "npc", items: [], system: {}, getFlag: () => ({ role: "boss", temperament: "auto" }), flags: { "pf2e-combater": { tacticPersonality: { role: "boss", temperament: "auto" } } } };
  const open = { _context: { combatant: guardian, isGM: true, actor: { document: npc, type: "npc", flags: npc.flags } } };
  const planning = createTurnApi({ currentPanel: () => open });
  assert.equal(planning.tactic("guardian")?.label, "Boss");
  assert.match(planning.tactic("guardian").tooltip, /Boss/);
  // Ahead of its turn too, for planning before it comes.
  const ahead = createTurnApi({ currentPanel: () => ({ _context: { combatant: fighter, isGM: true, actor: { document: { ...npc, id: "fighter" }, type: "npc", flags: npc.flags } } }) });
  assert.equal(ahead.tactic("fighter")?.label, "Boss", "planned ahead of its turn as well");
  open._context.isGM = false;
  assert.equal(planning.tactic("guardian"), null, "a player doesn't learn an NPC's");

  // api.turn.readied and its friends: what a creature still holds, for another HUD's card.
  const apply = (holder) => async (changes) => {
    for (const [key, value] of Object.entries(changes)) {
      const path = key.split(".");
      let at = holder;
      for (const part of path.slice(0, -1)) at = at[part] ??= {};
      if (path.at(-1).startsWith("-=")) delete at[path.at(-1).slice(2)];
      else at[path.at(-1)] = value;
    }
  };
  fighter.update = apply(fighter);
  const held = createTurnApi({ createPanel: () => ({ refresh: async () => {} }) });
  assert.equal(held.readied("fighter"), null, "holds nothing yet");
  assert.equal(await held.clearReadied("fighter"), false);
  assert.equal(await held.prepareAid("fighter", { allyUuid: "Actor.guardian", allyName: "Guardian" }), true);
  assert.deepEqual(held.readied("fighter").aid, { allyUuid: "Actor.guardian", allyName: "Guardian" });
  assert.equal(held.readied("fighter").strike, null);
  assert.equal(held.readied("fighter").round, 1);
  delete fighter.flags["pf2e-combater"].reactionUsed;
  assert.equal(await held.clearReadied("fighter"), true);
  assert.equal(held.readied("fighter"), null, "let go");
  assert.equal(reactionUsed(fighter), false, "which spends no reaction");

  globalThis.game.user = { id: "player", isGM: false };
  pool = { general: 1, guardian: 1 };
  assert.equal(await api.setReaction("guardian", true), false, "someone else's guardian");
  fighter.flags["pf2e-combater"].readiedAction = { label: "Trip", strike: null, mapIndex: 0, round: 1 };
  assert.equal(held.readied("fighter"), null, "someone else's readied action stays theirs");
  assert.equal(await held.prepareAid("fighter", { allyUuid: "Actor.guardian" }), false);
  assert.deepEqual(pool, { general: 1, guardian: 1 });
} finally {
  for (const name of globals) globalThis[name] = previous[name];
}

console.log("Turn reaction API tests passed.");
