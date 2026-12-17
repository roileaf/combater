import assert from "node:assert/strict";
import { scoreCandidate } from "../scoring.js";

// A stance lasts until you leave it, so like Rage its benefit rides on every later Strike. Priced only
// as a one-turn setup, a Monk's Stride -> Flurry of Blows -> third Strike at -8 beat Tiger Stance on the
// first turn (pilot run8/run9 Monk round 1, and a live report).
const foe = { id: "doll", name: "Soulbound Doll 1", distance: 5, hpPercent: 1, level: 1 };
const tigerStance = { id: "tiger-stance", slug: "tiger-stance", name: "Tiger Stance", source: "system-inferred", role: "setup",
  actionCost: 1, available: true, traits: ["monk", "stance"], setupFor: ["strike", "damage"],
  activityProfile: { includes: ["setup"], stance: true }, targetingProfile: { self: true } };
const profile = (extra = {}) => ({ hpPercent: 1, reach: 5, speed: 25, level: 1, className: "Monk", conditions: { slugs: [] }, ...extra });
const scored = (context) => scoreCandidate(context, tigerStance, [], []);

const fresh = scored({ profile: profile(), battlefield: { enemies: [foe], allies: [] } });
const noFoes = scored({ profile: profile(), battlefield: { enemies: [], allies: [] } });
const inStance = scored({ profile: profile({ combatState: { activeStances: ["mountain-stance"] } }), battlefield: { enemies: [foe], allies: [] } });

assert.ok(fresh.reasons.some((reason) => /rest of the fight/i.test(String(reason))), `a fresh stance is valued over the fight (${fresh.reasons.join(" | ")})`);
assert.ok(fresh.score - noFoes.score >= 20, `the lasting value only counts with foes left (fresh ${fresh.score}, no foes ${noFoes.score})`);
// Arcane Cascade can only follow a spell or Spellstrike, which the planner doesn't order yet.
const cascade = scoreCandidate({ profile: profile(), battlefield: { enemies: [foe], allies: [] } },
  { ...tigerStance, id: "arcane-cascade", slug: "arcane-cascade", name: "Arcane Cascade", activityProfile: { includes: ["setup"], stance: true, afterSpellOnly: true } }, [], []);
assert.ok(!cascade.reasons.some((reason) => /rest of the fight/i.test(String(reason))), "a stance gated on the previous action gets no lasting bonus");
const late =scored({ profile: profile(), combat: { round: 4 }, battlefield: { enemies: [foe], allies: [] } });
assert.ok(late.score < fresh.score, `less of the fight is left in round 4 (round 1 ${fresh.score}, round 4 ${late.score})`);
assert.ok(!inStance.reasons.some((reason) => /rest of the fight/i.test(String(reason))), "already in a stance: switching earns no lasting value");

console.log("Stance lasting value tests passed.");
