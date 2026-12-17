// Fixture-replay fidelity: pick the party actor that matches the pilot's build, and put the pilot's
// spent resources back onto its prepared view. Pure JS (Node and browser, no Foundry globals), so the
// capture step and the Node runner share it.
//
// The text formats come from fixtures.json `state.me`:
//   prepared   "r4: Divine Wrath (cast)"            (the slot counters of a prepared entry are meaningless: NPCs read 0/6)
//   slots      { "rank 3": "2/3" }                   (spontaneous: value/max)
//   focus      "0/0"        hero points  1
//   consumable { name, quantity, uses: "1/1" }       (wands "0/1" when spent)
//   shield     "Steel Shield (hardness 5, HP 20/20)" (raised: effect "Effect: Raise a Shield")
//   strike     { name, reload: "1", loaded: true }   (reload null = not a reload weapon; "-" = untracked)
//
// An actor view is the prepared plain view of one actor: { name, level, class, system, items, strikes,
// spellcasting }. `items` holds item views or sha1 references into a shared table (options.items).
// Prepared spells sit in `spellcasting[].system.slots.slotN.prepared[]` as { id, expended }, `id` being
// the spell item's id. Nothing here mutates its input.

const BUILD = "build mismatch";
const GEAR = "gear mismatch";
const CAST = / \(cast\)$/;
const PREPARED_LINE = /^r(\d+): (.+?)( \(cast\))?$/;
const FRACTION = /^(\d+)\/(\d+)$/;
const SHIELD_TEXT = /^(.+) \(hardness (\d+), HP (\d+)\/(\d+)\)$/;
const RAISED_EFFECT = /^effect: raise a shield$/i;

const norm = (value) => String(value ?? "").toLowerCase().replace(/\s+/g, " ").trim();
const clone = (value) => (typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value)));
const systemValue = (value) => (value && typeof value === "object" && "value" in value ? value.value : value);
const fraction = (text) => {
  const match = FRACTION.exec(String(text ?? "").trim());
  return match ? { value: Number(match[1]), max: Number(match[2]) } : null;
};
const unique = (list) => [...new Set(list)];

// ------------------------------------------------------------------ parsing the snapshot text
export function parseResourceState(me) {
  const out = { spellcasting: [], focus: null, heroPoints: null, consumables: [], shield: null, guns: [], issues: [] };
  if (!me || typeof me !== "object") {
    out.issues.push("no state.me");
    return out;
  }
  for (const [index, entry] of (Array.isArray(me.spellcasting) ? me.spellcasting : []).entries()) {
    const label = entry?.name ?? `entry ${index}`;
    const parsed = { name: entry?.name ?? null, type: entry?.type ?? null, slots: {}, prepared: [], spells: [] };
    for (const [key, text] of Object.entries(entry?.slots ?? {})) {
      const rank = /^rank (\d+)$/.exec(key);
      const slot = fraction(text);
      if (!rank || !slot) out.issues.push(`${label}: slot ${key}=${text}`);
      else parsed.slots[Number(rank[1])] = slot;
    }
    for (const line of entry?.prepared ?? []) {
      const match = PREPARED_LINE.exec(String(line));
      if (!match) out.issues.push(`${label}: prepared line "${line}"`);
      else parsed.prepared.push({ rank: Number(match[1]), name: match[2], cast: Boolean(match[3]) });
    }
    for (const spell of entry?.spells ?? []) {
      const name = typeof spell === "string" ? spell.split("|")[0] : spell?.name;
      if (name) parsed.spells.push({ name, rank: typeof spell === "string" ? spell.split("|")[1] ?? null : spell.rank ?? null });
    }
    out.spellcasting.push(parsed);
  }
  if (me.focusPoints != null) {
    out.focus = fraction(me.focusPoints);
    if (!out.focus) out.issues.push(`focusPoints "${me.focusPoints}"`);
  }
  if (me.heroPoints != null) {
    if (Number.isFinite(Number(me.heroPoints))) out.heroPoints = Number(me.heroPoints);
    else out.issues.push(`heroPoints "${me.heroPoints}"`);
  }
  for (const entry of Array.isArray(me.consumables) ? me.consumables : []) {
    const uses = entry?.uses == null ? null : fraction(entry.uses);
    if (entry?.uses != null && !uses) out.issues.push(`consumable ${entry?.name}: uses "${entry.uses}"`);
    out.consumables.push({ name: entry?.name, quantity: Number(entry?.quantity ?? 1), uses, ...(entry?.spell ? { spell: entry.spell } : {}) });
  }
  if (me.shield != null) {
    const match = SHIELD_TEXT.exec(String(me.shield));
    if (!match) out.issues.push(`shield "${me.shield}"`);
    else {
      const raised = (me.effects ?? []).some((effect) => RAISED_EFFECT.test(String(typeof effect === "string" ? effect : effect?.name ?? "")));
      out.shield = { name: match[1], hardness: Number(match[2]), hp: Number(match[3]), max: Number(match[4]), raised };
    }
  }
  for (const strike of Array.isArray(me.strikes) ? me.strikes : []) {
    // Reload "-" and "0" (Shortbow) need no Reload action: PF2e tracks no ammunition state for them.
    if (strike?.reload == null || !(Number(strike.reload) > 0)) continue;
    const loaded = typeof strike.loaded === "boolean" ? strike.loaded : null;
    out.guns.push({ name: strike.name, reload: String(strike.reload), loaded });
    if (String(strike.reload) !== "-" && loaded === null) out.issues.push(`reload weapon ${strike.name}: load state missing`);
  }
  return out;
}

// ------------------------------------------------------------------ reading a view
function resolveItem(entry, table) {
  if (typeof entry === "string") return table?.[entry] ?? null;
  return entry && typeof entry === "object" ? entry : null;
}
function itemList(view, table) {
  return (view?.items ?? []).map((entry, index) => ({ index, item: resolveItem(entry, table) })).filter((row) => row.item);
}
function strikeList(view) {
  return Array.isArray(view?.strikes) ? view.strikes : Array.isArray(view?.system?.actions) ? view.system.actions : [];
}
const strikeName = (strike) => strike?.label ?? strike?.name ?? strike?.item?.name ?? "";
function preparedRecords(slot) {
  const prepared = slot?.prepared;
  if (Array.isArray(prepared)) return prepared;
  return prepared && typeof prepared === "object" ? Object.values(prepared) : [];
}
function entryKind(entry) {
  return String(systemValue(entry?.system?.prepared) ?? entry?.prepared ?? "").toLowerCase();
}
function nameLookup(view, table) {
  const byId = new Map();
  for (const { item } of itemList(view, table)) if (item.id) byId.set(item.id, item.name);
  return byId;
}
const recordName = (record, byId) => record?.name ?? record?.spell?.name ?? byId.get(record?.id) ?? "";
function setExpended(record, value) {
  if (record?.expended && typeof record.expended === "object" && "value" in record.expended) record.expended.value = value;
  else record.expended = value;
}

// ------------------------------------------------------------------ pickPartyActor
function evaluate(view, parsed, me, table) {
  const rows = itemList(view, table);
  const byId = nameLookup(view, table);
  const itemNames = new Set(rows.map((row) => norm(row.item.name)));
  const spellNames = new Set(rows.filter((row) => row.item.type === "spell").map((row) => norm(row.item.name)));
  const strikeNames = new Set(strikeList(view).map((strike) => norm(strikeName(strike))));
  const preparedNames = new Set();
  let hasPrepared = false;
  for (const entry of view?.spellcasting ?? []) {
    for (const slot of Object.values(entry?.system?.slots ?? {})) {
      for (const record of preparedRecords(slot)) {
        hasPrepared = true;
        preparedNames.add(norm(recordName(record, byId)));
      }
    }
  }
  const knownSpell = (name) => (hasPrepared ? preparedNames.has(norm(name)) || spellNames.has(norm(name)) : spellNames.has(norm(name)));

  const required = [];
  for (const entry of parsed.spellcasting) {
    if (entry.type === "prepared") required.push(...entry.prepared.map((line) => line.name));
    else required.push(...entry.spells.map((spell) => spell.name));
  }
  const missing = { spells: unique(required).filter((name) => !knownSpell(name)) };
  const requiredSpells = unique(required);
  const requiredStrikes = unique((me?.strikes ?? []).map((strike) => strike?.name).filter(Boolean));
  missing.strikes = requiredStrikes.filter((name) => !strikeNames.has(norm(name)));
  const requiredActivities = unique((me?.activities ?? []).map((entry) => (typeof entry === "string" ? entry : entry?.name)).filter(Boolean));
  const known = (name) => itemNames.has(norm(name)) || strikeNames.has(norm(name)) || spellNames.has(norm(name));
  missing.activities = requiredActivities.filter((name) => !known(name));
  const requiredConsumables = unique(parsed.consumables.map((entry) => entry.name).filter(Boolean));
  missing.consumables = requiredConsumables.filter((name) => !itemNames.has(norm(name)));
  const shieldName = parsed.shield?.name ?? null;
  const shieldFound = !shieldName || itemNames.has(norm(shieldName)) || norm(view?.system?.attributes?.shield?.name) === norm(shieldName);

  const mismatches = [];
  for (const kind of ["spells", "strikes", "activities"]) {
    if (missing[kind].length) mismatches.push(`${BUILD}: ${kind}: ${missing[kind].join(", ")}`);
  }
  const level = Number(view?.level);
  const wantLevel = Number(me?.level);
  const levelKnown = Number.isFinite(level) && Number.isFinite(wantLevel);
  if (levelKnown && level !== wantLevel) mismatches.push(`${BUILD}: level ${level} (snapshot ${wantLevel})`);
  const viewClass = norm(typeof view?.class === "string" ? view.class : view?.class?.name);
  const classKnown = Boolean(viewClass) && Boolean(me?.class);
  if (classKnown && viewClass !== norm(me.class)) mismatches.push(`${BUILD}: class ${view?.class?.name ?? view?.class} (snapshot ${me.class})`);
  if (missing.consumables.length) mismatches.push(`${GEAR}: consumables: ${missing.consumables.join(", ")}`);
  if (!shieldFound) mismatches.push(`${GEAR}: shield: ${shieldName}`);

  const parts = [
    [5, requiredSpells.length, requiredSpells.length - missing.spells.length],
    [3, requiredStrikes.length, requiredStrikes.length - missing.strikes.length],
    [2, requiredActivities.length, requiredActivities.length - missing.activities.length],
    [1, requiredConsumables.length, requiredConsumables.length - missing.consumables.length],
    [1, shieldName ? 1 : 0, shieldFound ? 1 : 0],
    [1, levelKnown ? 1 : 0, levelKnown && level === wantLevel ? 1 : 0],
    [1, classKnown ? 1 : 0, classKnown && viewClass === norm(me.class) ? 1 : 0],
  ].filter(([, total]) => total > 0);
  const weight = parts.reduce((sum, [w]) => sum + w, 0);
  const score = weight ? parts.reduce((sum, [w, total, hit]) => sum + (w * hit) / total, 0) / weight : 1;
  return { view, score, mismatches, critical: mismatches.some((line) => line.startsWith(BUILD)), nameMatch: norm(view?.name) === norm(me?.name) };
}

export function pickPartyActor(stateMe, candidateViews, options = {}) {
  const parsed = parseResourceState(stateMe);
  const rated = (candidateViews ?? [])
    .filter((view) => view && typeof view === "object")
    .map((view, index) => ({ ...evaluate(view, parsed, stateMe, options.items), index }));
  if (!rated.length) return { view: null, score: 0, mismatches: [`${BUILD}: no candidate party actor`], ranked: [] };
  rated.sort((a, b) => Number(a.critical) - Number(b.critical) || b.score - a.score || Number(b.nameMatch) - Number(a.nameMatch) || a.index - b.index);
  const best = rated[0];
  return {
    view: best.critical ? null : best.view,
    score: best.score,
    mismatches: best.mismatches,
    ranked: rated.map((row) => ({ id: row.view.id ?? null, name: row.view.name ?? null, score: row.score, mismatches: row.mismatches })),
  };
}

// ------------------------------------------------------------------ applySpentResources
function matchEntries(snapshotEntries, viewEntries) {
  const used = new Set();
  const pairs = [];
  for (const snapshot of snapshotEntries) {
    let index = viewEntries.findIndex((entry, i) => !used.has(i) && snapshot.name && norm(entry?.name) === norm(snapshot.name));
    if (index < 0 && snapshot.type) index = viewEntries.findIndex((entry, i) => !used.has(i) && entryKind(entry) === snapshot.type);
    if (index >= 0) used.add(index);
    pairs.push({ snapshot, entry: index >= 0 ? viewEntries[index] : null });
  }
  return pairs;
}

function applyPrepared(snapshot, entry, byId, applied, gaps) {
  const slots = entry.system?.slots ?? {};
  const groups = new Map();
  for (const line of snapshot.prepared) {
    const key = `${line.rank}|${line.name}`;
    const group = groups.get(key) ?? { rank: line.rank, name: line.name, cast: 0 };
    if (line.cast) group.cast += 1;
    groups.set(key, group);
  }
  for (const { rank, name, cast } of groups.values()) {
    const named = (slot) => preparedRecords(slot).filter((record) => norm(recordName(record, byId)) === norm(name));
    let records = named(slots[`slot${rank}`]);
    // Divine Font and similar heighten into another rank's slot: fall back to wherever the spell sits.
    if (!records.length) records = Object.values(slots).flatMap(named);
    records.forEach((record, index) => setExpended(record, index < cast));
    for (let i = 0; i < Math.min(cast, records.length); i += 1) applied.push(`${snapshot.name ?? entry.name}: r${rank} ${name} expended`);
    if (cast > records.length) gaps.push(`${snapshot.name ?? entry.name}: r${rank} ${name} (cast) has ${records.length} prepared copies, ${cast} were cast`);
  }
}

function applySlots(snapshot, entry, applied, gaps) {
  const slots = entry.system?.slots ?? {};
  for (const [rank, { value, max }] of Object.entries(snapshot.slots)) {
    const slot = slots[`slot${rank}`];
    if (!slot) {
      if (value < max) gaps.push(`${snapshot.name ?? entry.name}: rank ${rank} slots ${value}/${max} but the actor has no rank ${rank} slot`);
      continue;
    }
    slot.value = value;
    const have = Number(slot.max);
    if (Number.isFinite(have) && have !== max) gaps.push(`${snapshot.name ?? entry.name}: rank ${rank} slots max ${have} vs snapshot ${max}`);
    if (value < max) applied.push(`${snapshot.name ?? entry.name}: rank ${rank} slots ${value}/${max}`);
  }
}

function applyAmmunition(strike, gun) {
  const rounds = Array.isArray(strike.ammunition?.loaded) ? strike.ammunition.loaded.filter((round) => Number(round?.quantity ?? 1) > 0) : [];
  strike.ammunition = { ...(strike.ammunition ?? {}), requiresReload: true, loaded: gun.loaded ? (rounds.length ? rounds : [{ quantity: 1 }]) : [] };
}

function hasResourceText(me) {
  return (Array.isArray(me?.spellcasting) && me.spellcasting.length > 0)
    || (Array.isArray(me?.consumables) && me.consumables.length > 0)
    || me?.focusPoints != null || me?.heroPoints != null || Boolean(me?.shield)
    || (me?.strikes ?? []).some((strike) => typeof strike?.loaded === "boolean");
}

export function applySpentResources(actorView, fixtureState, round, options = {}) {
  const me = fixtureState?.me ?? fixtureState ?? {};
  const table = options.items;
  const parsed = parseResourceState(me);
  const view = clone(actorView);
  const applied = [];
  const gaps = [];
  view.system ??= {};
  view.system.resources ??= {};
  const byId = nameLookup(actorView, table);

  // Spell slots. Prepared entries: the "(cast)" markers; the counters are not read.
  const entries = Array.isArray(view.spellcasting) ? view.spellcasting : [];
  for (const { snapshot, entry } of matchEntries(parsed.spellcasting, entries)) {
    const flexible = entry?.system?.prepared?.flexible === true;
    const prepared = snapshot.type === "prepared" && !flexible;
    const hasWork = prepared ? snapshot.prepared.some((line) => line.cast) : Object.keys(snapshot.slots).length > 0;
    if (!entry) {
      if (hasWork) gaps.push(`spellcasting entry not found: ${snapshot.name ?? snapshot.type}`);
      continue;
    }
    if (prepared) applyPrepared(snapshot, entry, byId, applied, gaps);
    else if (snapshot.type !== "prepared" || flexible) applySlots(snapshot, entry, applied, gaps);
  }

  if (parsed.focus) {
    const focus = (view.system.resources.focus ??= {});
    const have = Number(focus.max);
    focus.value = parsed.focus.value;
    focus.max = parsed.focus.max;
    if (Number.isFinite(have) ? have !== parsed.focus.max : parsed.focus.max > 0) gaps.push(`focus pool ${Number.isFinite(have) ? have : "none"} vs snapshot ${parsed.focus.value}/${parsed.focus.max}`);
    if (parsed.focus.value < parsed.focus.max) applied.push(`focus ${parsed.focus.value}/${parsed.focus.max}`);
  }
  if (parsed.heroPoints !== null) {
    const hero = (view.system.resources.heroPoints ??= {});
    hero.value = parsed.heroPoints;
    hero.max ??= 3;
    applied.push(`hero points ${parsed.heroPoints}`);
  }

  // Items that change are inlined (a hash reference would point at the unspent item).
  const inline = (index, item) => {
    const copy = clone(item);
    view.items[index] = copy;
    return copy;
  };
  const rows = itemList(view, table);
  const taken = new Set();
  const find = (name, type) => {
    const candidates = rows.filter((row) => !taken.has(row.index) && norm(row.item.name) === norm(name));
    const row = (type && candidates.find((entry) => entry.item.type === type)) ?? candidates[0] ?? null;
    if (row) taken.add(row.index);
    return row;
  };
  for (const consumable of parsed.consumables) {
    const row = find(consumable.name, "consumable");
    if (!row) {
      gaps.push(`consumable not found: ${consumable.name}`);
      continue;
    }
    const item = inline(row.index, row.item);
    item.system ??= {};
    item.system.quantity = consumable.quantity;
    if (consumable.uses) item.system.uses = { ...(item.system.uses ?? {}), value: consumable.uses.value, max: consumable.uses.max };
    applied.push(`consumable ${consumable.name} x${consumable.quantity}${consumable.uses ? ` uses ${consumable.uses.value}/${consumable.uses.max}` : ""}`);
  }

  // The snapshot's consumable list is complete: a consumable it does not list was not carried.
  const unlisted = rows.filter((row) => !taken.has(row.index) && row.item.type === "consumable");
  if (Array.isArray(me.consumables)) {
    for (const row of unlisted) {
      const item = inline(row.index, row.item);
      item.system ??= {};
      item.system.quantity = 0;
      applied.push(`consumable ${row.item.name} removed (not in snapshot)`);
    }
  } else if (unlisted.length) {
    gaps.push("no consumable list in the snapshot state");
  }

  const attribute = view.system.attributes?.shield;
  if (parsed.shield) {
    const shield = parsed.shield;
    const row = find(shield.name, "shield");
    if (!row) gaps.push(`shield not found: ${shield.name}`);
    else {
      const item = inline(row.index, row.item);
      item.system ??= {};
      item.system.hp = { ...(item.system.hp ?? {}), value: shield.hp, max: shield.max };
      item.system.hardness = shield.hardness;
      view.system.attributes ??= {};
      const target = (view.system.attributes.shield ??= {});
      Object.assign(target, { itemId: item.id ?? target.itemId, name: shield.name, hardness: shield.hardness, hp: { value: shield.hp, max: shield.max }, raised: shield.raised, broken: shield.hp <= Math.floor(shield.max / 2), destroyed: shield.hp === 0 });
      applied.push(`shield ${shield.name} HP ${shield.hp}/${shield.max}${shield.raised ? " raised" : ""}`);
    }
  } else if (attribute && Object.keys(attribute).length) {
    attribute.raised = false;
  }

  // Reload weapons: write the pilot's loaded state where the reader looks (strike.ammunition.loaded).
  const strikeGroups = [view.strikes, view.system.actions].filter(Array.isArray);
  for (const gun of parsed.guns) {
    if (gun.reload === "-") continue;
    const targets = strikeGroups.flatMap((list) => list.filter((strike) => norm(strikeName(strike)) === norm(gun.name)));
    if (!targets.length) {
      gaps.push(`reload weapon not found: ${gun.name}`);
      continue;
    }
    if (gun.loaded === null) {
      gaps.push(`reload weapon ${gun.name}: load state unknown`);
      continue;
    }
    for (const strike of new Set(targets)) applyAmmunition(strike, gun);
    applied.push(`${gun.name} ${gun.loaded ? "loaded" : "unloaded"}`);
  }

  if (Number(round) > 1 && !hasResourceText(me)) gaps.push(`spent resources before round ${round} unknown`);
  return { view, applied, gaps };
}

// ------------------------------------------------------------------ status
export function fidelityStatus({ mismatches = [], gaps = [] } = {}) {
  if (mismatches.some((line) => !String(line).startsWith(GEAR))) return "unrestorable";
  if (mismatches.length || gaps.length) return "partial";
  return "restorable";
}
