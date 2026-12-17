// Dev-only: turns the class sweep's journal into the numbers behind the written summary.
//   const r = await import("/modules/pf2e-combater/scripts/dev/class-sweep/report.js");
//   r.sweepReport("Combater Class Sweep (feats)")
function records(journalName) {
  const book = game.journal.getName(journalName);
  return (book?.pages.contents ?? []).map((page) => {
    try { return JSON.parse(new DOMParser().parseFromString(page.text.content, "text/html").documentElement.textContent); } catch { return null; }
  }).filter(Boolean);
}

const actionsOf = (plan) => String(plan ?? "").split(" | ").map((part) => part.split("→")[0].split(" -> ").pop().trim()).filter(Boolean);

// The built character behind a party member, for its spells and feats.
function sweepActor(journalName, name) {
  return game.actors.find((actor) => actor.name === name && actor.folder?.name === journalName) ?? null;
}

// Active feats (actions, reactions, free actions) a character owns vs. the ones its plans used,
// and the slot spells casters cast vs. cantrips.
export function usageReport(journalName = "Combater Class Sweep (feats)") {
  const all = records(journalName);
  const feats = {};
  const casting = {};
  for (const record of all) {
    for (const member of record.party) {
      const actor = sweepActor(journalName, member.name);
      if (!actor) continue;
      const turns = record.log.filter((entry) => entry.name === member.name && !entry.skipped);
      const used = new Set(turns.flatMap((turn) => actionsOf(turn.plan)));
      const stepText = turns.flatMap((turn) => turn.steps ?? []).join(" ;; ");
      for (const feat of actor.itemTypes.feat) {
        const type = feat.system?.actionType?.value;
        if (!["action", "reaction", "free"].includes(type) || feat.system?.category === "classfeature") continue;
        const key = `${member.cls}: ${feat.name} (${type})`;
        const row = feats[key] ??= { owned: 0, used: 0 };
        row.owned += 1;
        if (used.has(feat.name) || stepText.includes(feat.name)) row.used += 1;
      }
      const spells = actor.itemTypes.spell;
      if (!spells.length) continue;
      const row = casting[`${member.cls} L${record.level}`] ??= { turns: 0, cantrip: 0, slot: 0, focus: 0, slotByGap: {}, scroll: 0, wand: 0 };
      row.turns += turns.length;
      const top = Math.ceil(record.level / 2);
      for (const action of turns.flatMap((turn) => actionsOf(turn.plan))) {
        if (/^Scroll of/.test(action)) { row.scroll += 1; continue; }
        if (/^Wand of/.test(action)) { row.wand += 1; continue; }
        const base = action.split(" — ")[0].replace(/ \(.*\)$/, "");
        const spell = spells.find((item) => item.name === base);
        if (!spell) continue;
        if (spell.isFocusSpell) row.focus += 1;
        else if (spell.isCantrip) row.cantrip += 1;
        else {
          row.slot += 1;
          const gap = `top-${top - spell.rank}`;
          row.slotByGap[gap] = (row.slotByGap[gap] ?? 0) + 1;
        }
      }
    }
  }
  const featRows = Object.entries(feats).map(([key, row]) => ({ key, ...row, rate: Math.round((row.used / row.owned) * 100) }));
  return {
    neverUsed: featRows.filter((row) => row.used === 0 && row.owned >= 4).sort((left, right) => right.owned - left.owned).slice(0, 80),
    mostUsed: featRows.filter((row) => row.used > 0).sort((left, right) => right.used - left.used).slice(0, 40),
    casting,
  };
}

// Same party, same enemies: damage per turn with and without feats/gear, per class at level 5.
export function compareRuns(withName = "Combater Class Sweep (feats)", baseName = "Combater Class Sweep") {
  const sum = (name) => {
    const out = {};
    for (const record of records(name)) {
      for (const member of record.party) {
        const stats = record.characters[member.name];
        if (!stats) continue;
        const row = out[`${member.cls} L${record.level}`] ??= { turns: 0, damage: 0, taken: 0 };
        row.turns += stats.turns;
        row.damage += stats.damage;
        row.taken += stats.taken ?? 0;
      }
    }
    return out;
  };
  const after = sum(withName);
  const before = sum(baseName);
  return Object.keys(after).filter((key) => before[key]).sort().map((key) => ({
    key,
    before: Math.round((before[key].damage / Math.max(1, before[key].turns)) * 10) / 10,
    after: Math.round((after[key].damage / Math.max(1, after[key].turns)) * 10) / 10,
  }));
}

export function sweepReport(journalName = "Combater Class Sweep (feats)") {
  const all = records(journalName);
  const byClass = {};
  const patterns = {
    alchemistBombThrows: 0, alchemistTurns: 0, alchemistQuickAlchemy: 0,
    reloadStalls: [], barbarianFights: 0, barbarianFightsWithRage: 0,
    casterTurns: 0, castsByRankGap: {}, scrollUses: 0, wandUses: 0, elixirUses: 0, potionUses: 0, vialUses: 0,
    scrollOwnerTurns: 0, focusCasts: 0, featActions: {}, prompts: {}, timeouts: [], errors: [], unsimulated: 0,
    singleActionTurnsWithFullBudget: [], idleTurns: [], slowPlans: [],
  };
  const fights = { total: all.length, byGroup: {}, winners: {} };
  for (const record of all) {
    fights.byGroup[record.group] = (fights.byGroup[record.group] ?? 0) + 1;
    fights.winners[record.winner] = (fights.winners[record.winner] ?? 0) + 1;
    for (const prompt of record.prompts ?? []) patterns.prompts[prompt] = (patterns.prompts[prompt] ?? 0) + 1;
    for (const member of record.party) {
      const turns = record.log.filter((entry) => entry.name === member.name && !entry.skipped);
      const cls = member.cls;
      const row = byClass[`${cls} L${record.level}`] ??= { cls, level: record.level, builds: new Set(), turns: 0, damage: 0, unspent: 0, idle: 0, actions: {}, planMs: 0, maxPlanMs: 0 };
      row.builds.add(member.name);
      const stats = record.characters[member.name] ?? {};
      row.turns += turns.length;
      row.damage += stats.damage ?? 0;
      row.unspent += stats.unspent ?? 0;
      row.idle += stats.idle ?? 0;
      row.maxPlanMs = Math.max(row.maxPlanMs, stats.maxPlanMs ?? 0);
      row.planMs += (stats.avgPlanMs ?? 0) * turns.length;
      const feats = (member.feats ?? []).map((entry) => entry.split(": ").slice(1).join(": "));
      const spellItems = member.spellItems ?? [];
      if (spellItems.some((name) => /^Scroll/.test(name))) patterns.scrollOwnerTurns += turns.length;
      let raged = false;
      for (const turn of turns) {
        const actions = actionsOf(turn.plan);
        for (const action of actions) {
          row.actions[action] = (row.actions[action] ?? 0) + 1;
          if (feats.includes(action)) patterns.featActions[`${cls}: ${action}`] = (patterns.featActions[`${cls}: ${action}`] ?? 0) + 1;
          if (/^Scroll of/.test(action)) patterns.scrollUses += 1;
          if (/^Wand of/.test(action)) patterns.wandUses += 1;
          if (/Elixir of Life/.test(action)) patterns.elixirUses += 1;
          if (/Healing Potion/.test(action)) patterns.potionUses += 1;
          if (/Frost Vial/.test(action)) patterns.vialUses += 1;
          if ((member.focus ?? []).includes(action)) patterns.focusCasts += 1;
        }
        if (cls === "alchemist") {
          patterns.alchemistTurns += 1;
          patterns.alchemistBombThrows += actions.filter((action) => /Alchemist's Fire|Bomb/.test(action)).length;
          patterns.alchemistQuickAlchemy += actions.filter((action) => /Quick Alchemy/.test(action)).length;
        }
        if (cls === "barbarian" && actions.includes("Rage")) raged = true;
        if ((turn.budget ?? 3) >= 3 && (turn.cost ?? 0) <= 1 && turn.steps?.length) patterns.singleActionTurnsWithFullBudget.push(`L${record.level} ${record.group} R${turn.round} ${member.name}: ${turn.plan} || alt: ${(turn.alternatives ?? [])[0] ?? "-"}`);
        if (!turn.steps?.length || Number(turn.score) <= 0) patterns.idleTurns.push(`L${record.level} ${record.group} R${turn.round} ${member.name}: ${turn.plan || "(nothing)"}`);
        if ((turn.planMs ?? 0) > 1500) patterns.slowPlans.push(`${member.name} ${turn.planMs}ms`);
        for (const step of turn.steps ?? []) {
          if (/roll timed out/.test(step)) patterns.reloadStalls.push(`L${record.level} ${member.name}: ${turn.plan}`);
          else if (/timed out/.test(step)) patterns.timeouts.push(`L${record.level} ${member.name}: ${String(step).slice(0, 120)}`);
          if (/ERROR/.test(step)) patterns.errors.push(`L${record.level} ${member.name}: ${String(step).slice(0, 160)}`);
          if (/not simulated/.test(step)) patterns.unsimulated += 1;
        }
        // Casters: which slot ranks they spend, relative to their top rank.
        const top = Math.ceil(record.level / 2);
        for (const step of turn.steps ?? []) {
          const rank = Number(String(step).match(/\(rank (\d+)/)?.[1]);
          if (rank && /cast|DC/.test(step) && !/Scroll|Wand/.test(step)) {
            patterns.casterTurns += 1;
            const gap = `top-${top - rank}`;
            patterns.castsByRankGap[gap] = (patterns.castsByRankGap[gap] ?? 0) + 1;
          }
        }
      }
      if (cls === "barbarian") { patterns.barbarianFights += 1; if (raged) patterns.barbarianFightsWithRage += 1; }
    }
  }
  const classes = Object.values(byClass).map((row) => ({
    key: `${row.cls} L${row.level}`, builds: row.builds.size, turns: row.turns,
    dmgPerTurn: Math.round((row.damage / Math.max(1, row.turns)) * 10) / 10,
    unspentPerTurn: Math.round((row.unspent / Math.max(1, row.turns)) * 100) / 100,
    idle: row.idle, avgPlanMs: Math.round(row.planMs / Math.max(1, row.turns)), maxPlanMs: row.maxPlanMs,
    top: Object.entries(row.actions).sort((left, right) => right[1] - left[1]).slice(0, 6).map(([name, count]) => `${name}×${count}`).join(", "),
  })).sort((left, right) => left.key.localeCompare(right.key));
  const trim = (list, n = 15) => ({ count: list.length, sample: list.slice(0, n) });
  return {
    fights, classes,
    patterns: {
      ...patterns,
      reloadStalls: trim(patterns.reloadStalls), timeouts: trim(patterns.timeouts), errors: trim(patterns.errors),
      singleActionTurnsWithFullBudget: trim(patterns.singleActionTurnsWithFullBudget, 25), idleTurns: trim(patterns.idleTurns, 20), slowPlans: trim(patterns.slowPlans),
      featActions: Object.entries(patterns.featActions).sort((left, right) => right[1] - left[1]).slice(0, 60),
    },
  };
}
