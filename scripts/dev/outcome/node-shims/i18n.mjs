// game.i18n for the Node replay: the snapshot's captured strings over the module's own lang/en.json.
import { readFileSync } from "node:fs";

let moduleStrings = null;

function flatten(node, prefix, out) {
  for (const [key, value] of Object.entries(node ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object") flatten(value, path, out);
    else out[path] = String(value);
  }
  return out;
}

export function moduleTranslations() {
  if (!moduleStrings) {
    try {
      moduleStrings = flatten(JSON.parse(readFileSync(new URL("../../../../lang/en.json", import.meta.url), "utf8")), "", {});
    } catch {
      moduleStrings = {};
    }
  }
  return moduleStrings;
}

export function createI18n(captured = {}) {
  const strings = { ...moduleTranslations(), ...captured };
  const localize = (key) => (key in strings ? strings[key] : key);
  return {
    lang: "en",
    translations: strings,
    has: (key) => key in strings,
    localize,
    format: (key, data = {}) => localize(key).replace(/\{(\w+)\}/g, (match, name) => (data[name] === undefined || data[name] === null ? match : String(data[name]))),
  };
}
