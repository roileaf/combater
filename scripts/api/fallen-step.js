import { canvasTokenById } from "../engine/execution/targets.js";

// Dying isn't gone: someone may still be helping them, or finishing them off.
const isGone = (actor) => (typeof actor.isDead === "boolean"
  ? actor.isDead
  : actor.type !== "character" && Number(actor.system?.attributes?.hp?.value) <= 0);

function aimsAtFallen(step, tokenById) {
  // A planned target is kept by its token's id and its actor's uuid; only the first finds a token.
  const aimed = (step?.targetTokenIds ?? []).map((id) => tokenById(id)?.actor).filter(Boolean);
  return aimed.length > 0 && aimed.every(isGone);
}

// The steps still to do that can't be done because their target fell: nothing is left for them, and they would
// stand in the way of the rest. `isBlocked(instanceId)`: a step that can take another target isn't. An activity not
// begun goes as a whole (Quick Reversal); one under way loses only what it can't do (Double Slice's second Strike).
export function fallenSteps(steps, isBlocked, tokenById = canvasTokenById) {
  const pending = (step) => (step?.execution?.status ?? "pending") === "pending";
  const begun = new Set(steps.filter((step) => step?.groupId && !pending(step)).map((step) => step.groupId));
  const fallen = steps.filter((step) => pending(step) && isBlocked(step.instanceId) && aimsAtFallen(step, tokenById));
  const whole = new Set(fallen.map((step) => step.groupId).filter((id) => id && !begun.has(id)));
  return steps.filter((step) => fallen.includes(step) || whole.has(step?.groupId)).map((step) => step.instanceId);
}
