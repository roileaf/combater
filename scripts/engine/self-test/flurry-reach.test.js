import assert from "node:assert/strict";
import { readStrideMultiattackActivities } from "../../readers/positional/stride-reader.js";

// A Black Belt carries a 10-ft bo staff, so its profile reach is 10 ft; Flurry of Blows strikes with
// its fists (5 ft). Walking to 10 ft left the fists out of reach and the Flurry scored as nothing.
const flurry = {
  id: "flurry", slug: "flurry-of-blows", name: "Flurry of Blows", actionCost: 1, available: true,
  activityProfile: { includes: ["strike", "strike"], includesStrike: true, multiStrike: true, requiresBackingStrike: true,
    backingStrikeFilter: "unarmed", mapAppliesPerStrike: true },
};
const staff = { id: "staff", slug: "strike", source: "strike", name: "Bo Staff", actionCost: 1, available: true, averageDamage: 18,
  isRanged: false, range: { max: 10 }, traits: ["attack", "reach"] };
const fist = { id: "fist", slug: "strike", source: "strike", name: "Fist", actionCost: 1, available: false, averageDamage: 18,
  isRanged: false, range: { max: 5 }, traits: ["attack", "agile", "unarmed"] };
const fighter = { id: "fighter", name: "Fighter", type: "enemy", distance: 20, hpPercent: 1, conditions: { slugs: [] } };
const profile = { actorType: "npc", level: 13, speed: 40, reach: 10, hpPercent: 1, conditions: { slugs: [], values: {} } };
const context = { profile, actor: { profile }, targets: [], battlefield: { targets: [fighter], enemies: [fighter], allies: [] } };

const [composite] = readStrideMultiattackActivities(context, [flurry], [staff, fist]);
assert.ok(composite, "Stride -> Flurry of Blows is offered");
assert.equal(composite.activityProfile.strikeReach, 5, "it walks into the fist's reach, not the staff's");

console.log("Flurry reach tests passed.");
