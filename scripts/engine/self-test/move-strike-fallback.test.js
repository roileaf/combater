import assert from "node:assert/strict";
import { builderAtomicActionsForStep } from "../action/builder/index.js";
import { resolveBuilderAction } from "../action/builder/shared.js";

// Step -> Strike splits into a Step and the plain Strike, keyed as that Strike, so it still runs after the Step.
const stepStrike = {
  id: "step-strike-strike-shield-boss", slug: "step-strike-shield-boss", name: "Step -> +1 Striking Shield Boss", actionCost: 2,
  source: "system-inferred", activityProfile: { includes: ["step", "strike"], includesStrike: true, strideCount: 1 },
};
const atoms = builderAtomicActionsForStep(stepStrike);
assert.deepEqual(atoms.map((atom) => atom.id), ["step", "strike-shield-boss"], "the Strike part is the plain Strike");
const standStep = builderAtomicActionsForStep({ ...stepStrike, id: "stand-step-strike-strike-shield-boss", slug: "stand-step-strike-shield-boss", activityProfile: { includes: ["stand", "step", "strike"], includesStrike: true } });
assert.equal(standStep.at(-1).id, "strike-shield-boss");

// A planned move-then-Strike that isn't offered any more falls back to the plain Strike with that weapon.
const plain = { id: "strike-shield-boss", source: "strike", name: "+1 Striking Shield Boss" };
const lookup = (key) => (key === plain.id ? plain : null);
for (const key of ["stride-strike-strike-shield-boss", "step-strike-strike-shield-boss", "stand-stride-strike-strike-shield-boss", "stride-strike-strike-shield-boss-map-2"]) {
  assert.equal(resolveBuilderAction(key, lookup), plain, key);
}
assert.equal(resolveBuilderAction("stride-strike-strike-gone", lookup), null, "no Strike with that weapon: still stale");
assert.equal(resolveBuilderAction("stride-strike-strike-shield-boss", (key) => (key === plain.id ? { ...plain, source: "spell" } : null)), null, "only a Strike");

console.log("Move-then-Strike fallback tests passed.");
