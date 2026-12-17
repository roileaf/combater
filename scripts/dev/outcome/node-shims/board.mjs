// Hydrator: snapshot views (plain JSON from capture.js) -> document-like objects the live readers accept.
// Rebuilds cross-links (item.actor, strike.item, itemTypes, class), Collection-likes, and the PF2e methods
// the readers call, which answer from the captured `memo`. In strict mode each actor and item is a Proxy
// that counts reads of uncaptured PF2e getters (a "snapshot miss": the snapshot is stale for that reader).
//
// Serializer encodings undone here (capture.js `plain`):
//   { __item: hash }                  an embedded item -> the hydrated item (or a copy from the table)
//   { __ref: id, documentName?, uuid? } another document -> the hydrated document with that id, else kept
//   { __collection: [...], __keys? }  a Map/Collection -> ViewCollection (Map surface + contents/filter/find)
// `view.items` and `view.spellcasting` entries may be hash keys into the shared `items` table or inline
// item views (FIDELITY swaps the items it edits for inline copies). `view.strikes` goes back to system.actions.

// PF2e prototype getters a reader may touch, used when the snapshot's meta.getters lists are empty.
export const DEFAULT_GETTERS = Object.freeze({
  actor: ["abilities", "alliance", "ancestry", "attributes", "background", "class", "conditions", "deity", "dimensions",
    "familiar", "hasPlayerOwner", "heldShield", "heritage", "hitPoints", "inventory", "isDead", "level", "perception",
    "rollOptions", "saves", "size", "skills", "temporaryEffects", "traits", "wornArmor"],
  item: ["active", "baseType", "carryType", "category", "group", "hands", "handsHeld", "isAlchemical", "isCantrip",
    "isEquipped", "isExpired", "isFocusSpell", "isHeld", "isInvested", "isMagical", "isMelee", "isRanged", "isRitual",
    "isTemporary", "isThrown", "level", "quantity", "range", "rank", "reload", "slug", "traits", "uses", "usage"],
});

const OWNER = 3;

// A Map keyed by id with the Foundry Collection surface the code uses.
export class ViewCollection extends Map {
  constructor(values = [], keys = null) {
    super();
    values.forEach((value, index) => {
      const key = keys?.[index] ?? value?.id ?? value?._id ?? `__${index}`;
      super.set(String(key), value);
    });
  }
  get contents() { return [...super.values()]; }
  filter(fn) { return this.contents.filter(fn); }
  find(fn) { return this.contents.find(fn); }
  some(fn) { return this.contents.some(fn); }
  every(fn) { return this.contents.every(fn); }
  map(fn) { return this.contents.map(fn); }
  reduce(fn, initial) { return this.contents.reduce(fn, initial); }
  getName(name) { return this.contents.find((value) => value?.name === name); }
  toJSON() { return this.contents; }
  [Symbol.iterator]() { return super.values(); }
}

export function createMissCounter() {
  const counts = {};
  const examples = {};
  return {
    counts,
    examples,
    add(key, who) {
      counts[key] = (counts[key] ?? 0) + 1;
      if (who === undefined || who === null) return;
      const list = (examples[key] ??= []);
      if (list.length < 5 && !list.includes(String(who))) list.push(String(who));
    },
    total() { return Object.values(counts).reduce((sum, value) => sum + value, 0); },
  };
}

function strictProxy(target, kind, getters, misses) {
  if (!misses || !getters?.size) return target;
  return new Proxy(target, {
    get(object, property, receiver) {
      if (typeof property === "string" && getters.has(property) && !(property in object)) misses.add(`${kind}.${property}`, object.name ?? object.id);
      return Reflect.get(object, property, receiver);
    },
  });
}

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// resolvers: { ref(id) -> document|null, item(hash) -> item|null }.
export function revive(value, resolvers = {}) {
  if (Array.isArray(value)) return value.map((entry) => revive(entry, resolvers));
  if (!isPlainObject(value)) return value;
  if (Array.isArray(value.__collection)) {
    return new ViewCollection(value.__collection.map((entry) => revive(entry, resolvers)), Array.isArray(value.__keys) ? value.__keys : null);
  }
  if (typeof value.__item === "string") return resolvers.item?.(value.__item) ?? value;
  if (typeof value.__ref === "string") return resolvers.ref?.(value.__ref) ?? value;
  const out = {};
  for (const [key, entry] of Object.entries(value)) out[key] = revive(entry, resolvers);
  return out;
}

function flagReader(holder) {
  return (scope, key) => {
    const flags = holder.flags?.[scope];
    if (!flags) return undefined;
    if (key in flags) return flags[key];
    return String(key).split(".").reduce((node, part) => node?.[part], flags);
  };
}

function ownedBy(document, user, level) {
  if (user?.isGM) return true;
  const wanted = typeof level === "string" ? OWNER : Number(level ?? OWNER);
  const own = Number(document.ownership?.[user?.id] ?? document.ownership?.default ?? 0);
  // The captured isOwner is the capturing user's: the replay user (game.user) stands in for that user.
  return own >= wanted || (document.isOwner === true && user === globalThis.game?.user);
}

// Deep copies of the item views an actor view lists (hash keys or inline). The table is never mutated.
export function resolveItemViews(itemRefs, table = {}) {
  return (itemRefs ?? []).map((ref) => {
    const source = typeof ref === "string" ? table[ref] : ref;
    return source ? structuredClone(source) : null;
  }).filter(Boolean);
}

// The view FIDELITY's applySpentResources edits: spellcasting entries inline (it reads their slots),
// items left as hash keys (it resolves them through `{ items }`).
export function viewForFidelity(view, table = {}) {
  const copy = structuredClone(view);
  copy.spellcasting = resolveItemViews(view.spellcasting, table);
  return copy;
}

function statisticFromMemo(slug, memo) {
  if (!memo || typeof memo !== "object") return null;
  const mod = Number(memo.mod ?? memo.totalModifier ?? memo.check?.mod ?? memo.value);
  const dcValue = Number(typeof memo.dc === "object" ? memo.dc?.value : memo.dc);
  const statistic = {
    ...memo,
    slug: memo.slug ?? slug,
    label: memo.label ?? slug,
    mod,
    totalModifier: mod,
    check: { ...(isPlainObject(memo.check) ? memo.check : {}), mod },
    dc: { ...(isPlainObject(memo.dc) ? memo.dc : {}), value: Number.isFinite(dcValue) ? dcValue : 10 + mod },
    modifiers: memo.modifiers ?? [],
    breakdown: memo.breakdown ?? "",
  };
  statistic.withRollOptions = () => statistic;
  statistic.extend = () => statistic;
  return statistic;
}

// A token's actor: an inline ActorView (first captures), or one whose big subtrees are { __part: hash } keys
// into the snapshot's shared `actors` table (capture.js splitActorParts), or a whole { __actor: hash }.
// Returns a fresh tree (parts are shared between tokens and fixtures); null when a key is not in the table.
export function resolveActorView(ref, actors = {}) {
  if (!ref || typeof ref !== "object") return null;
  let missing = false;
  const expand = (value) => {
    if (Array.isArray(value)) return value.map(expand);
    if (!isPlainObject(value)) return value;
    const key = typeof value.__part === "string" ? value.__part : typeof value.__actor === "string" ? value.__actor : null;
    if (key !== null) {
      if (!actors || !(key in actors)) {
        missing = true;
        return null;
      }
      return expand(actors[key]);
    }
    return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, expand(entry)]));
  };
  const view = expand(ref);
  return missing ? null : view;
}

// A spellcasting entry's Statistic (an instance property, not a getter, so the item view lacks it):
// memo.entryStatistic[entryId] from captures after 2026-12-16, an inline `statistic`, else the NPC
// entry's stored spelldc (a character's stored spelldc is 0/0 and stays unknown).
function entryStatistic(entry, memo) {
  const captured = memo.entryStatistic?.[entry.id] ?? (isPlainObject(entry.statistic) ? entry.statistic : null);
  if (captured) return statisticFromMemo(captured.slug ?? entry.slug ?? "spell", captured);
  const stored = entry.system?.spelldc;
  if (Number(stored?.dc) > 0) return statisticFromMemo(entry.slug ?? "spell", { mod: Number(stored.value) || 0, dc: Number(stored.dc) });
  return null;
}

const memoByActor = new WeakMap();
export function actorMemo(actor) { return memoByActor.get(actor) ?? null; }

const VIEW_ONLY = new Set(["items", "strikes", "spellcasting", "memo", "system", "class", "conditions"]);

const CONDITION_OPTION = /^self:condition:([a-z0-9-]+)(?::(\d+))?$/;

// ActorPF2e#conditions also holds in-memory conditions a rule grants (prone -> off-guard, grabbed ->
// immobilized, quickened from an aura) that are not owned items. Captures without a `conditions` list
// rebuild those from the `self:condition:<slug>[:<value>]` roll options.
function conditionsFromRollOptions(rollOptions, owned, actor) {
  const values = new Map();
  for (const option of Object.keys(rollOptions ?? {})) {
    const match = CONDITION_OPTION.exec(option);
    if (!match) continue;
    const value = match[2] === undefined ? null : Number(match[2]);
    values.set(match[1], value ?? values.get(match[1]) ?? null);
  }
  const ownedSlugs = new Set(owned.map((condition) => condition.slug ?? condition.system?.slug));
  const memory = [...values].filter(([slug]) => !ownedSlugs.has(slug)).map(([slug, value]) => ({
    id: `in-memory-${slug}`, type: "condition", name: slug, slug, active: true, isInMemory: true, value, actor, parent: actor,
    flags: {}, system: { slug, value: { isValued: value !== null, value } },
  }));
  return [...owned, ...memory];
}

// view: an ActorView. Returns the hydrated actor document.
export function hydrateActor(view, { table = {}, getters = DEFAULT_GETTERS, misses = null, tokensFor = () => [] } = {}) {
  const actorGetters = misses ? new Set(getters.actor ?? []) : null;
  const itemGetters = misses ? new Set(getters.item ?? []) : null;
  const memo = view.memo ?? {};
  const byId = new Map();
  const byHash = new Map();
  const inlineIds = new Set();
  const variants = new Map();
  // {__item: hash} resolves to the listed item with that hash. A hash the actor does not list but whose id it
  // owns is a different in-memory copy of that item: a combination weapon's melee usage (altUsages) is a clone
  // with meleeUsage applied, same id, different data. It becomes its own item linked to the actor, never the
  // listed one. Only when FIDELITY replaced the listed item by an inline edit does the id stand in for the hash.
  const resolvers = {
    ref: (id) => byId.get(String(id)) ?? null,
    item: (hash) => {
      if (byHash.has(hash)) return byHash.get(hash);
      const source = table[hash];
      if (!source) return null;
      const id = source.id === undefined || source.id === null ? null : String(source.id);
      if (id && inlineIds.has(id) && byId.has(id)) return byId.get(id);
      if (!variants.has(hash)) {
        const variant = id && byId.has(id) ? linkItem(structuredClone(source)) : structuredClone(source);
        variants.set(hash, variant);
        reviveItemFields(variant);
      }
      return variants.get(hash);
    },
  };

  const base = { id: view.id, _id: view.id, name: view.name, type: view.type };
  const actor = strictProxy(base, "actor", actorGetters, misses);
  byId.set(String(view.id), actor);

  function linkItem(itemView) {
    const plain = { ...itemView, system: itemView.system ?? {} };
    plain.id ??= plain._id;
    plain._id ??= plain.id;
    plain.slug ??= plain.system?.slug ?? null;
    plain.flags ??= {};
    plain.actor = actor;
    plain.parent = actor;
    plain.getFlag = flagReader(plain);
    plain.isOfType = (...types) => types.includes(plain.type) || (types.includes("physical") && "quantity" in (plain.system ?? {}));
    plain.testUserPermission = (user, level) => ownedBy(base, user, level);
    return strictProxy(plain, "item", itemGetters, misses);
  }

  const items = (view.items ?? []).map((ref) => {
    const source = typeof ref === "string" ? table[ref] : ref;
    if (!source) return null;
    const item = linkItem(structuredClone(source));
    if (item.id) byId.set(String(item.id), item);
    if (typeof ref === "string") byHash.set(ref, item);
    else if (item.id) inlineIds.add(String(item.id));
    return item;
  }).filter(Boolean);
  // Item fields captured as references (a weapon's ammo, a spell's entry) now that every item exists.
  function reviveItemFields(item) {
    for (const [key, value] of Object.entries(item)) {
      if (key === "system" || key === "actor" || key === "parent") continue;
      if (isPlainObject(value) || Array.isArray(value)) item[key] = revive(value, resolvers);
    }
  }
  for (const item of items) reviveItemFields(item);

  // Spellcasting entries: the inline entry (its slots, which FIDELITY edits) wins over the listed item's fields.
  const entries = resolveItemViews(view.spellcasting, table).map((entryView) => {
    const revived = revive(entryView, resolvers);
    const listed = byId.get(String(revived.id)) ?? null;
    const target = listed ?? strictProxy({ type: "spellcastingEntry", flags: {}, system: {}, actor, parent: actor }, "item", itemGetters, misses);
    for (const [key, value] of Object.entries(revived)) target[key] = value;
    target.system = structuredClone(entryView.system ?? listed?.system ?? {});
    target.statistic = entryStatistic(target, memo);
    target.canCast = (spell, options = {}) => {
      const keys = [`${target.id}|${options?.origin?.id}`, `${target.id}|${spell?.id ?? spell?._id}`];
      for (const key of keys) if (key in (memo.canCast ?? {})) return memo.canCast[key] === true;
      misses?.add("memo.canCast");
      return false;
    };
    if (!listed && target.id) byId.set(String(target.id), target);
    return target;
  });

  // SpellPF2e#spellcasting: the entry the spell sits in (system.location.value). Not a captured getter, and
  // the roll preflight reads its statistic through it for a spell carried by a composite (Stride Away -> spell).
  const entryById = new Map(entries.map((entry) => [String(entry.id), entry]));
  for (const item of [...items, ...variants.values()]) {
    if (item.type !== "spell" || item.spellcasting !== undefined) continue;
    const entry = entryById.get(String(item.system?.location?.value ?? "")) ?? null;
    if (entry) item.spellcasting = entry;
  }
  const allItems = [...items, ...entries.filter((entry) => !items.includes(entry))];
  const itemTypes = {};
  for (const item of allItems) (itemTypes[item.type] ??= []).push(item);
  for (const type of ["condition", "effect", "spell", "spellcastingEntry", "weapon", "shield", "armor", "consumable", "feat", "action", "equipment", "lore", "melee"]) itemTypes[type] ??= [];

  const strikes = (view.strikes ?? []).map((strike) => revive(strike, resolvers));
  const conditions = Array.isArray(view.conditions)
    ? view.conditions.map((ref) => {
      const owned = typeof ref === "string" ? byHash.get(ref) : byId.get(String(ref?.id));
      if (owned) return owned;
      const source = typeof ref === "string" ? table[ref] : ref;
      return source ? linkItem(structuredClone(source)) : null;
    }).filter(Boolean)
    : conditionsFromRollOptions(view.rollOptions?.all, itemTypes.condition, actor);

  // Captured fields and flattened PF2e getters (conditions, skills, saves, ...), refs resolved.
  for (const [key, value] of Object.entries(view)) {
    if (VIEW_ONLY.has(key)) continue;
    base[key] = revive(value, resolvers);
  }
  const system = structuredClone(view.system ?? {});
  if (view.strikes) system.actions = strikes;
  Object.assign(base, {
    flags: base.flags ?? {},
    ownership: base.ownership ?? { default: 0 },
    system,
    items: new ViewCollection(items),
    itemTypes,
    conditions: new ViewCollection(conditions),
    spellcasting: new ViewCollection(entries),
    synthetics: { tokenMarks: revive(memo.tokenMarks ?? { __collection: [] }, resolvers), toggles: revive(memo.toggles ?? null, resolvers) },
    getFlag: flagReader(base),
    isOfType: (...types) => types.includes(base.type) || (types.includes("creature") && ["character", "npc", "familiar"].includes(base.type)),
    testUserPermission: (user, level) => ownedBy(base, user, level),
    hasCondition: (slug) => conditions.some((condition) => condition.active !== false && (condition.slug ?? condition.system?.slug) === slug),
    getActiveTokens: () => tokensFor(actor),
    getStatistic: (slug) => {
      const entry = memo.getStatistic?.[slug];
      if (entry === undefined) {
        misses?.add(`memo.getStatistic:${slug}`);
        return null;
      }
      return statisticFromMemo(slug, entry);
    },
    getReach: ({ action = "interact", weapon = null } = {}) => {
      const reach = memo.getReach ?? {};
      const weaponId = weapon?.id ?? weapon?._id;
      const value = (weaponId ? reach.byWeapon?.[weaponId] ?? reach[`${action}|${weaponId}`] : undefined) ?? reach[action] ?? reach.attack ?? reach.interact;
      if (value === undefined || value === null) misses?.add("memo.getReach");
      return Number(value ?? 5);
    },
    getRollOptions: (domains = ["all"]) => {
      const key = [].concat(domains).join(",");
      if (memo.rollOptionsByDomains && key in memo.rollOptionsByDomains) return [...memo.rollOptionsByDomains[key]];
      if (Array.isArray(memo.rollOptions)) return [...memo.rollOptions];
      if (memo.rollOptions && key in memo.rollOptions) return [...memo.rollOptions[key]];
      misses?.add("memo.rollOptions");
      return [];
    },
  });
  // class: an item id, or { __item: hash | __ref: itemId, name, slug }.
  const classRef = view.class;
  if (classRef !== undefined && classRef !== null) {
    const byHash = typeof classRef?.__item === "string" ? resolvers.item(classRef.__item) : null;
    const classId = typeof classRef === "string" ? classRef : classRef.__ref;
    base.class = byHash ?? (classId ? resolvers.ref(classId) : null) ?? revive(classRef, resolvers);
  }
  if (base.level === undefined && view.system?.details?.level?.value !== undefined) base.level = view.system.details.level.value;
  memoByActor.set(actor, memo);
  return actor;
}
