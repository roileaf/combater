import { resolveTacticPersonality } from "../../rules/tactic-personality.js";
import { hpPercent } from "./facts.js";

// A wounded cautious or cowardly creature backs off out of every enemy's reach (Stride Away) and
// stays out: it does not walk back in on a later plan.
const RETREAT_TEMPERAMENTS = new Set(["cautious", "coward"]);
const RETREAT_HP = 0.4;

export function backsOffWhenHurt(context, profile) {
  if (!(hpPercent(profile) < RETREAT_HP)) return false;
  const tactic = resolveTacticPersonality(context);
  return RETREAT_TEMPERAMENTS.has(tactic.effectiveTemperament ?? tactic.temperament);
}
