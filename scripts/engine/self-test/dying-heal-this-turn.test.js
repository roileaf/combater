import assert from "node:assert/strict";
import { dyingAllyNeglect } from "../planner.js";

// A dying ally 15 ft away: Stride, then feed them a Healing Potion, all this turn (run8 L17-mixed
// Necromancer_17-r3, run7 L13-mixed Ranger_13-r3). A plan that only Strode toward the dying ally and spent
// the rest on damage was credited +50 as "the help on offer", outscoring the plan that actually healed them.
const dying = { id: "oracle", name: "Oracle", type: "ally", distance: 15, hpPercent: 0, conditions: { slugs: ["dying"] } };
const context = { profile: { speed: 25, reach: 5 }, battlefield: { allies: [dying], enemies: [] }, allies: [dying] };
const toPatient = { id: "oracle", name: "Oracle", type: "ally" };
const potion = { id: "potion", slug: "healing-potion-greater", name: "Interact -> Healing Potion (Greater)", role: "healing", actionCost: 2, needsApproach: true, suggestedTarget: toPatient, preferredTarget: toPatient };
const strideToward = { id: "stride-toward-oracle", slug: "stride", name: "Stride", role: "mobility", actionCost: 1, suggestedTarget: toPatient };
const strike = { id: "strike", slug: "scythe", name: "Scythe", role: "damage", actionCost: 1 };

const heals = dyingAllyNeglect(context, [strideToward, potion], [strideToward, potion, strike]);
const walksAndStrikes = dyingAllyNeglect(context, [strideToward, strike], [strideToward, potion, strike]);
assert.ok(heals > walksAndStrikes, `healing the dying ally now beats walking toward them (${heals} vs ${walksAndStrikes})`);
assert.ok(walksAndStrikes < 0, "the heal could land this turn: walking toward and then striking neglects them");

// Out of this turn's reach (60 ft, Speed 25): walking toward them is still the help on offer.
const far = { ...dying, distance: 60 };
const farContext = { ...context, battlefield: { allies: [far], enemies: [] }, allies: [far] };
assert.ok(dyingAllyNeglect(farContext, [strideToward, strike], [strideToward, potion, strike]) > 0, "too far: the approach is credited");

// A foe standing over the dying ally (run9 L13-horde Kineticist_Fire_13-r3: four Gosregs around
// the dying Inventor): leaving them is worse than leaving a dying ally no one threatens, so a big
// area impulse doesn't outbid the Battle Medicine that brings them back.
{
  const lying = { ...dying, center: { x: 12.5, y: 2.5 } };
  const foe = { id: "gosreg", name: "Gosreg", type: "enemy", reach: 5, hpPercent: 1, center: { x: 17.5, y: 2.5 } };
  const farFoe = { ...foe, center: { x: 57.5, y: 2.5 } };
  const board = (enemy) => ({ ...context, battlefield: { allies: [lying], enemies: [enemy] }, allies: [lying], enemies: [enemy] });
  const threatened = dyingAllyNeglect(board(foe), [strike, strike], [strideToward, potion, strike]);
  const alone = dyingAllyNeglect(board(farFoe), [strike, strike], [strideToward, potion, strike]);
  assert.ok(threatened < alone && alone < 0, `a threatened dying ally weighs more (${threatened} vs ${alone})`);
  assert.equal(dyingAllyNeglect(board(foe), [strideToward, potion], [strideToward, potion, strike]), 0, "healing them clears it");
}

console.log("Dying heal this turn tests passed.");
