import assert from "node:assert/strict";
import { createCombaterApi } from "../../api/index.js";
import { TACTIC_CHANGED_HOOK } from "../../api/plan-setup.js";
import { MODULE_ID } from "../../constants.js";
import { effectiveResourceHorizon } from "../../rules/resource-horizon.js";

// Issue #22: a script can read and set what the planner plans by -- the creature's tactic, its
// resource horizon and its turn intent -- with the tactic window's own rules, and plain JSON back.
function flagged(id, flags = {}) {
  const store = { ...flags };
  return {
    id,
    flags: { [MODULE_ID]: store },
    getFlag: (scope, key) => (scope === MODULE_ID ? store[key] : undefined),
    async setFlag(scope, key, value) { if (scope === MODULE_ID) store[key] = structuredClone(value); },
    async unsetFlag(scope, key) { if (scope === MODULE_ID) delete store[key]; },
  };
}

const saved = Object.fromEntries(["game", "Hooks"].map((key) => [key, globalThis[key]]));
try {
  const calls = [];
  globalThis.Hooks = { callAll: (name, ...args) => calls.push([name, ...args]), on() {}, off() {} };

  const rat = flagged("c-rat");
  rat.name = "Giant Rat";
  const fighter = flagged("c-fighter");
  fighter.name = "Fighter";
  const combat = { started: true, round: 1, combatant: rat, combatants: { get: (id) => [rat, fighter].find((entry) => entry.id === id) ?? null } };
  globalThis.game = { user: { id: "gm", isGM: true }, combat, combats: { contents: [combat] } };

  const npcActor = flagged("a-rat");
  npcActor.type = "npc";
  npcActor.name = "Giant Rat";
  const ratToken = flagged("t-rat");
  const pcActor = flagged("a-fighter");
  pcActor.type = "character";
  const pcToken = flagged("t-fighter");
  const enemy = { id: "t-fighter", uuid: "Scene.s.Token.t-fighter", name: "Fighter", token: { id: "t-fighter" } };

  const contextFor = (combatant) => (combatant === rat
    ? { combatant: rat, actor: { document: npcActor, name: "Giant Rat", profile: { actorType: "npc" } }, token: ratToken, profile: { actorType: "npc" }, battlefield: { targets: [enemy], enemies: [enemy], allies: [] } }
    : { combatant: fighter, actor: { document: pcActor, name: "Fighter", profile: { actorType: "character" } }, token: pcToken, profile: { actorType: "character" }, battlefield: { targets: [], enemies: [], allies: [] } });

  const refreshed = [];
  const panelOf = (combatant) => {
    const panel = {
      _context: null,
      _turnIntent: null,
      _candidates: [{ id: "strike-jaws", slug: "strike", name: "Jaws", actionCost: 1 }, { id: "stride", slug: "stride", name: "Stride", actionCost: 1 }],
      async refresh(source) {
        refreshed.push(source);
        const context = contextFor(combatant);
        // As the real panel's context: the panel's own horizon, whatever the creature's flag says.
        this._context = { ...context, resourceHorizon: "normal" };
      },
      async _setTurnIntent(intent) { this._turnIntent = intent; await this.refresh("turn-intent-update"); },
    };
    return panel;
  };
  const panels = new Map();
  const api = createCombaterApi({
    panelFor: async (combatant) => {
      if (!panels.has(combatant.id)) panels.set(combatant.id, panelOf(combatant));
      const panel = panels.get(combatant.id);
      await panel.refresh("api");
      return panel;
    },
  });

  // Every option a caller can choose from, with what it changes.
  const options = await api.tacticOptions({ combatantId: "c-rat" });
  assert.deepEqual(JSON.parse(JSON.stringify(options)), options, "options are plain JSON");
  assert.ok(options.tactic.roles.some((role) => role.id === "boss" && role.description));
  assert.equal(options.tactic.roles.some((role) => role.id === "healer"), false, "an NPC is not offered the player-only roles");
  assert.ok(options.tactic.temperaments.some((entry) => entry.id === "berserker" && entry.description));
  assert.deepEqual(options.tactic.scopes, ["token", "actor"]);
  assert.deepEqual(options.tactic.actionSliders.find((slider) => slider.id === "damage"), { id: "damage", label: "Damage pressure", min: -3, max: 3 });
  assert.deepEqual(options.resourceHorizon.modes.map((mode) => mode.id), ["conserve", "normal", "burst"]);
  assert.ok(options.resourceHorizon.modes.every((mode) => mode.description));
  assert.deepEqual(options.turnIntent.fields.map((field) => field.id), ["lockedTargetIds", "requiredActionKey", "noSpellSlots", "stayRanged", "endInCover", "preserveFinalAction", "decisionLocks"]);
  assert.deepEqual(options.turnIntent.actions, [{ key: "strike-jaws", label: "Jaws", cost: 1 }, { key: "stride", label: "Stride", cost: 1 }]);
  assert.deepEqual(options.turnIntent.targets, [{ tokenId: "t-fighter", name: "Fighter" }]);
  const pcOptions = await api.tacticOptions({ combatantId: "c-fighter" });
  assert.ok(pcOptions.tactic.roles.some((role) => role.id === "healer"));
  assert.equal(pcOptions.tactic.roles.some((role) => role.id === "boss"), false, "a character is not offered the NPC-only roles");
  assert.deepEqual(pcOptions.tactic.temperaments.map((entry) => entry.id), ["auto"], "a character has no temperament to pick");

  // Tactic: nothing stored yet.
  const fresh = await api.getTactic({ combatantId: "c-rat" });
  assert.equal(fresh.source, "default");
  assert.equal(fresh.role, "auto");
  assert.equal(fresh.temperament, "auto");

  // A story change: the starving rat fights like a berserker, on this token only.
  const berserk = await api.setTactic({ combatantId: "c-rat", tactic: { temperament: "berserker", customEnabled: true, custom: { action: { damage: 3 } } } });
  assert.equal(berserk.source, "token");
  assert.equal(berserk.temperament, "berserker");
  assert.equal(berserk.effectiveTemperament, "berserker");
  assert.equal(berserk.role, "auto", "fields not given keep their value");
  assert.equal(berserk.custom.action.damage, 3);
  assert.equal(berserk.custom.target.finishWounded, 0);
  assert.deepEqual(ratToken.getFlag(MODULE_ID, "tacticPersonalityOverride"), {
    role: "auto", temperament: "berserker", customEnabled: true,
    custom: { action: { damage: 3, survival: 0, control: 0, mobility: 0, support: 0, reaction: 0 }, target: { finishWounded: 0, pressureSpecialists: 0, punishThreats: 0, avoidDefenders: 0, preferNearest: 0, preferObjective: 0 } },
  }, "stored in the tactic window's own token override");
  assert.equal(npcActor.getFlag(MODULE_ID, "tacticPersonality"), undefined);
  assert.ok(refreshed.includes("tactic-update"), "the panel plans again with the new tactic");
  assert.deepEqual(calls.findLast(([name]) => name === TACTIC_CHANGED_HOOK), [TACTIC_CHANGED_HOOK, "c-rat", berserk]);
  assert.equal(TACTIC_CHANGED_HOOK, "pf2e-combater.tacticChanged");

  // Actor scope is the default for every token of the actor; the token override still wins.
  const actorDefault = await api.setTactic({ combatantId: "c-rat", tactic: { role: "minion" }, scope: "actor" });
  assert.equal(npcActor.getFlag(MODULE_ID, "tacticPersonality").role, "minion");
  assert.equal(actorDefault.source, "token");
  assert.equal(actorDefault.temperament, "berserker");

  // The window's rules: unknown ids, roles for the other kind of creature, out-of-range sliders.
  await assert.rejects(api.setTactic({ combatantId: "c-rat", tactic: { role: "dragon" } }), /unknown role "dragon"/);
  await assert.rejects(api.setTactic({ combatantId: "c-rat", tactic: { role: "healer" } }), /unknown role "healer"/);
  await assert.rejects(api.setTactic({ combatantId: "c-rat", tactic: { temperament: "sleepy" } }), /unknown temperament/);
  await assert.rejects(api.setTactic({ combatantId: "c-rat", tactic: { custom: { action: { damage: 4 } } } }), /-3 to 3/);
  await assert.rejects(api.setTactic({ combatantId: "c-rat", tactic: { custom: { action: { luck: 1 } } } }), /unknown action slider "luck"/);
  await assert.rejects(api.setTactic({ combatantId: "c-rat", tactic: { mood: "grim" } }), /unknown tactic field "mood"/);
  await assert.rejects(api.setTactic({ combatantId: "c-rat", tactic: { role: "boss" }, scope: "world" }), /scope/);
  await assert.rejects(api.setTactic({ combatantId: "c-fighter", tactic: { temperament: "berserker" } }), /only NPCs/);
  const healer = await api.setTactic({ combatantId: "c-fighter", tactic: { role: "healer" } });
  assert.equal(healer.role, "healer");

  // Reset drops the token override; the actor default shows through.
  const reset = await api.resetTactic({ combatantId: "c-rat" });
  assert.equal(reset.source, "actor");
  assert.equal(reset.role, "minion");
  assert.equal(ratToken.getFlag(MODULE_ID, "tacticPersonalityOverride"), undefined);
  assert.equal((await api.resetTactic({ combatantId: "c-rat", scope: "actor" })).source, "default");

  // Resource horizon, per creature: the rat bursts while the fighter keeps the panel's own setting.
  assert.equal(await api.getResourceHorizon({ combatantId: "c-rat" }), "normal");
  assert.equal(await api.setResourceHorizon({ combatantId: "c-rat", mode: "burst" }), "burst");
  assert.equal(rat.getFlag(MODULE_ID, "resourceHorizon"), "burst", "kept on the combatant, for this encounter");
  assert.equal(await api.getResourceHorizon({ combatantId: "c-rat" }), "burst", "issue #25: get reads the creature's own horizon");
  assert.equal(await api.getResourceHorizon({ combatantId: "c-fighter" }), "normal");
  assert.equal(effectiveResourceHorizon(fighter, "conserve"), "conserve", "without its own, a creature follows the panel");
  await assert.rejects(api.setResourceHorizon({ combatantId: "c-rat", mode: "reckless" }), /conserve, normal or burst/);
  assert.equal(await api.setResourceHorizon({ combatantId: "c-rat", mode: null }), "normal", "null goes back to the panel's setting");
  assert.equal(rat.getFlag(MODULE_ID, "resourceHorizon"), undefined);

  // Turn intent: the turn-intent window's fields, merged onto what is set.
  const empty = await api.getTurnIntent({ combatantId: "c-rat" });
  assert.equal(empty.stayRanged, false);
  assert.deepEqual(empty.lockedTargetIds, []);
  const intent = await api.setTurnIntent({ combatantId: "c-rat", intent: { lockedTargetIds: ["t-fighter"], requiredActionKey: "strike-jaws", decisionLocks: { lockedTargetIds: true } } });
  assert.deepEqual(intent.lockedTargetIds, ["t-fighter"]);
  assert.equal(intent.requiredActionKey, "strike-jaws");
  assert.equal(intent.decisionLocks.lockedTargetIds, true);
  assert.equal(intent.decisionLocks.stayRanged, false);
  const merged = await api.setTurnIntent({ combatantId: "c-rat", intent: { preserveFinalAction: true } });
  assert.equal(merged.preserveFinalAction, true);
  assert.equal(merged.requiredActionKey, "strike-jaws", "fields not given keep their value");
  assert.deepEqual(panels.get("c-rat")._turnIntent, merged, "the panel plans by it");
  assert.deepEqual(JSON.parse(JSON.stringify(merged)), merged);
  await assert.rejects(api.setTurnIntent({ combatantId: "c-rat", intent: { lockedTargetIds: ["t-ghost"] } }), /no target "t-ghost"/);
  await assert.rejects(api.setTurnIntent({ combatantId: "c-rat", intent: { requiredActionKey: "fireball" } }), /no action "fireball"/);
  await assert.rejects(api.setTurnIntent({ combatantId: "c-rat", intent: { stayRanged: "yes" } }), /true or false/);
  await assert.rejects(api.setTurnIntent({ combatantId: "c-rat", intent: { hover: true } }), /unknown turn intent field "hover"/);
  assert.equal((await api.setTurnIntent({ combatantId: "c-rat", intent: { requiredActionKey: "" } })).requiredActionKey, "", "an empty key clears it");

  globalThis.game.user.isGM = false;
  await assert.rejects(api.getTactic({ combatantId: "c-rat" }), /only a GM/);
  await assert.rejects(api.setResourceHorizon({ combatantId: "c-rat", mode: "burst" }), /only a GM/);
} finally {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete globalThis[key];
    else globalThis[key] = value;
  }
}

console.log("Plan setup API tests passed.");
