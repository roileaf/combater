import assert from 'node:assert/strict';
import { bestiaryRevealChanges, revealIntelInBestiary } from '../../integrations/bestiary.js';
import { saveIntelDecision } from '../../rules/intel-ledger.js';

// Issue #24: what the GM reveals to the party in Combater (a Recall Knowledge answer, the Intel
// window) is revealed in PF2e Bestiary Tracking too. Its pages are written directly: a sample page
// in its 1.3.x shape (data/modelHelpers.js getCreatureData).
const page = (overrides = {}) => ({
  uuid: 'Actor.goblin',
  name: { value: 'Goblin Warrior', revealed: false },
  ac: { value: 16, revealed: false },
  hp: { value: 6, revealed: false },
  level: { value: -1, revealed: false },
  traits: { goblin: { value: 'goblin', revealed: false }, humanoid: { value: 'humanoid', revealed: true } },
  saves: { fortitude: { value: 5, revealed: false }, reflex: { value: 7, revealed: false }, will: { value: 3, revealed: false } },
  senses: {
    perception: { value: 2, revealed: false },
    details: { value: '', revealed: false },
    senses: { darkvision: { type: 'darkvision', revealed: false } },
  },
  skills: {
    stealth: { value: 5, label: 'Stealth', revealed: false },
    'warfare-lore': { value: 3, label: 'Warfare Lore', lore: true, revealed: false },
  },
  languages: { details: { value: '', revealed: false }, values: { common: { value: 'common', revealed: false }, goblin: { value: 'goblin', revealed: false } } },
  immunities: { empty: { empty: true, type: 'PF2EBestiary.Miscellaneous.None', revealed: false, exceptions: {} } },
  weaknesses: {
    'fire': { type: 'fire', value: 10, revealed: false, exceptions: {} },
    'cold-iron': { type: 'cold-iron', value: 5, revealed: false, exceptions: {} },
  },
  resistances: { 'poison': { type: 'poison', value: 2, revealed: false, exceptions: {}, doubleVs: {} } },
  attacks: { 'item-dogslicer': { label: 'Dogslicer', revealed: false }, 'item-shortbow': { label: 'Shortbow', revealed: false } },
  actions: { 'item-grab': { label: 'Grab', revealed: false } },
  passives: { 'item-ferocity': { label: 'Ferocity', revealed: false } },
  ...overrides,
});

// Only what the ledger reveals, and only what isn't revealed there yet.
assert.deepEqual(bestiaryRevealChanges(page(), {
  identity: ['identity'],
  ac: ['ac'],
  saves: ['will'],
  perception: ['perception'],
  traits: ['goblin', 'humanoid'],
  senses: ['darkvision'],
  skills: ['warfare-lore'],
  languages: ['goblin'],
  weaknesses: ['fire-10'],
  strikes: ['dogslicer'],
  actions: ['grab'],
  passives: ['ferocity'],
}), {
  'system.name.revealed': true,
  'system.ac.revealed': true,
  'system.saves.will.revealed': true,
  'system.senses.perception.revealed': true,
  'system.traits.goblin.revealed': true,
  'system.senses.senses.darkvision.revealed': true,
  'system.skills.warfare-lore.revealed': true,
  'system.languages.values.goblin.revealed': true,
  'system.weaknesses.fire.revealed': true,
  'system.attacks.item-dogslicer.revealed': true,
  'system.actions.item-grab.revealed': true,
  'system.passives.item-ferocity.revealed': true,
}, 'each revealed fact sets its own field');

// A whole category (true), "none" for an empty one, and an immunity matched by its type.
assert.deepEqual(bestiaryRevealChanges(page(), { saves: true, immunities: ['__none'], resistances: ['poison-2'] }), {
  'system.saves.fortitude.revealed': true,
  'system.saves.reflex.revealed': true,
  'system.saves.will.revealed': true,
  'system.immunities.empty.revealed': true,
  'system.resistances.poison.revealed': true,
});
assert.deepEqual(bestiaryRevealChanges(page(), { weaknesses: ['cold-iron-5'] }), { 'system.weaknesses.cold-iron.revealed': true },
  'Cold Iron 5 is not Cold');
assert.deepEqual(bestiaryRevealChanges(page(), {}), {}, 'nothing known, nothing revealed');
assert.deepEqual(bestiaryRevealChanges(page(), { strikes: false, ac: [] }), {});

// Writing it: the page found by the creature's base actor, then Bestiary Tracking told to redraw.
const savedGame = globalThis.game;
const savedHooks = globalThis.Hooks;
try {
  const updates = [];
  const emitted = [];
  const hooks = [];
  const baseActor = { id: 'goblin', uuid: 'Actor.goblin', name: 'Goblin Warrior', type: 'npc' };
  const tokenActor = { id: 'goblin', uuid: 'Scene.s.Token.t1.Actor.goblin', isToken: true, token: { baseActor }, type: 'npc' };
  const bestiaryPage = {
    type: 'pf2e-bestiary-tracking.creature',
    system: { ...page(), actorBelongs: (actor) => actor?.uuid === 'Actor.goblin' },
    async update(changes) { updates.push(changes); },
  };
  const otherPage = { type: 'pf2e-bestiary-tracking.creature', system: { ...page({ uuid: 'Actor.orc' }), actorBelongs: () => false }, async update() { throw new Error('wrong page'); } };
  const settings = new Map([['pf2e-bestiary-tracking.bestiary-tracking', 'journal-1'], ['pf2e-combater.bestiaryReveal', true]]);
  globalThis.game = {
    user: { isGM: true },
    modules: new Map([['pf2e-bestiary-tracking', { active: true }]]),
    settings: { get: (scope, key) => settings.get(`${scope}.${key}`) },
    journal: { get: (id) => (id === 'journal-1' ? { pages: [otherPage, bestiaryPage] } : null) },
    socket: { emit: (channel, payload) => emitted.push([channel, payload]) },
  };
  globalThis.Hooks = { callAll: (name, ...args) => hooks.push([name, ...args]) };

  assert.equal(await revealIntelInBestiary(tokenActor, { saves: ['will'], traits: ['goblin'] }), true);
  assert.deepEqual(updates, [{ 'system.saves.will.revealed': true, 'system.traits.goblin.revealed': true }], "an unlinked token's facts land on its creature's page");
  assert.deepEqual(emitted, [['module.pf2e-bestiary-tracking', { action: 'UpdateBestiary', data: {} }]], "other clients' Bestiary windows redraw");
  assert.deepEqual(hooks, [['UpdateBestiary', {}]], 'and this one');

  updates.length = 0;
  assert.equal(await revealIntelInBestiary(tokenActor, { ac: false }), false, 'nothing new: no write');
  assert.deepEqual(updates, []);
  assert.equal(await revealIntelInBestiary({ uuid: 'Actor.kobold', name: 'Kobold' }, { ac: ['ac'] }), false, 'a creature not in the bestiary is skipped');

  settings.set('pf2e-combater.bestiaryReveal', false);
  assert.equal(await revealIntelInBestiary(tokenActor, { ac: ['ac'] }), false, 'the setting turns it off');
  settings.set('pf2e-combater.bestiaryReveal', true);
  globalThis.game.user.isGM = false;
  assert.equal(await revealIntelInBestiary(tokenActor, { ac: ['ac'] }), false, 'only the GM writes the bestiary');
  globalThis.game.user.isGM = true;
  globalThis.game.modules = new Map();
  assert.equal(await revealIntelInBestiary(tokenActor, { ac: ['ac'] }), false, 'without the module, nothing');
  globalThis.game.modules = new Map([['pf2e-bestiary-tracking', { active: true }]]);
  settings.delete('pf2e-bestiary-tracking.bestiary-tracking');
  assert.equal(await revealIntelInBestiary(tokenActor, { ac: ['ac'] }), false, 'no bestiary journal yet, nothing');
  assert.deepEqual(updates, []);
  settings.set('pf2e-bestiary-tracking.bestiary-tracking', 'journal-1');

  // Saving the party's Intel (a Recall Knowledge ruling, the Intel window) reveals it there too;
  // what one character keeps to themself does not.
  const flags = {};
  baseActor.flags = { 'pf2e-combater': flags };
  baseActor.setFlag = async (scope, key, value) => { flags[key] = value; };
  baseActor.getFlag = (scope, key) => flags[key];
  await saveIntelDecision([{ actor: tokenActor, value: { ac: ['ac'] }, revealMode: 'exact', falseInformation: [] }]);
  assert.deepEqual(updates, [{ 'system.ac.revealed': true }], "the party's new facts reach the bestiary");
  updates.length = 0;
  await saveIntelDecision([{ actor: tokenActor, value: { will: ['will'] }, audience: 'pc-1', audienceName: 'Ezren', revealMode: 'exact', falseInformation: [] }]);
  assert.deepEqual(updates, [], "one character's own knowledge stays out of the party's bestiary");
} finally {
  globalThis.game = savedGame;
  globalThis.Hooks = savedHooks;
}
