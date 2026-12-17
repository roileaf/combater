import assert from "node:assert/strict";
import { buildTurnPlans } from "../planner.js";
import { smokeScenario } from "./class-smoke/harness.js";

// In a battle form only the form's own Strikes are legal: no spells, no manipulate actions, no
// reloads, no ranged or thrown weapon Strikes.
const animalForm = { slug: "animal-form", actionCost: 2, isCantrip: false, rank: 3, averageDamage: 0, role: "buff", traits: ["polymorph", "manipulate", "concentrate"], activityProfile: { includes: ["polymorph"], polymorph: true }, targetingProfile: { self: true, enemy: false } };
const cantrip = { slug: "electric-arc", actionCost: 1, isCantrip: true, rank: 3, averageDamage: 9, role: "damage", traits: ["cantrip", "manipulate", "concentrate"] };
const sword = { id: "sword", name: "Longsword", averageDamage: 8 };
const shortbow = { id: "bow", name: "Shortbow", ranged: true, increment: 60, averageDamage: 9 };
const xbow = { id: "xbow", name: "Crossbow", ranged: true, increment: 120, reload: 1, loaded: true, averageDamage: 8 };

function plansFor(label, board) {
  const scenario = smokeScenario({ id: label, classSlug: "druid", level: 5, actions: [], expect: {}, ...board });
  return buildTurnPlans(scenario.context, scenario.candidates, {});
}
const ids = (plan) => (plan.steps ?? []).map((step) => step.id ?? step.slug);
const isForm = (id) => /animal-form|wild-shape/.test(id);
const isWeaponOrSpell = (id) => /bow|electric-arc/.test(id);

// (a) Form, then a bow at 30 ft: never planned. The form itself stays plannable.
{
  const plans = plansFor("form-then-bow", { enemies: [{ id: "orc", name: "Orc", distance: 30, ac: 22, hp: 40 }], strikes: [sword, shortbow], spells: [animalForm] });
  assert.ok(plans.some((plan) => ids(plan).some(isForm)), "the form is still plannable");
  const bad = plans.map(ids).filter((list) => { const at = list.findIndex(isForm); return at >= 0 && list.slice(at + 1).some(isWeaponOrSpell); });
  assert.deepEqual(bad, [], `no ranged Strike after a battle form: ${bad.map((l) => l.join(" > ")).join(" ;; ")}`);
}

// (b) Form, then a cantrip or a reloading crossbow: never planned.
{
  const plans = plansFor("form-then-spell", { enemies: [{ id: "orc", name: "Orc", distance: 5, ac: 22, hp: 40 }], strikes: [sword, xbow], spells: [animalForm, cantrip] });
  const bad = plans.map(ids).filter((list) => { const at = list.findIndex(isForm); return at >= 0 && list.slice(at + 1).some(isWeaponOrSpell); });
  assert.deepEqual(bad, [], `no spell or crossbow after a battle form: ${bad.map((l) => l.join(" > ")).join(" ;; ")}`);
}

// (c) Already in a form: the melee Strike (the form's own) stays legal, spells do not.
{
  const plans = plansFor("already-in-form", { battleForm: true, enemies: [{ id: "orc", name: "Orc", distance: 5, ac: 22, hp: 40 }], strikes: [sword], spells: [cantrip] });
  assert.ok(plans.some((plan) => ids(plan).some((id) => /sword/.test(id))), "the form's own Strike is plannable");
  const bad = plans.map(ids).filter((list) => list.some((id) => /electric-arc/.test(id)));
  assert.deepEqual(bad, [], `no spell while in a battle form: ${bad.map((l) => l.join(" > ")).join(" ;; ")}`);
}

console.log("Battle form legality tests passed.");
