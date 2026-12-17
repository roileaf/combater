import assert from "node:assert/strict";
import { fighterContext } from "../fixtures.js";
import { scoreCandidate } from "../scoring.js";

// Each creature in a damaging area takes the same damage, friend or foe: catching an ally must cost at
// least what catching one more enemy earns, however big the damage (a run7 L17 Kineticist burst over
// a restrained ally among three foes).
const previousCanvas = globalThis.canvas;
globalThis.canvas = { grid: { size: 100, distance: 5 }, scene: { grid: { size: 100, distance: 5 } } };
try {
  const foe = (index, x, y) => ({ id: `foe${index}`, name: `Foe ${index}`, center: { x, y }, distance: 40, hpPercent: 1 });
  const context = (foes, allies) => ({
    ...fighterContext,
    token: { id: "me", center: { x: 50, y: 550 }, width: 1, height: 1 },
    targets: foes, enemies: foes, allies,
    battlefield: { targets: foes, enemies: foes, allies },
  });
  const burst = (ctx) => scoreCandidate(ctx, {
    id: "solar-detonation", slug: "solar-detonation", name: "Solar Detonation", role: "area-damage",
    curated: { role: "area-damage" }, source: "system-inferred", actionCost: 2, confidence: "high",
    targetingProfile: { type: "burst", distance: 20, range: 60, area: true },
    saveProfile: { stat: "reflex", basic: false, dc: 38 }, damageProfile: { formula: "12d6", average: 42, types: ["fire"] },
    activityProfile: { includes: ["damage", "area"] },
  });
  const three = [foe(1, 850, 450), foe(2, 950, 550), foe(3, 1050, 650)];
  const ally = { id: "ally", name: "Ally", center: { x: 850, y: 550 }, distance: 40, hpPercent: 0.33, isAlly: true };
  const clean = burst(context(three, []));
  const withAlly = burst(context(three, [ally]));
  const twoFoes = burst(context(three.slice(0, 2), []));
  assert.equal(clean.activityProfile?.areaHitCount, 3, "the burst catches all three foes");
  const allyCost = clean.score - withAlly.score;
  const foeGain = clean.score - twoFoes.score;
  assert.ok(allyCost >= foeGain, `an ally caught (${allyCost}) costs at least what one more foe earns (${foeGain})`);
} finally {
  globalThis.canvas = previousCanvas;
}
console.log("Area ally cost tests passed.");
