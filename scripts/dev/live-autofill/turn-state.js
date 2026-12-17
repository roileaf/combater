// What a player sees at the start of a turn: their own sheet, the board and the foes, read straight
// from PF2e and the canvas. Nothing here comes from Combater's candidates or scores, so a decision
// made from it is blind to the plan.

const strip = (html, max = 260) => String(html ?? "")
  .replace(/@\w+\[[^\]]*\]\{([^}]*)\}/g, "$1")
  .replace(/@\w+\[([^\]]*)\]/g, "$1")
  .replace(/<[^>]+>/g, " ")
  .replace(/\s+/g, " ")
  .trim()
  .slice(0, max);

const safe = (fn, fallback = null) => {
  try { return fn(); } catch { return fallback; }
};

function costText(item) {
  const type = item.system?.actionType?.value;
  if (type === "reaction") return "reaction";
  if (type === "free") return "free";
  const value = item.system?.actions?.value;
  return value ? `${value}` : null;
}

function conditions(actor) {
  return actor.itemTypes.condition.map((condition) => condition.value ? `${condition.slug} ${condition.value}` : condition.slug);
}

function effects(actor) {
  return actor.itemTypes.effect.map((effect) => effect.name);
}

function gridPos(doc) {
  const size = canvas.grid.size;
  return [Math.round(doc.x / size), Math.round(doc.y / size)];
}

// A Large or bigger creature fills several squares: [first column, first row] to [last, last].
function occupies(doc) {
  const width = Math.max(1, Math.round(Number(doc.width) || 1));
  const height = Math.max(1, Math.round(Number(doc.height) || 1));
  if (width === 1 && height === 1) return undefined;
  const [x, y] = gridPos(doc);
  return `[${x},${y}] to [${x + width - 1},${y + height - 1}]`;
}

function distance(fromDoc, toDoc) {
  const from = fromDoc.object;
  const to = toDoc.object;
  const measured = safe(() => from?.distanceTo?.(to));
  if (Number.isFinite(measured)) return measured;
  const size = canvas.grid.size;
  const dx = Math.abs(fromDoc.x - toDoc.x) / size;
  const dy = Math.abs(fromDoc.y - toDoc.y) / size;
  return (Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2)) * 5;
}

function strikes(actor) {
  return (actor.system.actions ?? []).filter((strike) => strike.ready !== false).map((strike) => {
    const item = strike.item;
    const damage = item?.system?.damage;
    const dice = Math.max(Number(damage?.dice) || 1, 1 + (Number(item?.system?.runes?.striking) || 0));
    return {
      name: strike.label,
      attack: strike.variants?.map((variant) => variant.label).join(" / "),
      damage: damage ? `${dice}${damage.die ?? ""} ${damage.damageType ?? ""}`.trim() : null,
      traits: (strike.traits ?? []).map((trait) => trait.name ?? trait).slice(0, 10),
      range: item?.system?.range ?? null,
      reload: item?.system?.reload?.value ?? null,
      ...(strike.ammunition?.requiresReload === true && Array.isArray(strike.ammunition?.loaded)
        ? { loaded: strike.ammunition.loaded.some((round) => Number(round?.quantity ?? 1) > 0) } : {}),
      held: item?.system?.equipped?.carryType ?? null,
      hands: item?.system?.equipped?.handsHeld ?? null,
    };
  });
}

function activities(actor) {
  return actor.items.filter((item) => ["action", "feat"].includes(item.type) && costText(item))
    .map((item) => ({
      name: item.name,
      cost: costText(item),
      traits: (item.system?.traits?.value ?? []).slice(0, 8),
      frequency: item.system?.frequency ? `${item.system.frequency.max}/${item.system.frequency.per} (${item.system.frequency.value ?? item.system.frequency.max} left)` : null,
      text: strip(item.system?.description?.value, 320),
    }));
}

function spellcasting(actor) {
  return (actor.spellcasting?.contents ?? []).filter((entry) => entry.statistic).map((entry) => {
    const slots = {};
    for (const [key, slot] of Object.entries(entry.system?.slots ?? {})) {
      if (Number(slot?.max) > 0) slots[key.replace("slot", "rank ")] = `${slot.value}/${slot.max}`;
    }
    const spells = (entry.spells?.contents ?? []).map((spell) => ({
      name: spell.name,
      rank: spell.isCantrip ? "cantrip" : spell.rank,
      focus: spell.isFocusSpell || undefined,
      cost: spell.system?.time?.value,
      range: spell.system?.range?.value || undefined,
      area: spell.system?.area ? `${spell.system.area.value}-ft ${spell.system.area.type}` : undefined,
      save: spell.system?.defense?.save?.statistic ? `${spell.system.defense.save.basic ? "basic " : ""}${spell.system.defense.save.statistic}` : undefined,
      attack: (spell.system?.traits?.value ?? []).includes("attack") || undefined,
      text: strip(spell.system?.description?.value, 200),
    }));
    // A prepared caster: which spell sits in each slot, and whether it's been cast.
    const prepared = entry.isPrepared ? Object.entries(entry.system?.slots ?? {}).flatMap(([key, slot]) =>
      (slot?.prepared ?? []).filter((prep) => prep?.id).map((prep) => `${key.replace("slot", "r")}: ${entry.spells?.get(prep.id)?.name ?? "?"}${prep.expended ? " (cast)" : ""}`)) : undefined;
    return {
      name: entry.name,
      tradition: entry.tradition,
      type: entry.system?.prepared?.value,
      dc: entry.statistic?.dc?.value,
      attack: entry.statistic?.check?.mod,
      slots,
      prepared,
      spells,
    };
  });
}

function consumables(actor) {
  return actor.itemTypes.consumable.concat(actor.itemTypes.weapon.filter((weapon) => (weapon.system?.traits?.value ?? []).includes("bomb")))
    .map((item) => ({
      name: item.name,
      quantity: item.quantity,
      carried: item.system?.equipped?.carryType,
      uses: item.system?.uses?.max ? `${item.system.uses.value}/${item.system.uses.max}` : undefined,
      spell: item.embeddedSpell ? `${item.embeddedSpell.name} rank ${item.embeddedSpell.rank}` : undefined,
      text: strip(item.system?.description?.value, 160),
    }));
}

function creatureSummary(doc, self) {
  const actor = doc.actor;
  const attributes = actor.system.attributes;
  const summary = {
    name: doc.name,
    level: actor.level,
    hp: `${attributes.hp.value}/${attributes.hp.max}`,
    ac: attributes.ac?.value,
    distance: distance(self, doc),
    position: gridPos(doc),
    occupies: occupies(doc),
    size: actor.size,
    conditions: conditions(actor),
    effects: effects(actor).slice(0, 8),
  };
  if (actor.type === "character") {
    summary.class = actor.class?.name;
    return summary;
  }
  summary.saves = Object.fromEntries(Object.entries(actor.saves ?? {}).map(([key, save]) => [key, save.mod]));
  summary.perception = actor.perception?.mod;
  summary.speed = safe(() => actor.system.movement?.speeds?.land?.value ?? attributes.speed?.total);
  summary.otherSpeeds = safe(() => (attributes.speed?.otherSpeeds ?? []).map((speed) => `${speed.type} ${speed.total ?? speed.value}`));
  summary.traits = (actor.system.traits?.value ?? []).slice(0, 8);
  summary.immunities = (attributes.immunities ?? []).map((entry) => entry.type);
  summary.weaknesses = (attributes.weaknesses ?? []).map((entry) => `${entry.type} ${entry.value}`);
  summary.resistances = (attributes.resistances ?? []).map((entry) => `${entry.type} ${entry.value}`);
  summary.attacks = (actor.system.actions ?? []).map((strike) => `${strike.label} ${strike.variants?.[0]?.label ?? ""} (${(strike.traits ?? []).map((trait) => trait.name ?? trait).filter((name) => /reach|range|agile/.test(name)).join(", ")})`).slice(0, 5);
  summary.abilities = actor.items.filter((item) => item.type === "action").map((item) => `${item.name}${costText(item) ? ` [${costText(item)}]` : ""}`).slice(0, 12);
  summary.spells = actor.itemTypes.spell.length ? actor.itemTypes.spell.map((spell) => spell.name).slice(0, 10) : undefined;
  return summary;
}

// What a player at the table knows about a foe: what they can see (size, conditions, the health
// bar, the HP left once they've wounded it) plus what the party has learned (the planner's own
// player view, Intel-gated). Unknown stats are left out, not guessed.
function knownFoeSummary(doc, self, entity) {
  const actor = doc.actor;
  const hpPercent = Number(entity?.hpPercent ?? 1);
  const known = (value) => value !== null && value !== undefined
    && !(Array.isArray(value) && !value.length) && !(typeof value === "object" && !Array.isArray(value) && !Object.values(value).some((v) => v !== null && v !== undefined));
  const summary = {
    name: doc.name,
    health: Number.isFinite(Number(entity?.hpValue)) ? `${entity.hpValue} HP left (${Math.round(hpPercent * 100)}%)` : `${Math.round(hpPercent * 100)}% (unhurt or HP unknown)`,
    distance: distance(self, doc),
    position: gridPos(doc),
    occupies: occupies(doc),
    size: actor.size,
    reachSeen: entity?.meleeReach ?? 5,
    conditions: conditions(actor),
  };
  for (const key of ["ac", "saves", "perception", "traits", "weaknesses", "resistances", "immunities"]) {
    if (known(entity?.[key])) summary[key] = entity[key];
  }
  const strikes = entity?.intelLedger?.strikes;
  if (strikes === true || (Array.isArray(strikes) && strikes.length)) summary.knownStrikes = strikes === true ? "all" : strikes;
  if (entity?.intelLedger?.identity === true) summary.level = actor.level;
  summary.note = "Only what your character can see or has learned; anything not listed is unknown.";
  return summary;
}

// An NPC's stat block beyond its actions: traits, defenses and passive abilities (auras,
// regeneration, Attack of Opportunity) that have no action cost.
function npcExtras(actor) {
  const attributes = actor.system.attributes;
  return {
    creature: true,
    traits: (actor.system.traits?.value ?? []).slice(0, 10),
    otherSpeeds: safe(() => (attributes.speed?.otherSpeeds ?? []).map((speed) => `${speed.type} ${speed.total ?? speed.value}`)),
    immunities: (attributes.immunities ?? []).map((entry) => entry.type),
    weaknesses: (attributes.weaknesses ?? []).map((entry) => `${entry.type} ${entry.value}`),
    resistances: (attributes.resistances ?? []).map((entry) => `${entry.type} ${entry.value}`),
    passives: actor.items.filter((item) => item.type === "action" && !costText(item))
      .map((item) => ({ name: item.name, text: strip(item.system?.description?.value, 240) })),
  };
}

// Everything the fixture replay needs to put the board back: every token's square, HP, conditions
// and effects (by compendium source), and the acting creature's spent resources.
const RESOURCE_TYPES = new Set(["spellcastingEntry", "spell", "consumable", "weapon", "action", "feat"]);
function itemResources(item) {
  const system = item.system ?? {};
  const kept = {};
  for (const key of ["slots", "location", "uses", "quantity", "equipped", "frequency", "ammo", "loaded"]) {
    if (system[key] !== undefined) kept[key] = foundry.utils.deepClone(system[key]);
  }
  return Object.keys(kept).length ? { _id: item.id, system: kept } : null;
}
function restoreRecord(actor) {
  return {
    tokens: canvas.scene.tokens.contents.filter((doc) => doc.actor).map((doc) => {
      const hpData = doc.actor.system.attributes?.hp ?? {};
      return {
        name: doc.name, actorId: doc.actor.id, x: gridPos(doc)[0], y: gridPos(doc)[1],
        hp: Number(hpData.value) || 0, tempHp: Number(hpData.temp) || 0,
        conditions: doc.actor.itemTypes.condition.map((condition) => ({ slug: condition.slug, value: condition.value ?? null })),
        effects: doc.actor.itemTypes.effect.map((effect) => effect.sourceId ?? effect.flags?.core?.sourceId ?? `name:${effect.name}`),
      };
    }),
    actor: { items: actor.items.filter((item) => RESOURCE_TYPES.has(item.type)).map(itemResources).filter(Boolean) },
  };
}

export function readTurnState(actor, combatant, combat, walls = [], context = null) {
  const self = combatant.token;
  const attributes = actor.system.attributes;
  // Allies at 0 HP stay listed (dying is what a player sees first); dead foes drop out.
  const others = canvas.scene.tokens.contents.filter((doc) => doc.id !== self.id && doc.actor
    && (Number(doc.actor.system.attributes?.hp?.value) > 0 || doc.disposition === self.disposition));
  return {
    round: combat.round,
    grid: "5-ft squares, [column, row]; a creature's position is its top-left square, and `occupies` lists the squares a Large or bigger creature fills (measure reach from the nearest of them); walls block movement and line of sight",
    walls,
    me: {
      name: self.name,
      class: actor.class?.name,
      subclass: actor.getFlag?.("pf2e-combater", "classSweep")?.subclass,
      level: actor.level,
      hp: `${attributes.hp.value}/${attributes.hp.max}${attributes.hp.temp ? ` +${attributes.hp.temp} temp` : ""}`,
      ac: attributes.ac?.value,
      speed: safe(() => actor.system.movement?.speeds?.land?.value ?? attributes.speed?.total),
      perception: actor.perception?.mod,
      saves: Object.fromEntries(Object.entries(actor.saves ?? {}).map(([key, save]) => [key, save.mod])),
      skills: Object.fromEntries(Object.entries(actor.skills ?? {}).filter(([, skill]) => skill.rank > 0).map(([key, skill]) => [key, skill.mod])),
      position: gridPos(self),
      occupies: occupies(self),
      heroPoints: actor.system.resources?.heroPoints?.value,
      focusPoints: actor.system.resources?.focus ? `${actor.system.resources.focus.value}/${actor.system.resources.focus.max}` : undefined,
      conditions: conditions(actor),
      effects: effects(actor),
      shield: actor.heldShield ? `${actor.heldShield.name} (hardness ${actor.heldShield.hardness}, HP ${actor.heldShield.hitPoints?.value}/${actor.heldShield.hitPoints?.max})` : null,
      strikes: strikes(actor),
      activities: activities(actor),
      spellcasting: spellcasting(actor),
      consumables: consumables(actor),
      ...(actor.type === "npc" ? npcExtras(actor) : {}),
    },
    allies: others.filter((doc) => doc.disposition === self.disposition).map((doc) => creatureSummary(doc, self)),
    enemies: others.filter((doc) => doc.disposition !== self.disposition).map((doc) => {
      // The GM running an NPC knows the PCs' sheets.
      if (!context || actor.type === "npc") return creatureSummary(doc, self);
      const pool = context.battlefield?.enemies ?? context.enemies ?? [];
      const entity = pool.find((entry) => entry?.id === doc.id) ?? null;
      return knownFoeSummary(doc, self, entity);
    }),
    restore: restoreRecord(actor),
  };
}
