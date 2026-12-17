// Planning-time baseline: how long a turn's plan takes, and how many search states it expands.
// Run on the throwaway server: (await import(".../scripts/dev/outcome/timing.js")).measurePlanningTime({ levels: [1, 5] }).
import { runPlayerPilot } from "../class-sweep/player-pilot.js";

function percentile(values, share) {
  const sorted = values.filter(Number.isFinite).toSorted((a, b) => a - b);
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
}

export function summarizeTiming(timing) {
  const ms = timing.map((entry) => entry.planMs);
  const states = timing.map((entry) => entry.statesExpanded);
  return { turns: timing.length, msMedian: percentile(ms, 0.5), msP95: percentile(ms, 0.95), statesMedian: percentile(states, 0.5), statesP95: percentile(states, 0.95) };
}

export async function measurePlanningTime({ levels = [1, 5, 9, 13, 17, 19], npcs = false, classes } = {}) {
  const state = await runPlayerPilot({ levels, npcs, ...(classes ? { classes } : {}) });
  const side = npcs ? "enemies" : "party";
  const result = { all: summarizeTiming(state.timing), side: summarizeTiming(state.timing.filter((entry) => entry.side === side)) };
  globalThis.__planningTime = result;
  return result;
}
