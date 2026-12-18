// Machine-checkable expectations for replayed pilot turns: did the plan do what the expert did?
// Pure: the replay runner supplies the plan and a board summary (squares, not pixels).

const ATTACK_SOURCES = new Set(["strike", "spell", "spell-curated", "blast"]);

function stepName(step) {
  return String(step?.name ?? step?.slug ?? "").toLowerCase();
}

// A basic move named by the expert ("Stride", "Step") also matches an action that includes one
// (Touch and Go, Running Reload).
const BASIC_MOVES = new Set(["stride", "step"]);
function stepMatches(step, wanted) {
  if (stepName(step).includes(wanted)) return true;
  const included = Array.isArray(step?.activityProfile?.includes) ? step.activityProfile.includes : [];
  return BASIC_MOVES.has(wanted) && included.map((entry) => String(entry).toLowerCase()).includes(wanted);
}

function isAttackLike(step) {
  // "mobility-attack": a Stride -> Strike composite; it attacks its own target.
  // "multiattack": Draconic Frenzy, Chilling Combo; "area-damage": breaths and NPC area abilities.
  return ATTACK_SOURCES.has(step?.source)
    || ["damage", "save-damage", "attack", "mobility-attack", "multiattack", "area-damage"].includes(step?.role);
}

function samePoint(a, b) {
  if (!a || !b) return !a && !b;
  return Number(a.x) === Number(b.x) && Number(a.y) === Number(b.y);
}

// The foes an area step's chosen placement catches (token or actor ids), or null when it records none.
function areaCaughtIds(step) {
  const enemies = step?.placement?.enemies;
  if (Array.isArray(enemies) && enemies.length) return enemies.map((entry) => entry?.id ?? entry);
  const profile = step?.activityProfile;
  const options = Array.isArray(profile?.areaPlacementOptions) ? profile.areaPlacementOptions : [];
  if (!options.length) return null;
  const chosen = options.find((option) => samePoint(option.areaPlacementAimPoint, profile.areaPlacementAimPoint)
    && samePoint(option.areaPlacementCenter, profile.areaPlacementCenter)) ?? options[0];
  return Array.isArray(chosen?.enemyIds) ? chosen.enemyIds : null;
}

function catchesCreature(step, board, name) {
  const ids = areaCaughtIds(step);
  if (!ids) return false;
  const creature = (board?.creatures ?? []).find((entry) => entry.name === name);
  return Boolean(creature) && ids.some((id) => id && (id === creature.id || id === creature.actorId));
}

function isReload(step) {
  return /reload/.test(String(step?.slug ?? "").toLowerCase()) || step?.isReload === true;
}

function firesReloadWeapon(step) {
  return step?.source === "strike" && step?.isRanged === true && Number(step?.reload) > 0;
}

// PF2e grid distance in feet: every second diagonal costs 10 ft.
export function gridFeet(from, to) {
  const dx = Math.abs(from[0] - to[0]);
  const dy = Math.abs(from[1] - to[1]);
  const diagonal = Math.min(dx, dy);
  const straight = Math.max(dx, dy) - diagonal;
  return 5 * (straight + diagonal + Math.floor(diagonal / 2));
}

// Distance from a square to the nearest square a creature occupies.
function feetToCreature(square, creature) {
  const size = Math.max(1, Number(creature?.size) || 1);
  const [x0, y0] = creature.position;
  let best = Infinity;
  for (let x = x0; x < x0 + size; x += 1) {
    for (let y = y0; y < y0 + size; y += 1) best = Math.min(best, gridFeet(square, [x, y]));
  }
  return best;
}

const CHECKS = {
  targets(plan, board, { name }) {
    const attack = plan.steps.find(isAttackLike);
    const target = attack?.suggestedTarget?.name ?? attack?.preferredTarget?.name ?? null;
    return target === name || catchesCreature(attack, board, name) ? null : `first attack should target ${name}, plan targets ${target ?? "nothing"}`;
  },
  includes(plan, _board, { action }) {
    const wanted = String(action).toLowerCase();
    return plan.steps.some((step) => stepMatches(step, wanted)) ? null : `plan should include ${action}`;
  },
  excludes(plan, _board, { action }) {
    const unwanted = String(action).toLowerCase();
    return plan.steps.some((step) => stepMatches(step, unwanted)) ? `plan should not include ${action}` : null;
  },
  endsOutOfReach(_plan, board, { of }) {
    const creature = board.creatures.find((entry) => entry.name === of);
    if (!creature) return `no creature named ${of} on the board`;
    const feet = feetToCreature(board.actor.endSquare, creature);
    const reach = Number(creature.reach) || 5;
    return feet > reach ? null : `ends ${feet} ft from ${of}, inside its ${reach}-ft reach`;
  },
  endsLoaded(plan) {
    const lastReload = plan.steps.findLastIndex(isReload);
    const lastShot = plan.steps.findLastIndex(firesReloadWeapon);
    return lastShot < 0 || lastReload > lastShot ? null : "ends with an empty gun";
  },
  noReactionsProvoked(plan) {
    const provoked = Number(plan.danger?.provoked ?? 0) || 0;
    return provoked === 0 ? null : `provokes ${provoked} reaction(s)`;
  },
  catchesAtLeast(plan, _board, { count }) {
    const caught = Math.max(0, ...plan.steps.map((step) => step?.placement?.enemies?.length ?? (Number(step?.activityProfile?.areaHitCount) || 0)));
    return caught >= count ? null : `area should catch at least ${count} enemies, catches ${caught}`;
  },
};

export function checkExpectations(plan, board, expectations = []) {
  const steps = Array.isArray(plan?.steps) ? plan.steps : [];
  const failures = [];
  for (const expectation of expectations) {
    const check = CHECKS[expectation?.kind];
    const failure = check ? check({ ...plan, steps }, board, expectation) : `unknown expectation ${expectation?.kind}`;
    if (failure) failures.push(failure);
  }
  return { pass: failures.length === 0, failures };
}
