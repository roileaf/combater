import assert from "node:assert/strict";
import { blockedCandidateResult } from "../scoring/gates.js";

// Shields of the Spirit (AoN Spells 2049): "Requirements You are wielding a shield." run8 Champion_Justice
// L1-horde r2, L9-mixed r1, L17-horde r3 have no shield, yet the plan cast it.
const html = "<p><strong>Requirements</strong> You are wielding a shield.</p><hr><p>You Raise your Shield, causing ephemeral spirit shields to float within your champion's aura.</p>";
const spell = (requirements) => ({
  id: "spell-sots", slug: "shields-of-the-spirit", name: "Shields of the Spirit", source: "spell-curated", actionCost: 1, available: true,
  targetingProfile: { self: true }, activityProfile: { spell: true, focus: true },
  item: { type: "spell", system: { requirements, description: { value: html } } },
});
const context = (hasShield) => ({ profile: { actorType: "character", hasShield }, actor: { profile: { actorType: "character", hasShield } } });

const blocked = blockedCandidateResult(context(false), spell("You are wielding a shield."), { role: "defense", profile: context(false).profile });
assert.ok(blocked, "no shield: Shields of the Spirit is blocked");

// Read from the description's Requirements line too, when the item has no requirements field.
const fromText = blockedCandidateResult(context(false), spell(""), { role: "defense", profile: context(false).profile });
assert.ok(fromText, "the description's Requirements line counts");

// With a shield in hand it is not blocked for that reason.
const held = blockedCandidateResult(context(true), spell("You are wielding a shield."), { role: "defense", profile: context(true).profile });
assert.ok(!held, "a shield-wielder may cast it");

// Unknown (no profile data): left alone.
const unknown = blockedCandidateResult({}, spell("You are wielding a shield."), { role: "defense", profile: {} });
assert.ok(!unknown, "unknown shield state never blocks");

console.log("Shield requirement tests passed.");
