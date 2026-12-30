import assert from 'node:assert/strict';
import {
  applyBestiaryImport,
  bestiaryImportAvailable,
  bestiaryIntelFor,
  bestiaryRevealedLedger,
  planBestiaryImport,
} from '../../integrations/bestiary.js';

// Importing what is already revealed in PF2e Bestiary Tracking into the party's Intel. Its pages are
// read directly (1.3.x shape), so it works without the module's optional read API.
const known = (value, extra = {}) => ({ value, revealed: true, ...extra });
const hidden = (value, extra = {}) => ({ value, revealed: false, ...extra });
const goblinPage = (overrides = {}) => ({
  uuid: 'Actor.goblin',
  hidden: false,
  name: known('Goblin Warrior'),
  ac: known(16, { category: 'PF2EBestiary.High' }),
  level: hidden(-1),
  traits: { goblin: known('goblin'), humanoid: hidden('humanoid') },
  saves: { fortitude: known(5), reflex: hidden(7), will: known(3, { custom: 'Rather weak' }) },
  senses: { perception: known(2), senses: { darkvision: { type: 'darkvision', revealed: true } } },
  skills: { stealth: known(5, { label: 'Stealth' }) },
  languages: { values: { goblin: known('goblin') } },
  immunities: { empty: { empty: true, revealed: true } },
  weaknesses: { fire: { type: 'fire', value: 10, revealed: true }, 'cold-iron': { type: 'cold-iron', value: 5, revealed: false } },
  resistances: { empty: { empty: true, revealed: false } },
  attacks: { a: { label: 'Dogslicer', revealed: true }, b: { label: 'Shortbow', revealed: false } },
  actions: { c: { label: 'Grab', revealed: true } },
  passives: { d: { label: 'Ferocity', revealed: true } },
  ...overrides,
});

const ledger = bestiaryRevealedLedger(goblinPage());
assert.deepEqual(ledger.identity, ['identity']);
assert.deepEqual(ledger.ac, ['ac']);
assert.equal(ledger.level, false, 'a hidden fact stays out');
assert.deepEqual(ledger.traits, ['goblin']);
assert.deepEqual(ledger.saves, ['fortitude'], "the GM's own wording for a save is not the real number");
assert.deepEqual(ledger.perception, ['perception']);
assert.deepEqual(ledger.senses, ['darkvision']);
assert.deepEqual(ledger.skills, ['stealth']);
assert.deepEqual(ledger.languages, ['goblin']);
assert.deepEqual(ledger.immunities, ['__none']);
assert.ok(ledger.weaknesses.includes('fire-10') && !ledger.weaknesses.some((id) => id.startsWith('cold-iron')));
assert.equal(ledger.resistances, false);
assert.deepEqual(ledger.strikes, ['dogslicer']);
assert.deepEqual(ledger.actions, ['grab']);
assert.deepEqual(ledger.passives, ['ferocity']);
assert.equal(bestiaryRevealedLedger(goblinPage({ hidden: true })), null, 'a page hidden from the players says nothing');

// Vague descriptions: players only see "High", so the number isn't known.
assert.equal(bestiaryRevealedLedger(goblinPage(), { vague: { ac: true } }).ac, false);
assert.deepEqual(bestiaryRevealedLedger(goblinPage(), { vague: { ac: false } }).ac, ['ac']);
// Values of weaknesses revealed one by one: the type alone doesn't give the amount away.
assert.equal(bestiaryRevealedLedger(goblinPage(), { detailed: { iwr: true } }).weaknesses, false);
assert.deepEqual(bestiaryRevealedLedger(goblinPage({
  weaknesses: { fire: { type: 'fire', value: 10, revealed: true, valueRevealed: true } },
}), { detailed: { iwr: true } }).weaknesses.includes('fire-10'), true);

const savedGame = globalThis.game;
try {
  const makeActor = (id, name, flags = {}) => ({
    id,
    uuid: `Actor.${id}`,
    name,
    type: 'npc',
    items: [{ type: 'action', name: 'Grab', system: { actionType: { value: 'action' } } }],
    itemTypes: { melee: [{ name: 'Dogslicer', system: { traits: { value: [] } } }] },
    system: {
      traits: { value: ['goblin', 'humanoid'] },
      attributes: { ac: { value: 16 }, weaknesses: [{ type: 'fire', value: 5 }], resistances: [], immunities: [] },
      details: { level: { value: -1 }, languages: { value: ['goblin'] } },
    },
    flags: { 'pf2e-combater': flags },
    writes: [],
    async setFlag(scope, key, value) {
      this.writes.push([key, value]);
      (this.flags[scope] ??= {})[key] = value;
    },
  });
  const goblin = makeActor('goblin', 'Goblin Warrior', { intelLedger: { traits: ['humanoid'], ac: ['ac'] } });
  const twin = makeActor('twin', 'Goblin Warrior');
  const orc = makeActor('orc', 'Orc');
  const settings = new Map([['pf2e-bestiary-tracking.bestiary-tracking', 'journal-1']]);
  const pages = [
    // Claims every goblin by name, but the exact page comes first.
    { type: 'pf2e-bestiary-tracking.creature', system: { ...goblinPage({ uuid: 'Actor.other', ac: hidden(1), traits: {} }), actorBelongs: (actor) => actor.name === 'Goblin Warrior' } },
    { type: 'pf2e-bestiary-tracking.creature', system: { ...goblinPage(), actorBelongs: (actor) => actor.uuid === 'Actor.goblin' } },
    { type: 'text', system: {} },
  ];
  globalThis.game = {
    user: { isGM: true },
    system: { id: 'pf2e' },
    modules: new Map([['pf2e-bestiary-tracking', { active: true }]]),
    settings: { get: (scope, key) => settings.get(`${scope}.${key}`) },
    journal: { get: (id) => (id === 'journal-1' ? { pages } : null) },
    actors: { contents: [goblin, orc, { ...makeActor('pc', 'Hero'), type: 'character' }], get: () => null },
    i18n: { localize: (key) => key },
  };

  assert.equal(bestiaryImportAvailable(), true);
  const facts = bestiaryIntelFor(goblin);
  assert.deepEqual(facts.traits, ['goblin'], 'its own page, not the one that shares its name');
  assert.deepEqual(facts.strikes, ['dogslicer']);
  assert.deepEqual(facts.immunities, ['__none'], 'nothing there, and the party knows it');
  assert.equal(facts.weaknesses, false, 'Fire 10 in an outdated page is not the Fire 5 it has now');
  assert.equal(facts.passives, false, 'an ability it no longer has is left out');
  assert.equal(bestiaryIntelFor(orc), null, 'not in the bestiary');
  assert.deepEqual(bestiaryIntelFor(twin).identity, ['identity'], 'a creature the bestiary matches by name');

  const plan = planBestiaryImport();
  assert.deepEqual(plan.map((entry) => entry.actor.id), ['goblin']);
  assert.ok(!goblin.writes.length, 'planning writes nothing');
  await applyBestiaryImport(plan);
  assert.deepEqual(goblin.writes.map(([key]) => key), ['intelLedger'], 'only the party ledger is written');
  assert.deepEqual([...goblin.flags['pf2e-combater'].intelLedger.traits].sort(), ['goblin', 'humanoid'], 'what the party knew stays');
  assert.deepEqual(planBestiaryImport(), [], 'a second import has nothing to add');

  globalThis.game.user.isGM = false;
  assert.equal(bestiaryImportAvailable(), false, 'GM only');
  assert.deepEqual(planBestiaryImport(), []);
  globalThis.game.user.isGM = true;
  globalThis.game.modules = new Map();
  assert.equal(bestiaryImportAvailable(), false, 'without the module, no button');
  assert.equal(bestiaryIntelFor(goblin), null);
} finally {
  globalThis.game = savedGame;
}
