import { systemValue } from "../../foundry-data.js";

const WORD_NUMBERS = { one: 1, two: 2, three: 3 };

// The action costs an overlay's cast time covers: "1", "2", "2 or 3" (Blazing Bolt's 2- and 3-action
// rays share one overlay), "1 to 3".
function overlayActionCosts(time) {
  const text = String(systemValue(time) ?? time ?? "").trim().toLowerCase().replace(/-/g, " ");
  const numbers = [...text.matchAll(/\b(?:[123]|one|two|three)\b/g)]
    .map((match) => WORD_NUMBERS[match[0]] ?? Number(match[0]))
    .filter((number) => Number.isFinite(number));
  if (!numbers.length) return [];
  if (/\bto\b/.test(text) && numbers.length >= 2) {
    const [low, high] = [Math.min(...numbers), Math.max(...numbers)];
    return Array.from({ length: high - low + 1 }, (_, index) => low + index);
  }
  return numbers;
}

// PF2e "override" overlays that a cast for this many actions uses (Heal's touch/30-foot/emanation
// versions, Blazing Bolt's 1-ray and multi-ray versions).
export function spellOverrideVariants(item, actionCost) {
  const overlays = item?.overlays?.entries?.() ?? Object.entries(item?.system?.overlays ?? {});
  return Array.from(overlays)
    .filter(([, overlay]) => overlay?.overlayType === "override"
      && overlayActionCosts(overlay?.system?.time).includes(actionCost))
    .map(([id, overlay]) => ({ id, overlay }));
}

function clonePlain(value) {
  if (value === undefined || value === null) return value;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function mergePlain(base, overlay) {
  if (!base || typeof base !== "object" || Array.isArray(base)) return clonePlain(overlay);
  if (!overlay || typeof overlay !== "object" || Array.isArray(overlay)) return clonePlain(overlay);
  const merged = clonePlain(base);
  for (const [key, value] of Object.entries(overlay)) merged[key] = mergePlain(merged[key], value);
  return merged;
}

// The spell as PF2e casts it with that overlay: the overlay's system data over the base (what
// SpellPF2e#loadVariant does), before heightening.
export function spellWithOverlay(item, overlay) {
  if (!item || !overlay?.system) return item;
  const system = clonePlain(item.system ?? {});
  for (const [key, value] of Object.entries(overlay.system)) {
    if (key === "time") continue;
    system[key] = mergePlain(system[key], value);
  }
  return { ...item, system };
}
