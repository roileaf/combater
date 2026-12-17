import assert from "node:assert/strict";
import { killShotValue } from "../scoring/targets.js";
import { seriousFight } from "../scoring/spells.js";

// A wounded foe one hit drops is worth more than a few points of AC.
{
  const shot = { averageDamage: 14 };
  assert.equal(killShotValue(shot, { hpValue: 12 }), 60, "one hit drops it");
  assert.equal(killShotValue(shot, { hpValue: 26 }), 24, "two hits drop it");
  assert.equal(killShotValue(shot, { hpValue: 80 }), 0);
  assert.equal(killShotValue(shot, {}), 0, "unknown HP (unhurt): no bonus");
}

// A wounded solo boss, or three foes still standing, is the fight the slots are for.
{
  const allies = [{ id: "a" }, { id: "b" }];
  const context = { allies, battlefield: { allies } };
  assert.equal(seriousFight(context, [{ hpPercent: 0.3 }]), true, "wounded solo boss");
  assert.equal(seriousFight(context, [{ hpPercent: 0.4 }, { hpPercent: 0.2 }, { hpPercent: 0.45 }]), true, "three wounded foes");
  assert.equal(seriousFight(context, [{ hpPercent: 0.1 }]), false, "boss about to drop: a cantrip finishes it");
}
