import assert from "node:assert/strict";
import {
  RECALL_KNOWLEDGE_QUESTIONS,
  RECALL_KNOWLEDGE_SECTIONS,
  nextRecallKnowledgeAttempts,
  recallKnowledgeAttemptExpired,
  recallKnowledgeAttemptState,
  recallKnowledgeDcMatrix,
  recallKnowledgeEffectiveOutcome,
  recallKnowledgeQuestion,
  recallKnowledgeQuestionSet,
  recallKnowledgeTargetKey,
} from "../../rules/recall-knowledge.js";
import {
  intelRevealRecipients,
  promptRecallKnowledgeQuestion,
  recallKnowledgeAutoDecision,
  recallKnowledgeAutoOutcome,
  recallKnowledgeIntelRequest,
  recallKnowledgeOutcomeContent,
} from "../../ui/recall-knowledge.js";
import { unavailableActionRows } from "../../ui/browser-view.js";
import { entryLinks, journalEntryMatches, journalSearchFields, journalTraitFilters } from "../../ui/intel-window.js";

// --- A failed Recall Knowledge check is forgotten after enough in-game time ------------------------
const HOUR = 3600;
assert.equal(recallKnowledgeAttemptExpired({ blocked: true, time: 0 }, { now: 24 * HOUR, hours: 24 }), true);
assert.equal(recallKnowledgeAttemptExpired({ blocked: true, time: 0 }, { now: 24 * HOUR - 1, hours: 24 }), false, "not yet");
assert.equal(recallKnowledgeAttemptExpired({ blocked: true, time: 0 }, { now: 99 * HOUR, hours: 0 }), false, "0 hours: never");
assert.equal(recallKnowledgeAttemptExpired({ blocked: true }, { now: 99 * HOUR, hours: 1 }), false, "no recorded time: manual reset only");
assert.equal(recallKnowledgeAttemptExpired({ blocked: false, time: 0 }, { now: 99 * HOUR, hours: 1 }), false, "successes keep their raised DC");

{
  const ogre = { uuid: "Actor.ogre", id: "ogre" };
  const key = recallKnowledgeTargetKey(ogre);
  const previousGame = globalThis.game;
  let hours = 8;
  globalThis.game = { time: { worldTime: 1000 }, settings: { get: (_scope, name) => (name === "recallKnowledgeForgetHours" ? hours : undefined) } };
  try {
    const failed = nextRecallKnowledgeAttempts({}, ogre, { outcome: "failure", skill: "nature" });
    assert.equal(failed[key].time, 1000, "the attempt is stamped with world time");
    const actor = { flags: { "pf2e-combater": { recallKnowledgeAttempts: failed } } };
    assert.equal(recallKnowledgeAttemptState(actor, ogre).blocked, true, "still blocked the same day");

    globalThis.game.time.worldTime = 1000 + 8 * HOUR;
    const fresh = recallKnowledgeAttemptState(actor, ogre);
    assert.deepEqual([fresh.blocked, fresh.attempts], [false, 0], "eight hours later the character starts over");
    const again = nextRecallKnowledgeAttempts(failed, ogre, { outcome: "success" });
    assert.deepEqual([again[key].attempts, again[key].blocked], [1, false], "and the next attempt counts as the first");

    hours = 0;
    assert.equal(recallKnowledgeAttemptState(actor, ogre).blocked, true, "setting off: blocked until the GM resets it");
  } finally {
    globalThis.game = previousGame;
  }
}

// --- A critical failure looks like any other answer: nothing says it was false ----------------------
{
  const ogre = { uuid: "Actor.ogre", id: "ogre", identificationDCs: { skills: ["nature"], standard: { dc: 20, progression: [20, 22, 25] }, lore: [] } };
  const key = recallKnowledgeTargetKey(ogre);
  const stateOf = (attempts) => recallKnowledgeAttemptState({ flags: { "pf2e-combater": { recallKnowledgeAttempts: attempts } } }, ogre);
  const after = (...outcomes) => outcomes.reduce((attempts, outcome) => nextRecallKnowledgeAttempts(attempts, ogre, { outcome }), {});
  const shown = ({ attempts, blocked }) => ({ attempts, blocked });

  assert.deepEqual(shown(stateOf(after("criticalfailure"))), shown(stateOf(after("success"))), "the player can roll again, exactly as after a success");
  assert.equal(stateOf(after("criticalfailure")).misled, true, "the GM's side knows");
  assert.equal(stateOf(after("success")).misled, false);
  const matrix = recallKnowledgeDcMatrix({ flags: { "pf2e-combater": { recallKnowledgeAttempts: after("criticalfailure") } } }, ogre);
  assert.deepEqual([matrix.allowed, matrix.attempt, matrix.standardDc, matrix.misled], [true, 2, 22, true]);

  assert.equal(stateOf(after("criticalfailure", "criticalfailure")).misled, true, "critically failing again keeps the lie going");
  assert.equal(stateOf(after("criticalfailure", "criticalfailure")).blocked, false);
  for (const outcome of ["failure", "success", "criticalsuccess"]) {
    const next = after("criticalfailure", outcome);
    assert.deepEqual([next[key].lastOutcome, next[key].blocked], ["failure", true], `${outcome} after a critical failure is a failure`);
  }
  assert.equal(recallKnowledgeEffectiveOutcome({ misled: true }, "success"), "failure");
  assert.equal(recallKnowledgeEffectiveOutcome({ misled: true }, "criticalfailure"), "criticalfailure");
  assert.equal(recallKnowledgeEffectiveOutcome({ misled: false }, "success"), "success");

  // Attempts recorded before this change were blocked by the critical failure itself.
  assert.deepEqual(shown(stateOf({ [key]: { attempts: 1, blocked: true, lastOutcome: "criticalfailure" } })), { attempts: 1, blocked: false });

  // Nor does a failure: the player rolls on, and only the GM's side knows it can't help.
  const failed = after("failure");
  const failedMatrix = recallKnowledgeDcMatrix({ flags: { "pf2e-combater": { recallKnowledgeAttempts: failed } } }, ogre);
  assert.deepEqual([failedMatrix.allowed, failedMatrix.attempt, failedMatrix.standardDc, failedMatrix.failed, failedMatrix.misled], [true, 2, 22, true, false]);
  for (const outcome of ["failure", "success", "criticalsuccess"]) assert.equal(recallKnowledgeEffectiveOutcome(stateOf(failed), outcome), "failure", `${outcome} after a failure`);
  assert.equal(recallKnowledgeEffectiveOutcome(stateOf(failed), "criticalfailure"), "criticalfailure", "false information is still possible");
  const twice = after("failure", "success");
  assert.deepEqual([twice[key].attempts, twice[key].lastOutcome, twice[key].blocked], [2, "failure", true]);

  // Forgotten after enough time: no longer misled, and the attempt number still matches a success.
  const previousGame = globalThis.game;
  globalThis.game = { time: { worldTime: 0 }, settings: { get: (_scope, name) => (name === "recallKnowledgeForgetHours" ? 8 : undefined) } };
  try {
    const lied = after("criticalfailure");
    globalThis.game.time.worldTime = 8 * HOUR;
    assert.deepEqual([stateOf(lied).misled, stateOf(lied).attempts], [false, 1]);
    assert.equal(nextRecallKnowledgeAttempts(lied, ogre, { outcome: "success" })[key].blocked, false, "a real answer again");
  } finally {
    globalThis.game = previousGame;
  }

  // Only the GM's window says so.
  const details = { actor: { name: "Ezren" }, target: { name: "Ogre" }, question: "weaknesses", rows: [], dieResult: 10 };
  assert.match(recallKnowledgeOutcomeContent({ ...details, matrix }), /rk-misled/);
  assert.doesNotMatch(recallKnowledgeOutcomeContent({ ...details, matrix: { ...matrix, misled: false } }), /rk-misled/);
  assert.match(recallKnowledgeOutcomeContent({ ...details, matrix: failedMatrix }), /rk-misled[\s\S]*Failed before/);
}

// --- Players are told when a GM save teaches them something ----------------------------------------
{
  const troll = { id: "troll", name: "Forest Troll" };
  const ezren = { id: "ezren", name: "Ezren", ownership: { u1: 3 } };
  const kyra = { id: "kyra", name: "Kyra", ownership: { u2: 3 } };
  const actors = { get: (id) => ({ ezren, kyra })[id] };
  const users = [{ id: "gm", isGM: true }, { id: "u1" }, { id: "u2" }, { id: "u3", active: false }];
  const revealed = () => [{ kind: "revealed", category: "weaknesses", text: "Weaknesses: Fire 10" }];
  const nothing = () => [{ kind: "hidden", category: "traits", text: "Traits: Giant" }];

  assert.deepEqual(
    intelRevealRecipients([{ actor: troll, audience: "party", value: { weaknesses: true } }], { users, actors, describe: revealed }),
    [{ userId: "u1", character: null }, { userId: "u2", character: null }], "a party reveal reaches every connected player, never the GM");
  assert.deepEqual(
    intelRevealRecipients([{ actor: troll, audience: "party", value: {} }], { users, actors, describe: nothing }),
    [], "hiding a fact tells nobody");
  assert.deepEqual(
    intelRevealRecipients([{ actor: troll, audiences: ["ezren"], audienceNames: { ezren: "Ezren" }, added: { weaknesses: ["fire-10"] }, removed: {} }], { users, actors, describe: nothing }),
    [{ userId: "u1", character: "Ezren" }], "a single character's reveal reaches only that character's owner");
  assert.deepEqual(
    intelRevealRecipients([{ actor: troll, audiences: ["ezren", "kyra"], added: {}, removed: { traits: ["giant"] } }], { users, actors, describe: revealed }),
    [], "nothing added for the characters");
}

// --- Resolving a roll without the GM ----------------------------------------------------------------
{
  const matrix = { skills: ["nature"], standardDc: 20, broadLoreDc: 18, specificLoreDc: 15 };
  const rows = [
    { slug: "nature", kind: "standard", total: 22 },
    { slug: "arcana", kind: "standard", total: 35 },
    { slug: "troll-lore", kind: "lore", total: 16 },
  ];
  assert.equal(recallKnowledgeAutoOutcome(rows, matrix, 10, "off"), null, "off: the GM decides");
  assert.equal(recallKnowledgeAutoOutcome(rows, matrix, 10, "standard"), "success", "Nature 22 vs DC 20; Arcana isn't a listed skill");
  assert.equal(recallKnowledgeAutoOutcome([rows[2]], matrix, 10, "standard"), null, "only a Lore rolled: standard mode asks the GM");
  assert.equal(recallKnowledgeAutoOutcome([rows[2]], matrix, 10, "broad"), "failure", "Lore 16 vs the broad DC 18, never the specific DC 15");
  assert.equal(recallKnowledgeAutoOutcome([{ slug: "arcana", kind: "standard", total: 35 }], matrix, 10, "broad"), null, "no allowed check applies");

  const troll = { id: "troll", name: "Forest Troll" };
  const view = {
    entries: [{
      actor: troll,
      revealMode: "exact",
      falseInformation: [{ id: "f1" }],
      values: { identity: false, weaknesses: ["fire-10"], traits: true },
      revealedFacts: { identity: [], weaknesses: [{ id: "fire-10" }] },
      availableFacts: { identity: [{ id: "identity" }], weaknesses: [{ id: "fire-10" }, { id: "acid-10" }] },
    }],
  };
  const request = { actorId: "ezren", actorName: "Ezren", categories: ["weaknesses"] };
  const [own] = recallKnowledgeAutoDecision(troll, request, { view });
  assert.deepEqual([own.audiences, own.added, own.removed], [["ezren"], { identity: ["identity"], weaknesses: ["acid-10"] }, {}],
    "the roller learns the question's categories and the identity, minus what they knew");
  assert.deepEqual(own.falseInformation, [{ id: "f1" }], "existing false information is carried, not wiped");
  const [party] = recallKnowledgeAutoDecision(troll, request, { view, audience: "party" });
  assert.deepEqual(party.value, { identity: ["identity"], weaknesses: ["fire-10", "acid-10"], traits: true }, "a party reveal adds to the party's ledger");
  const [none] = recallKnowledgeAutoDecision(troll, { ...request, categories: ["immunities"] }, { view });
  assert.deepEqual(none.added.immunities, ["__none"], "a category the creature has nothing in is learned as None");
  const allKnown = { entries: [{ ...view.entries[0], revealedFacts: { identity: [{ id: "identity" }], weaknesses: [{ id: "fire-10" }, { id: "acid-10" }] } }] };
  assert.equal(recallKnowledgeAutoDecision(troll, request, { view: allKnown }), null, "nothing new: no save");
}

// --- Browser: actions the planner ruled out ----------------------------------------------------------
{
  const rejected = [
    { action: { name: "Ray of Frost", costLabel: "2" }, reason: "No target in range." },
    { action: { name: "Ray of Frost", costLabel: "2" }, reason: "No target in range." },
    { action: { name: "Stand" }, reason: "Duplicate detected action replaced by preferred source." },
    { action: { name: "Battle Medicine" }, reason: "No badly injured healing target is in reach." },
    { action: { name: "" }, reason: "x" },
  ];
  assert.deepEqual(unavailableActionRows(rejected).map((row) => row.name), ["Battle Medicine", "Ray of Frost"], "each once, bookkeeping rejections left out, by name");
  assert.deepEqual(unavailableActionRows(rejected, { query: "ray" }).map((row) => [row.name, row.reason, row.costLabel]), [["Ray of Frost", "No target in range.", "2"]]);
}

// --- Known creatures journal: search what's revealed, filter by trait --------------------------------
{
  const troll = { name: "Forest Troll", revealed: { traits: ["Giant", "Troll"], actions: ["Rend"], strikes: ["Claw (reach 10 ft)"] } };
  const ghoul = { name: "Unknown creature", revealed: { traits: ["Undead"], passives: ["Paralysis"] } };
  const fields = journalSearchFields(troll);
  assert.equal(journalEntryMatches(fields, { query: "rend" }), true, "an ability's name finds its creature");
  assert.equal(journalEntryMatches(fields, { query: "CLAW" }), true, "so does a Strike");
  assert.equal(journalEntryMatches(fields, { query: "paralysis" }), false);
  assert.equal(journalEntryMatches(fields, { traits: new Set(["giant", "troll"]) }), true);
  assert.equal(journalEntryMatches(fields, { traits: new Set(["giant", "undead"]) }), false, "every picked trait must match");
  assert.equal(journalEntryMatches(journalSearchFields(ghoul), { query: "ghoul" }), false, "an unidentified creature isn't found by its real name");
  assert.deepEqual(journalTraitFilters([troll, ghoul, { name: "Ogre", revealed: { traits: ["Giant"] } }]).map((trait) => [trait.id, trait.count]),
    [["giant", 2], ["troll", 1], ["undead", 1]], "most common first");
}

// --- Read-only Intel: the thumbnail opens the portrait, the name opens the description -----------------
{
  const hound = { img: "hound.webp", system: { details: { publicNotes: "<p>Hell hounds hunt in packs.</p>" } } };
  assert.deepEqual(entryLinks({ actor: hound, values: { identity: ["identity"] } }, { isGM: false }), { portrait: true, description: true });
  assert.deepEqual(entryLinks({ actor: hound, values: { traits: ["fiend"] } }, { isGM: false }), { portrait: true, description: false },
    "the description would name an unidentified creature");
  assert.deepEqual(entryLinks({ actor: hound, values: {} }, { isGM: true }), { portrait: true, description: true });
  assert.deepEqual(entryLinks({ actor: { img: "icons/svg/mystery-man.svg", system: { details: { publicNotes: " " } } }, values: { identity: true } }, { isGM: false }),
    { portrait: false, description: false }, "nothing to open");
}

// --- House rule: three sections, two on a critical success ------------------------------------------
{
  assert.equal(recallKnowledgeQuestionSet("standard"), RECALL_KNOWLEDGE_QUESTIONS);
  assert.equal(recallKnowledgeQuestionSet("sections"), RECALL_KNOWLEDGE_SECTIONS);
  assert.equal(recallKnowledgeQuestionSet(), RECALL_KNOWLEDGE_QUESTIONS, "off by default");
  const covered = RECALL_KNOWLEDGE_SECTIONS.flatMap((section) => section.categories);
  assert.deepEqual([...covered].sort(), [...new Set(RECALL_KNOWLEDGE_QUESTIONS.flatMap((question) => question.categories))].sort(),
    "the three sections cover exactly what the six questions do, each category once");
  assert.equal(recallKnowledgeQuestion("section-offense").label, "Offense");

  const payload = { question: "section-defense", bonusQuestion: "section-offense", actorName: "Ezren" };
  const crit = recallKnowledgeIntelRequest({ payload, outcome: "criticalsuccess" });
  assert.equal(crit.questionLabel, "Defense + Offense");
  assert.deepEqual(crit.categories, ["ac", "saves", "perception", "weaknesses", "resistances", "immunities", "strikes", "actions", "passives"]);
  const success = recallKnowledgeIntelRequest({ payload, outcome: "success" });
  assert.deepEqual([success.questionLabel, success.categories.length], ["Defense", 6], "the second section is for a critical success only");
  assert.equal(recallKnowledgeIntelRequest({ payload: { ...payload, bonusQuestion: "section-defense" }, outcome: "criticalsuccess" }).questionLabel, "Defense");

  // The player picks both sections before the secret roll; the six questions ask once.
  const asked = [];
  const ask = async ({ questions }) => { asked.push(questions.map((question) => question.id)); return questions[0]; };
  const picked = await promptRecallKnowledgeQuestion({ questions: RECALL_KNOWLEDGE_SECTIONS, ask });
  assert.deepEqual([picked.id, picked.bonus], ["section-characteristics", "section-offense"]);
  assert.deepEqual(asked[1], ["section-offense", "section-defense"], "the second pick offers the other two");
  asked.length = 0;
  const single = await promptRecallKnowledgeQuestion({ questions: RECALL_KNOWLEDGE_QUESTIONS, ask });
  assert.deepEqual([single.id, single.bonus, asked.length], ["notable", undefined, 1]);
  const cancelled = await promptRecallKnowledgeQuestion({ questions: RECALL_KNOWLEDGE_SECTIONS, ask: async ({ questions }) => (questions.length === 3 ? questions[0] : null) });
  assert.equal(cancelled, null, "cancelling the second pick cancels the attempt");
}

console.log("Recall Knowledge option tests passed.");
