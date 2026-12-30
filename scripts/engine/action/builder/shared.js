// Small utilities genuinely shared across the atomization, minion-row, and tab-assembly concerns
// split out of builder.js -- everything else in those three areas turned out to be single-concern
// once traced, so this file stays intentionally tiny.

export function actionBuilderKey(action) {
  return action?.id
    ?? action?.uuid
    ?? action?.item?.uuid
    ?? action?.slug
    ?? action?.name
    ?? "unknown-action";
}

export function resolveBuilderAction(key, lookup) {
  const exact = lookup(key);
  if (exact) return exact;
  // The planner gives repeated attacks unique IDs for plan search/MAP. They
  // still execute the original Strike. Older drafts saved these decorated IDs,
  // including the trailing strike atom of a Reload -> Strike, the first shot of the turn (no -map-) or a later one.
  const baseKey = String(key ?? "").replace(/(?:-map-[1-9]\d*)?(?:-strike)?$/u, "");
  // SF2e: a Solar Flare planned for an aspect (strike-solar-flare-photon) is the plain Solar Flare
  // once the earlier Attune has switched to that aspect.
  if (/^strike-solar-flare-(?:photon|graviton)$/u.test(baseKey)) {
    const flare = (baseKey !== key ? lookup(baseKey) : null) ?? lookup("strike-solar-flare");
    if (flare?.source === "strike") return flare;
  }
  // A move-then-Strike planned while out of reach (Stride -> Strike) that isn't offered any more, because the
  // move already happened or the foe came close: the plain Strike with the same weapon is what's left to do.
  const moved = /^(?:stand-)?(?:stride|step)-strike-(.+)$/u.exec(baseKey)?.[1];
  if (moved) {
    const plain = lookup(moved.startsWith("strike-") ? moved : `strike-${moved}`);
    if (plain?.source === "strike") return plain;
  }
  // The Strike with a weapon the plan draws first: listed as "after draw" until it is in hand, then as the plain Strike.
  if (baseKey.startsWith("strike-")) {
    const drawn = lookup(baseKey.endsWith("-after-draw") ? baseKey.slice(0, -"-after-draw".length) : `${baseKey}-after-draw`);
    if (drawn?.source === "strike") return drawn;
  }
  if (baseKey === key) return null;
  const strike = lookup(baseKey);
  return strike?.source === "strike" && !strike.activityProfile?.requiresDistinctTargets ? strike : null;
}

export function scoreValue(action) {
  const score = Number(action?.score);
  return Number.isFinite(score) ? score : 0;
}

export function actionName(action) {
  return String(action?.name ?? action?.label ?? actionBuilderKey(action));
}
