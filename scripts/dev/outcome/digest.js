// The diagnostic digest of what the live readers produced from a board. Pure (no Foundry globals), shared
// by the browser capture (capture.js, which stores it as oracle.contextDigest) and the Node replay
// (node-replay.mjs, which diffs its own digest against it to find a faulty shim).

const round1 = (value) => (Number.isFinite(Number(value)) ? Math.round(Number(value) * 10) / 10 : null);

export function digestContext(context, built) {
  const slugs = (conditions) => (Array.isArray(conditions) ? conditions : conditions?.slugs ?? []).map((entry) => (typeof entry === "string" ? entry : entry?.slug)).filter(Boolean);
  const entity = (entry) => ({
    id: entry?.id ?? null, name: entry?.name ?? null, distance: round1(entry?.distance), reach: round1(entry?.meleeReach ?? entry?.reach),
    hpPercent: round1(entry?.hpPercent), ac: entry?.ac ?? null, conditions: slugs(entry?.conditions),
  });
  const profile = context.actor?.profile ?? {};
  return {
    actor: { name: context.actor?.name ?? null, level: context.actor?.level ?? null, classSlug: profile.classSlug ?? null, speed: profile.speed ?? null, isGM: context.isGM ?? null },
    enemies: (context.battlefield?.enemies ?? context.enemies ?? []).map(entity),
    allies: (context.battlefield?.allies ?? []).map(entity),
    candidates: (built?.candidates ?? []).slice(0, 80).map((candidate) => ({ id: candidate.id, name: candidate.name, slug: candidate.slug, cost: candidate.actionCost, score: round1(candidate.score), available: candidate.available !== false })),
    candidateCount: built?.candidates?.length ?? 0,
    approachable: (built?.approachable ?? []).length,
    rejected: (built?.rejected ?? []).length,
  };
}

// Where two digests differ, as short lines: the first place to look when Node and the browser disagree.
export function diffDigests(ours, theirs, { limit = 12 } = {}) {
  if (!ours || !theirs) return [];
  const out = [];
  const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  if (!same(ours.actor, theirs.actor)) out.push(`actor: ${JSON.stringify(theirs.actor)} -> ${JSON.stringify(ours.actor)}`);
  for (const side of ["enemies", "allies"]) {
    const theirsById = new Map((theirs[side] ?? []).map((entry) => [entry.id ?? entry.name, entry]));
    for (const entry of ours[side] ?? []) {
      const other = theirsById.get(entry.id ?? entry.name);
      if (!other) out.push(`${side}: ${entry.name} only in Node`);
      else if (!same(entry, other)) out.push(`${side} ${entry.name}: ${JSON.stringify(other)} -> ${JSON.stringify(entry)}`);
      theirsById.delete(entry.id ?? entry.name);
    }
    for (const entry of theirsById.values()) out.push(`${side}: ${entry.name} missing in Node`);
  }
  const names = (digest) => new Map((digest.candidates ?? []).map((entry) => [`${entry.name}|${entry.cost}`, entry]));
  const ourCandidates = names(ours);
  const theirCandidates = names(theirs);
  for (const [key, entry] of ourCandidates) {
    const other = theirCandidates.get(key);
    if (!other) out.push(`candidate ${key} only in Node`);
    else if (other.score !== entry.score || other.available !== entry.available) out.push(`candidate ${key}: score ${other.score} -> ${entry.score}${other.available !== entry.available ? `, available ${other.available} -> ${entry.available}` : ""}`);
  }
  for (const key of theirCandidates.keys()) if (!ourCandidates.has(key)) out.push(`candidate ${key} missing in Node`);
  for (const field of ["candidateCount", "approachable", "rejected"]) if (ours[field] !== theirs[field]) out.push(`${field}: ${theirs[field]} -> ${ours[field]}`);
  return out.slice(0, limit);
}
