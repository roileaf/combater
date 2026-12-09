// Passive automation (recharges, regeneration, expiries) must write once, not once per client.
// The active GM writes; with no GM online, the first active owner of the actor (by user id) does.

export function isPassiveWriter(actor) {
  const users = globalThis.game?.users;
  if (users?.activeGM) return users.activeGM.isSelf === true;
  const self = globalThis.game?.user;
  if (!self || !actor) return false;
  const owners = [...(users ?? [])]
    .filter((user) => user.active && actor.testUserPermission?.(user, "OWNER"))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return owners[0]?.id === self.id;
}
