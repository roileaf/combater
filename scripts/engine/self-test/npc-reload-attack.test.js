// An NPC's Reload comes from its attack: the weapon behind it may be worn, or not exist at all. Auto-fill plans
// Reload -> Strike for all of them, so the Reload step must resolve to a real action for all of them.
import assert from "node:assert/strict";
import { MODULE_ID } from "../../constants.js";
import { buildActionBuilderModel } from "../action/builder/model.js";
import { builderAtomicActionsForStep } from "../action/builder/atomize.js";
import { executeReloadWeapon } from "../execution/equipment.js";
import { npcWeaponNeedsReload, setNpcWeaponLoaded } from "../npc-reload-state.js";
import { buildTurnPlans } from "../planner.js";
import { actionKeyForPanelStep } from "../../ui/panel/draft-workflow.js";
import { readWeaponActions } from "../../readers/weapon-action-reader.js";

function fixture(kind) {
  const weapon = kind === "none" ? null : {
    id: "sling-weapon", uuid: "Actor.npc.Item.sling-weapon", name: "Sling", type: "weapon", isHeld: kind === "held",
    system: { category: "simple", equipped: { carryType: kind, handsHeld: kind === "held" ? 1 : 0 }, reload: { value: "1" } }, subitems: [],
  };
  const attack = {
    id: "sling-attack", uuid: "Actor.npc.Item.sling-attack", name: "Sling", type: "melee",
    flags: { pf2e: weapon ? { linkedWeapon: weapon.id } : {} },
    system: { traits: { value: ["propulsive", "reload-1"] } },
  };
  const fist = { id: "fist", uuid: "Actor.npc.Item.fist", name: "Fist", type: "melee", flags: { pf2e: {} }, system: { traits: { value: ["agile"] } } };
  const actor = {
    id: "npc", uuid: "Actor.npc", name: "Lina", type: "npc", flags: { [MODULE_ID]: {} },
    items: [weapon, attack, fist].filter(Boolean),
    itemTypes: { weapon: weapon ? [weapon] : [], melee: [attack, fist] },
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; },
    async setFlag(scope, key, value) { (this.flags[scope] ??= {})[key] = structuredClone(value); return this; },
  };
  const strike = {
    id: "strike-sling", name: "Sling", slug: "strike", actionCost: 1, source: "strike", confidence: "medium", executable: "strike",
    attackTrait: true, reload: 1, item: attack, score: 100, variants: [{ roll: async () => ({}) }],
  };
  return { actor, strike };
}

for (const kind of ["held", "worn", "none"]) {
  const { actor, strike } = fixture(kind);
  const target = { id: "target", name: "Target", distance: 20 };
  const context = {
    actor: { document: actor }, profile: { conditions: { slugs: [], values: {} } },
    targets: [target], enemies: [target], battlefield: { targets: [target], enemies: [target], allies: [] },
  };
  const reloads = () => readWeaponActions(actor, context, []).filter((action) => action.executable === "reload-weapon");
  assert.equal(reloads().length, 1, `${kind}: one Reload, for the sling and not the fist`);
  assert.equal(reloads()[0].available, false, `${kind}: loaded, so Browse doesn't offer it`);

  await setNpcWeaponLoaded(actor, strike, false);
  const [reload] = reloads();
  assert.equal(reload.available, true, `${kind}: fired, so it can be reloaded`);
  const plan = buildTurnPlans(context, [strike, reload], { includeCoverage: false })[0];
  const [atom, shot] = plan.steps.flatMap(builderAtomicActionsForStep);
  assert.equal(atom.executable, "reload-weapon", `${kind}: the plan starts with Reload`);
  assert.equal(atom.id, reload.id, `${kind}: Auto-fill's Reload is the one on offer`);
  const [step] = buildActionBuilderModel({
    context, candidates: [strike, reload],
    draft: { steps: [{ instanceId: "a", actionKey: atom.id, actionCost: 1 }] },
  }).draft.steps;
  assert.equal(step.stale, false, `${kind}: the step is still available`);
  assert.equal(step.warning, "", `${kind}: and has no warning`);

  // The shot after the Reload keeps its own Strike, as saved by Auto-fill and as an older draft has it.
  const row = { ...strike, key: strike.id, baseKey: strike.id };
  const panel = { _builder: { tabs: { one: { all: [row] } } }, _findBuilderAction: (key) => (key === row.key ? row : null) };
  assert.equal(actionKeyForPanelStep(panel, shot), strike.id, `${kind}: Auto-fill saves the shot as the Sling`);
  const [older] = buildActionBuilderModel({
    context, candidates: [strike, reload],
    draft: { steps: [{ instanceId: "b", actionKey: shot.id, actionCost: 1 }] },
  }).draft.steps;
  assert.equal(older.stale, false, `${kind}: the shot is still available`);

  // The same shot inside a combo ("Jaws -> Stride Away -> Sling") needs its Reload too.
  const combo = (actionCost) => ({ id: `combo-${actionCost}`, name: "Stride Away -> Sling", slug: "stride-away-strike-sling", actionCost, source: "system-inferred", confidence: "medium", executable: "open-item", available: true, attackTrait: true, item: strike.item, score: 100, activityProfile: { includes: ["stride", "strike"], includesStrike: true, retreatBeforeStrike: true, strideCount: 1 } });
  const costs = (action) => buildTurnPlans(context, [action], { includeCoverage: false }).filter((p) => p.steps.length).map((p) => p.steps.reduce((sum, s) => sum + Number(s.actionCost), 0));
  assert.deepEqual([...new Set(costs(combo(3)))], [], `${kind}: no time for a three-action combo and the Reload`);
  assert.deepEqual([...new Set(costs(combo(2)))], [3], `${kind}: a two-action one pays for it`);
  await setNpcWeaponLoaded(actor, strike, true);
  assert.deepEqual([...new Set(costs(combo(3)))], [3], `${kind}: loaded, it can be done`);
  await setNpcWeaponLoaded(actor, strike, false);

  assert.equal((await executeReloadWeapon({ actor, action: step.action })).status, "done");
  assert.equal(npcWeaponNeedsReload(actor, strike), false, `${kind}: doing the step loads it`);
}

console.log("PF2e Combater NPC reload from the attack test passed");
