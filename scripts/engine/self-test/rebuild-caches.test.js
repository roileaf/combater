import assert from "node:assert/strict";
import { memoizeString } from "../string-memo.js";
import { slugify } from "../action/text.js";
import { clearSettingCache, registerSettings, settingOrDefault, SETTINGS } from "../../settings.js";

// String normalizers are remembered, give the same answers, and stay bounded.
{
  let calls = 0;
  const upper = memoizeString((value) => { calls += 1; return value.toUpperCase(); }, { limit: 3 });
  assert.equal(upper("a"), "A");
  assert.equal(upper("a"), "A");
  assert.equal(calls, 1, "a repeated input is not normalized again");
  assert.equal(upper(null), "");
  assert.equal(upper(undefined), "");
  assert.equal(upper(7), "7");
  assert.ok(upper.cacheSize() <= 3, "the cache never grows past its limit");
  upper("b"); upper("c"); upper("d");
  assert.ok(upper.cacheSize() <= 3);
  assert.equal(upper("a"), "A", "an evicted input still normalizes correctly");
}
assert.equal(slugify("Sudden Charge"), "sudden-charge");
assert.equal(slugify("Sudden Charge"), "sudden-charge");
assert.equal(slugify("  Café  Strike! "), "cafe-strike");
assert.equal(slugify(null), "");

// Setting reads are cached once the game is ready, cleared by any setting change, and an onChange
// handler reading its own setting already sees the new value.
{
  const previous = { game: globalThis.game, Hooks: globalThis.Hooks };
  const handlers = new Map();
  const stored = new Map();
  const configs = new Map();
  let reads = 0;
  try {
    globalThis.Hooks = { on: (event, fn) => handlers.set(event, [...(handlers.get(event) ?? []), fn]), callAll: () => {}, call: () => true };
    globalThis.game = {
      ready: false,
      user: { isGM: true },
      settings: {
        register: (_scope, key, config) => { configs.set(key, config); if (!stored.has(key)) stored.set(key, config.default); },
        registerMenu: () => {},
        get: (_scope, key) => { reads += 1; return stored.get(key); },
      },
    };
    registerSettings();
    clearSettingCache();

    // Before ready (and in tests that swap game.settings) nothing is cached.
    stored.set(SETTINGS.showReactionMarker, true);
    settingOrDefault(SETTINGS.showReactionMarker, false);
    settingOrDefault(SETTINGS.showReactionMarker, false);
    assert.equal(reads, 2);

    globalThis.game.ready = true;
    reads = 0;
    assert.equal(settingOrDefault(SETTINGS.showReactionMarker, false), true);
    assert.equal(settingOrDefault(SETTINGS.showReactionMarker, false), true);
    assert.equal(reads, 1, "a ready game reads a simple setting once");

    // A world/user setting change (updateSetting) and a client one (clientSettingChanged) clear it.
    stored.set(SETTINGS.showReactionMarker, false);
    for (const fn of handlers.get("updateSetting") ?? []) fn();
    assert.equal(settingOrDefault(SETTINGS.showReactionMarker, true), false);
    stored.set(SETTINGS.showReactionMarker, true);
    for (const fn of handlers.get("clientSettingChanged") ?? []) fn();
    assert.equal(settingOrDefault(SETTINGS.showReactionMarker, false), true);

    // Foundry calls onChange before those hooks: the wrapped onChange clears the cache first.
    stored.set(SETTINGS.showReactionMarker, false);
    configs.get(SETTINGS.showReactionMarker).onChange?.(false);
    assert.equal(settingOrDefault(SETTINGS.showReactionMarker, true), false, "onChange sees the new value");

    // Object values are never shared from the cache.
    const objectKey = SETTINGS.minimalParts;
    stored.set(objectKey, { a: true });
    reads = 0;
    settingOrDefault(objectKey, null);
    settingOrDefault(objectKey, null);
    assert.equal(reads, 2, "object settings are read fresh every time");
  } finally {
    clearSettingCache();
    globalThis.game = previous.game;
    globalThis.Hooks = previous.Hooks;
  }
}

console.log("Rebuild cache tests passed.");
