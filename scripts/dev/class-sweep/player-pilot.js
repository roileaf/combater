// Blind player test: run fights with turn snapshots for the builds under test, keep the state each
// one saw and the plan Combater gave it. A player's decision is made later from the state alone and
// compared with the plan. Same seeds, same fights: the run is reproducible.
import { buildCharacter, classRoster, ENEMY_GROUPS, runFight } from "./sweep.js";

const GROUP_ORDER = ["boss", "horde", "casters", "mixed"];

async function resetParty(actor, items) {
  await actor.update({ "system.attributes.hp.value": actor.hitPoints.max, "system.attributes.hp.temp": 0, "system.resources.focus.value": actor.system.resources?.focus?.max ?? 0 });
  for (const condition of actor.itemTypes.condition) await condition.delete().catch(() => null);
  for (const effect of actor.itemTypes.effect) await effect.delete().catch(() => null);
  if (!items) return;
  const kept = items.filter((item) => item.type !== "condition" && item.type !== "effect");
  const present = kept.filter((item) => actor.items.has(item._id));
  const missing = kept.filter((item) => !actor.items.has(item._id));
  if (present.length) await actor.updateEmbeddedDocuments("Item", present.map((item) => ({ _id: item._id, system: item.system })), { render: false }).catch(() => null);
  if (missing.length) await actor.createEmbeddedDocuments("Item", missing, { keepId: true, render: false }).catch(() => null);
}

// classes: class slugs under test; parties of four, the last topped up with fillers not scored.
// subclassPick: { classSlug: subclassName } tests only that subclass of the class (others: all).
export async function runPlayerPilot({ classes = ["fighter", "cleric", "gunslinger"], levels = [1, 3, 5, 7, 9, 11, 13, 15, 17, 19], maxRounds = 3, fillers = ["fighter", "cleric"], npcs = false, subclassPick = null } = {}) {
  const state = { started: new Date().toISOString(), turns: [], fights: [], errors: [], timing: [], done: false };
  globalThis.__playerPilot = state;
  const roster = await classRoster();
  const pickFor = (entry) => {
    const wanted = subclassPick?.[entry.slug];
    if (wanted === undefined) return entry.subclasses;
    const match = entry.subclasses.filter((subclass) => subclass === wanted);
    return match.length ? match : entry.subclasses.slice(0, 1);
  };
  const tested = roster.filter((entry) => classes.includes(entry.slug))
    .flatMap((entry) => pickFor(entry).map((subclass) => ({ entry, subclass })));
  const fillerBuilds = fillers.map((slug) => roster.find((entry) => entry.slug === slug)).filter(Boolean)
    .map((entry) => ({ entry, subclass: entry.subclasses[0] }));
  for (const [levelIndex, level] of levels.entries()) {
    for (let start = 0, fight = 0; start < tested.length; start += 4, fight += 1) {
      if (globalThis.__playerPilotStop) { state.stopped = true; return state; }
      const chunk = tested.slice(start, start + 4);
      const scored = [];
      const party = [];
      for (const build of [...chunk, ...fillerBuilds].slice(0, 4)) {
        try {
          const actor = await buildCharacter(build.entry, build.subclass, level);
          if (party.some((member) => member.id === actor.id)) continue;
          party.push(actor);
          if (chunk.includes(build)) scored.push(actor.name);
        } catch (error) {
          state.errors.push({ level, cls: build.entry.slug, subclass: build.subclass, error: String(error?.message ?? error) });
        }
      }
      if (!party.length) continue;
      const groupKey = GROUP_ORDER[(levelIndex + fight) % GROUP_ORDER.length];
      const seed = 1000 + level * 10 + fight;
      const items = new Map(party.map((actor) => [actor.id, actor.toObject().items]));
      // npcs: score the enemies' turns (a GM's decisions) instead of the party's.
      globalThis.__playerSnapshotFor = npcs ? null : new Set(scored);
      globalThis.__npcSnapshot = npcs;
      const fightName = `L${level} ${groupKey} ${party.map((actor) => actor.name).join(", ")}`;
      try {
        const record = await runFight(party, groupKey, level, seed, { maxRounds });
        state.fights.push({ name: fightName, winner: record.winner, rounds: record.rounds, seconds: record.seconds });
        for (const entry of record.log) {
          if (Number.isFinite(entry.planMs)) state.timing.push({ side: entry.side, planMs: entry.planMs, statesExpanded: entry.statesExpanded ?? null });
          if (!entry.state) continue;
          state.turns.push({
            id: `L${level}-${groupKey}-${entry.name}-r${entry.round}`.replace(/\s+/g, "_"),
            level, group: groupKey, groupTitle: ENEMY_GROUPS[groupKey].title, seed,
            name: entry.name, round: entry.round,
            state: entry.state,
            plan: entry.plan, score: entry.score, cost: entry.cost, budget: entry.budget,
            alternatives: entry.alternatives, steps: entry.steps,
          });
        }
      } catch (error) {
        state.fights.push({ name: fightName, error: String(error?.stack ?? error).slice(0, 500) });
      }
      globalThis.__playerSnapshotFor = null;
      globalThis.__npcSnapshot = false;
      await globalThis.ChatMessage.deleteDocuments(game.messages.map((message) => message.id)).catch(() => null);
      for (const actor of party) await resetParty(actor, items.get(actor.id));
    }
  }
  state.done = true;
  return state;
}
