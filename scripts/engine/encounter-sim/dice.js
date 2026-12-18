// Rolls a PF2e damage formula as Foundry prints it ("2d6 + 4 piercing", "(1d8+3)[slashing] + 1d6[fire]",
// "3d6"). Damage types and brackets are ignored; dice and flat numbers are summed. Never below 1.
const DICE = /(\d*)d(\d+)/g;

export function rollFormula(formula, rng) {
  const text = String(formula ?? "").split("|")[0];
  if (!text.trim()) return 0;
  let total = 0;
  for (const [, count, faces] of text.matchAll(DICE)) {
    const n = Number(count || 1);
    const f = Number(faces);
    for (let i = 0; i < n; i += 1) total += 1 + Math.floor(rng() * f);
  }
  const rest = text.replace(DICE, " ");
  for (const [, sign, value] of rest.matchAll(/([+-]?)\s*(\d+(?:\.\d+)?)/g)) {
    total += sign === "-" ? -Number(value) : Number(value);
  }
  return Math.max(1, Math.round(total));
}

export function averageFormula(formula) {
  const text = String(formula ?? "").split("|")[0];
  let total = 0;
  for (const [, count, faces] of text.matchAll(DICE)) total += Number(count || 1) * (Number(faces) + 1) / 2;
  const rest = text.replace(DICE, " ");
  for (const [, sign, value] of rest.matchAll(/([+-]?)\s*(\d+(?:\.\d+)?)/g)) total += sign === "-" ? -Number(value) : Number(value);
  return Math.max(0, total);
}
