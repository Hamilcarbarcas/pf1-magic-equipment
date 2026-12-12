// Headless checks for casting from a staff (DESIGN.md §16.6, §16.8), against stubbed
// Foundry globals.
//
//     node tools/tests/staff-cast.test.mjs

import { readFileSync } from 'node:fs';

const ID = 'pf1-magic-equipment';
let failed = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok || detail === '' ? '' : `  (${JSON.stringify(detail)})`}`);
  if (!ok) failed++;
};

// -- the little of Foundry staff-cast.mjs touches --------------------------------
const lang = JSON.parse(readFileSync(new URL('../../lang/en.json', import.meta.url), 'utf8'));
const prompts = [];
let answer = 'use';
const modules = new Map();
globalThis.foundry = {
  utils: { escapeHTML: (s) => s.replace(/</g, '&lt;'), deepClone: (o) => structuredClone(o) },
  applications: { api: { DialogV2: { wait: async (cfg) => { prompts.push(cfg); return answer; } } } },
};
globalThis.game = {
  i18n: {
    localize: (k) => lang[k] ?? k,
    format: (k, data) => (lang[k] ?? k).replace(/\{(\w+)\}/g, (_, key) => data[key] ?? ''),
  },
  modules,
};

const { staffBook, staffCastData, onStaffRollData, staffCastGate, bookListTag, registerStaffHeld } =
  await import('../../src/scripts/staff-cast.mjs');
const { staffActionMark } = await import('../../src/scripts/staff.mjs');

// -- an actor with three books, and a staff on it ----------------------------------
const book = (cls, cl, ability, extra = {}) => ({ inUse: true, class: cls, ability, cl: { total: cl }, ...extra });
const actor = {
  flags: {},
  system: { attributes: { spells: { spellbooks: {
    primary: book('wizard', 9, 'int'),
    secondary: book('cleric', 11, 'wis'),
    tertiary: book('arcanist', 12, 'int', { inUse: false }),
    spelllike: book('wizard', 20, 'cha'),
  } } } },
};
const rows = [
  { id: 'r1', name: 'Fireball', classes: { 'sorcerer/wizard': 3 }, school: 'evo' },
  { id: 'r2', name: 'Cure Serious Wounds', classes: { cleric: 3, druid: 4, wizard: 9 }, school: 'con' },
  { id: 'r3', name: 'Flame Strike', classes: { druid: 4 }, school: 'evo' },
];
const staff = {
  type: 'equipment', name: 'Staff of <Testing>', actor,
  system: { cl: 10, equipped: true },
  flags: { [ID]: { staff: true, staffConfig: { spells: rows } } },
  getFlag(ns, key) { return this.flags[ns]?.[key]; },
};
const action = (row, level, hasSave = true) => ({
  item: staff, hasSave,
  flags: { [ID]: { staff: { row, source: 'a', level } } },
  getDC(rd) { return 10 + rd.sl + rd.ablMod + rd.staff.dc; },
});
const rollData = () => ({
  cl: 10, abilities: { int: { mod: 5 }, wis: { mod: 3 } },
  attributes: { spells: { school: { evo: { cl: 2, dc: 1 }, all: { dc: 1 } } } },
  spells: { primary: { id: 'primary' }, secondary: { id: 'secondary' } },
});

// -- book choice ----------------------------------------------------------------
check('a combined list key counts', staffBook(actor, rows[0].classes)?.id === 'primary');
check('highest caster level wins', staffBook(actor, rows[1].classes)?.id === 'secondary');
check('level read from the chosen list', staffBook(actor, rows[1].classes)?.level === 3);
check('no book when none has the spell', staffBook(actor, rows[2].classes) === null);
check('books not in use are skipped', staffBook(actor, { arcanist: 1, wizard: 1 })?.id === 'primary');
check('the spell-like book is skipped', staffBook({ system: { attributes: { spells: { spellbooks: {
  spelllike: book('wizard', 20, 'cha') } } } } }, { wizard: 1 }) === null);
check('arcanist casts from the wizard list', bookListTag(actor, 'x', { class: 'arcanist' }) === 'wizard');
check('enhanced-links list wins', bookListTag({ flags: { 'pf1-enhanced-links': { bookLists: { x: 'druid' } } } }, 'x', { class: 'cleric' }) === 'druid');

// -- cast numbers -----------------------------------------------------------------
let cast = staffCastData(staff, { row: 'r1', level: 3 }, rollData());
check('wielder CL with school bonus beats the staff', cast.cl === 11, cast);
check('spell level from the list', cast.sl === 3);
check('casting ability modifier', cast.ablMod === 5);
check('school + universal DC bonus', cast.dc === 2);
check('book recorded', cast.bookId === 'primary');

cast = staffCastData(staff, { row: 'r2', level: 3 }, rollData());
check('cleric book for Cure', cast.bookId === 'secondary' && cast.ablMod === 3 && cast.cl === 11 && cast.dc === 1, cast);

cast = staffCastData({ ...staff, system: { cl: 15 } }, { row: 'r1', level: 3 }, rollData());
check('staff CL when higher', cast.cl === 15);

cast = staffCastData(staff, { row: 'r3', level: 4 }, rollData());
check('off-list: the staff\'s numbers', cast.cl === 10 && cast.sl === 4 && cast.ablMod === 2 && cast.dc === 0 && cast.bookId === null, cast);

cast = staffCastData({ ...staff, actor: null }, { row: 'r1', level: 3 }, rollData());
check('unowned: the staff\'s numbers', cast.cl === 10 && cast.sl === 3 && cast.ablMod === 1);

// -- roll data hook ---------------------------------------------------------------
let rd = rollData();
onStaffRollData(action('r1', 3), rd);
check('hook writes cl/sl/ablMod', rd.cl === 11 && rd.sl === 3 && rd.ablMod === 5);
check('hook writes @staff.dc', rd.staff.dc === 2 && rd.staff.book === 'primary');
check('hook adds @spellbook', rd.spellbook?.id === 'primary');
check('hook recomputes the DC', rd.dc === 10 + 3 + 5 + 2, rd.dc);

rd = rollData();
onStaffRollData(staff, rd);
check('item-level roll data untouched (its flag is not a mark)', rd.sl === undefined && staffActionMark(staff) === null);

rd = rollData();
onStaffRollData({ flags: {}, item: staff }, rd);
check('unmarked action untouched', rd.sl === undefined);

// -- gate ---------------------------------------------------------------------------
const use = (row, level, item = staff) => ({ shared: { action: { ...action(row, level), item } }, item });
check('on list, in hand: no prompt', (await staffCastGate(use('r1', 3))) === true && prompts.length === 0);

answer = 'cancel';
check('off list: cancel stops', (await staffCastGate(use('r3', 4))) === false && prompts.length === 1);
check('off list prompt names the spell', prompts[0].content.includes('Flame Strike') && prompts[0].content.includes('&lt;Testing>'));
answer = 'use';
check('off list: override goes ahead', (await staffCastGate(use('r3', 4))) === true);

prompts.length = 0;
const loose = { ...staff, system: { cl: 10, equipped: false } };
answer = 'cancel';
check('not in hand: cancel stops', (await staffCastGate(use('r1', 3, loose))) === false && prompts[0]?.window.title === lang['PF1ME.Staff.NotHeld.Title']);

prompts.length = 0;
const registered = [];
modules.set('pf1-equipment-profiles', { active: true, api: { hands: { registerHeld: (id, p) => registered.push({ id, p }) } } });
check('with equipment-profiles: no hand prompt here', (await staffCastGate(use('r1', 3, loose))) === true && prompts.length === 0);
registerStaffHeld();
check('held provider registered', registered[0]?.id === 'pf1me-staff' && registered[0].p.test(staff) === true);
check('held provider grips', JSON.stringify(registered[0].p.grips(staff)) === '["1h","2h"]');
const withActions = { ...staff, actions: new Map([['rc', { flags: { [ID]: { staffRecharge: true } } }], ['sp', action('r1', 3)]]) };
check('Recharge is not a use in hand', registered[0].p.usesHand(withActions, { actionId: 'rc' }) === false);
check('a spell is a use in hand', registered[0].p.usesHand(withActions, { actionId: 'sp' }) === true && registered[0].p.usesHand(withActions, {}) === true);

check('non-staff use passes', (await staffCastGate({ shared: { action: { flags: {}, item: {} } } })) === true);

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
