// Both hands full only because a weapon is held in two hands (an arquebus, a greatsword): Release
// is a free action, so a free-hand action can still be taken; the weapon then needs an Interact to
// regrip before it Strikes again. Attack maneuvers (Trip, Grapple) are left out: releasing to make
// one gives up the weapon's own Strikes for the turn.

function traitList(action) {
  const raw = action?.traits ?? action?.system?.traits?.value ?? [];
  return (Array.isArray(raw) ? raw : raw instanceof Set ? [...raw] : []).map((trait) => String(trait?.value ?? trait).toLowerCase());
}

// A held one-handed weapon (pistol and rapier) can be let go of too: it drops to the floor.
function canDropWeapon(profile) {
  return Array.isArray(profile?.droppableWeaponIds) && profile.droppableWeaponIds.length > 0;
}

export function releaseDropsWeapon(profile) {
  return !(Number(profile?.releasableGripHands) >= 1) && canDropWeapon(profile);
}

export function canReleaseGrip(profile, action) {
  if (!(Number(profile?.releasableGripHands) >= 1) && !canDropWeapon(profile)) return false;
  if (action?.attackTrait === true || traitList(action).includes("attack")) return false;
  return true;
}

// A wand or scroll is drawn (Interact) into a free hand: with both hands full, a free Release of a
// two-handed grip or a one-handed weapon makes that hand. Not an attack-maneuver concern: the item
// is activated, not used to attack with the weapon's hand.
export function canFreeHandForItem(profile) {
  return Number(profile?.releasableGripHands) >= 1 || canDropWeapon(profile);
}

export function needsGripRelease(profile, action) {
  const handsFree = Number(profile?.handsFree);
  return action?.activityProfile?.requiresFreeHand === true && Number.isFinite(handsFree) && handsFree < 1
    && canReleaseGrip(profile, action);
}
