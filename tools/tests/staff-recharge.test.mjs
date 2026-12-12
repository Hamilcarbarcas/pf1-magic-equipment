// Headless checks for recharging a staff (DESIGN.md §16.9), against stubbed Foundry
// globals. The dialogs and slot spending are swapped through `deps`.
//
//     node tools/tests/staff-recharge.test.mjs

import { readFileSync } from 'node:fs';

const ID = 'pf1-magic-equipment';
let failed = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok || detail === '' ? '' : `  (${JSON.stringify(detail)})`}`);
  if (!ok) failed++;
};

// -- the little of Foundry the recharge touches ------------------------------------
const lang = JSON.parse(readFileSync(new URL('../../lang/en.json', import.meta.url), 'utf8'));
const notes = [];
const chat = [];
globalThis.foundry = {
  utils: { escapeHTML: (s) => s.replace(/</g, '&lt;'), deepClone: (o) => structuredClone(o) },
  applications: { api: { ApplicationV2: class {}, DialogV2: { wait: async () => null } } },
};
globalThis.game = {
  i18n: {
    localize: (k) => lang[k] ?? k,
    format: (k, data) => (lang[k] ?? k).replace(/\{(\w+)\}/g, (_, key) => data[key] ?? ''),
  },
  modules: new Map(),
  time: { worldTime: 5 * 86400 + 100 },
  actors: [],
};
globalThis.ui = { notifications: { warn: (m) => notes.push(m), info: (m) => notes.push(m) } };
globalThis.ChatMessage = { getSpeaker: ({ actor }) => ({ alias: actor.name }), create: async (d) => chat.push(d) };

const { rechargeStaff, casterCandidates, rechargeWarnings, worldDay, staffRechargeUse, RECHARGED_DAY } =
  await import('../../src/scripts/staff-recharge.mjs');

// -- documents -----------------------------------------------------------------------
class Doc {
  constructor(data) { Object.assign(this, data); this.flags ??= {}; }
  getFlag(ns, key) { return this.flags[ns]?.[key]; }
  async setFlag(ns, key, value) { (this.flags[ns] ??= {})[key] = value; }
}
class Staff extends Doc {
  async update(changes) {
    for (const [path, value] of Object.entries(changes)) {
      const keys = path.split('.');
      let o = this;
      for (const k of keys.slice(0, -1)) o = (o[k] ??= {});
      o[keys.at(-1)] = value;
    }
  }
}
const book = (cls, cl = 9) => ({ inUse: true, class: cls, ability: 'int', cl: { total: cl } });
const actor = (name, books, extra = {}) => new Doc({
  name, type: 'character', isOwner: true, system: { attributes: { spells: { spellbooks: books } } }, ...extra,
});
const fighter = actor('Fighter', {});
const wizard = actor('Wizard', { primary: book('wizard') });
const cleric = actor('Cleric', { primary: book('cleric') });
const stranger = actor('Stranger', { primary: book('wizard') }, { isOwner: false });
game.actors = [wizard, cleric, stranger, fighter];

const rows = [
  { id: 'r1', name: 'Fireball', classes: { 'sorcerer/wizard': 3 } },
  { id: 'r2', name: 'Wall of Fire', classes: { wizard: 4, druid: 5 } },
];
const makeStaff = (owner, { value = 4, noRecharge = false } = {}) => new Staff({
  type: 'equipment', name: 'Staff of Fire', actor: owner,
  system: { uses: { value, max: 10, maxFormula: '10' } },
  flags: { [ID]: { staff: true, staffConfig: { spells: rows, spellList: 'wizard', noRecharge } } },
});

// -- candidates and warnings -----------------------------------------------------------
let staff = makeStaff(fighter);
const cands = casterCandidates(staff, rows);
check('owner first, then owned characters with a list', cands.map((c) => c.actor.name).join() === 'Fighter,Wizard');
check('owner listed even without a book', cands[0].books.length === 0 && cands[1].books[0] === 'primary');
check('world day', worldDay() === 5);
let w = rechargeWarnings({ item: staff, caster: fighter, books: [], mode: 'slot' });
check('off-list warned', w.length === 1 && w[0].includes('Fighter'));
staff.flags[ID][RECHARGED_DAY] = 5;
wizard.flags[ID] = { [RECHARGED_DAY]: 5 };
w = rechargeWarnings({ item: staff, caster: wizard, books: ['primary'], mode: 'slot' });
check('staff and caster once a day', w.length === 2, w);
check('days of rest skip the daily limits', rechargeWarnings({ item: staff, caster: wizard, books: ['primary'], mode: 'rest' }).length === 0);
check('yesterday is fine', rechargeWarnings({ item: staff, caster: wizard, books: ['primary'], mode: 'slot', day: 6 }).length === 0);
delete wizard.flags[ID];

// -- a slot recharge by another character ------------------------------------------------
staff = makeStaff(fighter);
let picked = null;
let spent = null;
let asked = null;
const deps = (over = {}) => ({
  askRecharge: async (item, c, info) => { asked = { c, info }; return { casterIndex: 1, mode: 'slot', days: 1 }; },
  confirm: async () => { throw new Error('no prompt expected'); },
  pick: async (cfg) => { picked = cfg; return { bookId: 'primary', level: 4, spellId: 's1', spellName: 'Wall of Fire' }; },
  spend: async (a, slot) => { spent = { a, slot }; return true; },
  ...over,
});
let gained = await rechargeStaff(staff, { deps: deps() });
check('one charge for a slot', gained === 1 && staff.system.uses.value === 5);
check('dialog told the highest level', asked.info.level === 4 && asked.info.value === 4 && asked.info.max === 10);
check('picker limited to qualifying books', picked.books({}, 'primary') === true && picked.books({}, 'other') === false);
check('picker shows the hint and meter', picked.title.includes('4th') && picked.meter.value === 4 && picked.gain(4) === 1);
check('slot spent from the caster', spent.a === wizard && spent.slot.level === 4);
check('staff stamped today', staff.flags[ID][RECHARGED_DAY] === 5);
check('caster stamped today', wizard.flags[ID]?.[RECHARGED_DAY] === 5);
check('chat card names the slot', chat.at(-1).content.includes('Wizard recharges Staff of Fire with a 4th-level slot (Wall of Fire): 5/10'));

// second recharge the same day: warned, cancel stops
let prompted = null;
gained = await rechargeStaff(staff, { deps: deps({ confirm: async (t, body) => { prompted = body; return false; } }) });
check('same day: warned, cancel stops', gained === 0 && staff.system.uses.value === 5 && prompted.includes('already recharged today'));
gained = await rechargeStaff(staff, { deps: deps({ confirm: async () => true }) });
check('same day: override goes ahead', gained === 1 && staff.system.uses.value === 6);

// a cancelled picker or a slot that's gone changes nothing
const before = chat.length;
check('cancelled picker', (await rechargeStaff(makeStaff(wizard), { deps: deps({ askRecharge: async () => ({ casterIndex: 0, mode: 'slot', days: 1 }), pick: async () => null, confirm: async () => true }) })) === 0);
check('slot already gone', (await rechargeStaff(makeStaff(wizard), { deps: deps({ askRecharge: async () => ({ casterIndex: 0, mode: 'slot', days: 1 }), spend: async () => false, confirm: async () => true }) })) === 0);
check('no chat card when stopped', chat.length === before);

// off-list override: the picker offers every book
picked = null;
staff = makeStaff(cleric);
game.actors = [cleric];
gained = await rechargeStaff(staff, { deps: deps({ askRecharge: async () => ({ casterIndex: 0, mode: 'slot', days: 1 }), confirm: async () => true }) });
check('off-list override: any book', gained === 1 && picked.books === null);
game.actors = [wizard, cleric, stranger, fighter];

// -- days of rest ----------------------------------------------------------------------
staff = makeStaff(wizard, { value: 2 });
spent = null;
gained = await rechargeStaff(staff, { deps: deps({ askRecharge: async () => ({ casterIndex: 0, mode: 'rest', days: 3 }) }) });
check('a charge per day of rest', gained === 3 && staff.system.uses.value === 5);
check('no slot spent', spent === null);
check('chat card for rest', chat.at(-1).content.includes('over 3 days of rest: 5/10'));
gained = await rechargeStaff(staff, { deps: deps({ askRecharge: async () => ({ casterIndex: 0, mode: 'rest', days: 30 }) }) });
check('rest stops at the maximum', gained === 5 && staff.system.uses.value === 10);

// -- refusals ----------------------------------------------------------------------------
notes.length = 0;
check('full staff', (await rechargeStaff(staff, { deps: deps() })) === 0 && notes[0]?.includes('fully charged'));
check("can't be recharged", (await rechargeStaff(makeStaff(wizard, { noRecharge: true }), { deps: deps() })) === 0 && notes[1]?.includes("can't be recharged"));
check('dialog cancelled', (await rechargeStaff(makeStaff(wizard), { deps: deps({ askRecharge: async () => null }) })) === 0);

// -- the action use hand-off ---------------------------------------------------------------
check('non-Recharge use passes through', (await staffRechargeUse({ shared: { action: { flags: {} } } })) === false);
check('Recharge use taken over', (await staffRechargeUse({ item: makeStaff(fighter, { value: 10 }), shared: { action: { flags: { [ID]: { staffRecharge: true } } } } })) === true);

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
