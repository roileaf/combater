// Where a creature that had already fallen (absent from the fixture's snapshot) is put during a
// replay: a fixed square, so the board never depends on which fixture ran before. The scene's bottom
// row from the right corner in, then the row above.
export function parkingSquare(index, { columns, rows }) {
  const perRow = Math.max(1, Number(columns) || 1);
  const row = Math.max(0, (Number(rows) || 1) - 1 - Math.floor(index / perRow));
  return [perRow - 1 - (index % perRow), row];
}

// The order a fight's party is built in: by name, so the scene (and its token order) is the same
// whichever of the fight's fixtures builds it.
export function canonicalPartyNames(names) {
  return [...names].toSorted((left, right) => String(left).localeCompare(String(right)));
}

// One create per token, in order: a batch create stores tokens in arbitrary order, and the planner's
// choices follow the scene's token order.
export async function createTokensInOrder(scene, docs) {
  const created = [];
  for (const doc of docs) created.push(...await scene.createEmbeddedDocuments("Token", [doc]));
  return created;
}
