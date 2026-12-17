import assert from "node:assert/strict";
import { readActionSources } from "../../readers/action/reader.js";

// Foretell Harm (AoN Feats 6053): "Requirements Your previous action was to Cast a non-cantrip Spell that dealt
// damage." The classifier can't classify the feat at all (its damage comes next turn), so the curated entry got
// no gate and the Oracle opened turns with it (run8 L1-mixed Oracle_Flames_1-r3, L5-boss Oracle_Flames_5-r1).
const html = "<p><strong>Frequency</strong> once per round</p>\n<p><strong>Requirements</strong> Your previous action was to Cast a non-cantrip Spell that dealt damage.</p><hr><p>Your magic echoes ominously as you glimpse injury in the target's future. At the beginning of your target's next turn, it takes damage equal to twice the triggering spell's rank.</p>";
const foretell = { id: "fh", name: "Foretell Harm", slug: "foretell-harm", type: "feat",
  system: { slug: "foretell-harm", actionType: { value: "free" }, actions: { value: null }, traits: { value: ["cursebound", "divine", "oracle"] }, frequency: { max: 1, per: "round" }, description: { value: html } } };
const items = [foretell];
const context = {
  actor: { document: { system: { actions: [] }, itemTypes: { action: [], feat: items, feature: [], consumable: [], spell: [], weapon: [] }, items } },
  profile: { speed: 25, conditions: { slugs: [], values: {} }, skills: {} },
  token: { id: "oracle", name: "Oracle", center: { x: 0, y: 0 } },
  battlefield: { targets: [], enemies: [], allies: [] },
};
const action = readActionSources(context).find((entry) => entry.slug === "foretell-harm");
assert.ok(action, "Foretell Harm is read");
assert.deepEqual(action.gatingProfile?.previousActionRequirements, ["non-cantrip-spell", "damaging-spell"], "keeps the item's spell requirement, damage clause included");

console.log("Foretell Harm gate tests passed.");
