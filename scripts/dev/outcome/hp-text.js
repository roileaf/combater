// HP as a pilot snapshot wrote it: "9/18", "25.5/52", "131 HP left (75%)", "100% (unhurt or HP unknown)".
// Exact forms give the HP left; a bare share is scaled to the creature's max and marked estimated.
export function parseHp(text, max) {
  const value = String(text ?? "");
  const exact = /^\s*(\d+(?:\.\d+)?)\s*(?:\/\s*\d|HP left)/i.exec(value);
  if (exact) return { value: Math.round(Number(exact[1])), estimated: false };
  const share = /^\s*(\d+(?:\.\d+)?)%/.exec(value);
  if (share) return { value: Math.max(1, Math.round((max * Number(share[1])) / 100)), estimated: true };
  return null;
}
