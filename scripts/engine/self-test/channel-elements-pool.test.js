import assert from "node:assert/strict";
import { withChannelElementsFirst } from "../planner/rules.js";

// An impulse (Elemental Blast) can only be planned after Channel Elements while the kinetic aura is down
// (kineticGateSatisfied). The search takes the top 12 candidates; on a busy board Channel Elements (108)
// fell outside them while the blasts (163) got in, so the Kineticist never blasted on round 1 (run8
// L13-horde Kineticist_Fire_13-r1, L17-casters Kineticist_Fire_17-r1: Stride, Unarmed, Unarmed).
// Channel Elements now joins the searched pool, first, whenever a selected impulse needs it.
const profile = { actorType: "character", combatState: { kineticistAuraActive: false } };
const context = { profile, actor: { profile } };
const channel = { id: "channel", slug: "channel-elements", name: "Channel Elements", actionCost: 1, score: 108, traits: ["impulse", "kineticist"] };
const blast = { id: "blast", slug: "strike", tacticSlug: "elemental-blast", name: "Elemental Blast (Fire) (ranged)", source: "strike", actionCost: 1, score: 163, traits: ["attack", "impulse"] };
const stride = { id: "stride", slug: "stride", name: "Stride", actionCost: 1, score: 50 };

const pool = withChannelElementsFirst(context, [blast, stride], [blast, stride, channel]);
assert.deepEqual(pool.map((candidate) => candidate.name), ["Channel Elements", "Elemental Blast (Fire) (ranged)", "Stride"], "Channel Elements joins, first");

// With the aura up, or no impulse in the pool, nothing is added.
const auraUp = { profile: { actorType: "character", combatState: { kineticistAuraActive: true } } };
assert.deepEqual(withChannelElementsFirst(auraUp, [blast, stride], [blast, stride, channel]).map((c) => c.name), ["Elemental Blast (Fire) (ranged)", "Stride"]);
assert.deepEqual(withChannelElementsFirst(context, [stride], [stride, channel]).map((c) => c.name), ["Stride"]);

console.log("Channel Elements pool tests passed.");
