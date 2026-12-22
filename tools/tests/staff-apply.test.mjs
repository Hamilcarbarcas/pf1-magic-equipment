// Headless checks for staff Apply (DESIGN.md §16.5), against stubbed Foundry globals.
//
//     node tools/tests/staff-apply.test.mjs

import { ID, Item, check, equal, finish, warnings } from './pf1.mjs';

const spell = (name, { classes, school = 'evo', gp = 0, actions }) => {
  const doc = new Item({ name, type: 'spell', img: `${name}.webp`, system: {
    learnedAt: { class: classes }, level: Math.min(...Object.values(classes)), school, materials: { gpValue: gp },
    actions: Object.fromEntries(actions.map(({ _id, ...a }, i) => [_id, { ...a, sort: i }])),
  } });
  doc.documentName = 'Item';
  return doc;
};
const SPELLS = {
  'uuid.fireball': spell('Fireball', { classes: { wizard: 3, sorcerer: 3 }, actions: [{
    _id: 'fbAction', name: 'Use', actionType: 'spellsave', activation: { type: 'standard' },
    damage: { parts: [{ formula: '(min(10, @cl))d6', types: ['fire'] }] }, save: { type: 'ref', description: 'Reflex half' },
  }] }),
  'uuid.wall': spell('Wall of Fire', { classes: { wizard: 4, druid: 5 }, actions: [
    { _id: 'w1', name: 'Ring', save: { type: '' } }, { _id: 'w2', name: 'Line', save: { type: 'ref', dc: '2' } }] }),
  'uuid.hands': spell('Burning Hands', { classes: { wizard: 1 }, actions: [{ _id: 'bh', name: 'Use', save: { type: 'ref' } }] }),
};
const resolveSpell = async (uuid) => SPELLS[uuid] ?? null;
const fromUuidCalls = [];
globalThis.fromUuid = async (uuid) => { fromUuidCalls.push(uuid); return SPELLS[uuid] ?? null; };

const { actionsOf, setStaffMark, addStaffSpell, getStaffConfig, setStaffConfig, applyStaff, staffActionMark, staffRechargeMark, isStaff, canBeStaff, isWeaponStaff, weaponPart, staffCost } =
  await import('../../src/scripts/staff.mjs');
const { applyToItem, extractBaseStats, setBaseCache, setConfig } = await import('../../src/scripts/item-config.mjs');
const { itemKind } = await import('../../src/scripts/config.mjs');

// -- marking ---------------------------------------------------------------------
const item = new Item({
  name: 'Staff of Fire', type: 'equipment',
  system: { subType: 'other', slot: 'slotless', price: { base: 0 }, uses: {}, weight: { value: 0 }, hardness: 0, hp: { base: 0 },
    unidentified: {}, actions: { quarterstaff: { name: 'Quarterstaff' } } },
  flags: {},
});
await setStaffMark(item, true);
check('marked as a staff', isStaff(item) && itemKind(item) === 'staff');
check('charges set to 10', item.system.uses.per === 'charges' && item.system.uses.maxFormula === '10' && item.system.uses.value === 10);
check('physical numbers filled', item.system.weight.value === 5 && item.system.hardness === 5 && item.system.hp.base === 10);

// -- adding spells ---------------------------------------------------------------
check('a non-spell is refused', (await addStaffSpell(item, 'uuid.missing')) === null);
await addStaffSpell(item, 'uuid.hands');
await addStaffSpell(item, 'uuid.fireball');
await addStaffSpell(item, 'uuid.wall');
let cfg = getStaffConfig(item);
cfg.spells[1].charges = 2;
cfg.spells[2].charges = 3;
cfg.spells[1].note = '10d6 damage';
await setStaffConfig(item, { spells: cfg.spells });
check('three rows with cached classes', getStaffConfig(item).spells.length === 3 && getStaffConfig(item).spells[2].classes.wizard === 4);

// -- apply -----------------------------------------------------------------------
await applyStaff(item, { resolveSpell });
const listOf = (doc) => actionsOf(doc);
let actions = listOf(item);
const named = (name) => actions.find((a) => a.name === name);
check('hand-made action kept first', actions[0]._id === 'quarterstaff');
check('one action per spell action (1 + 1 + 2)', actions.filter(staffActionMark).length === 4, actions.map((a) => a.name));
check('single-action spell named with charges', !!named('Fireball (2 charges)') && !!named('Burning Hands (1 charge)'));
check('multi-action spell names each action', !!named('Wall of Fire: Ring (3 charges)') && !!named('Wall of Fire: Line (3 charges)'));
check('charge cost on the action', named('Fireball (2 charges)').uses.cost === '2');
check('save DC is the spell formula', named('Fireball (2 charges)').save.dc === '10 + @sl + @ablMod + @staff.dc');
check('spell DC offset kept', named('Wall of Fire: Line (3 charges)').save.dc === '10 + @sl + @ablMod + @staff.dc + (2)');
check('no DC on an action without a save', !named('Wall of Fire: Ring (3 charges)').save.dc);
check('formulas keep @cl', named('Fireball (2 charges)').damage.parts[0].formula === '(min(10, @cl))d6');
check('note in the footer', named('Fireball (2 charges)').notes.footer.includes('10d6 damage'));
check('action marked with row and level', staffActionMark(named('Fireball (2 charges)')).level === 3);
check('action image from the spell', named('Burning Hands (1 charge)').img === 'Burning Hands.webp');
// Staff of Fire, CL 8, wizard list: wall 4 (3 ch) 400*4*8/3 + fireball 3 (2 ch) 300*3*8/2 + hands 1 200*8 = 9466.67
check('price is twice the cost', item.system.price.base === 18933 && item.cost === 18933, item.cost);
check('caster level written', item.system.cl === 8);
check('aura from the highest spell', item.system.aura.school === 'evo' && item.system.aura.custom === false);
check('charges stay full', item.system.uses.value === 10);
check('unidentified name set', item.system.unidentified.name === 'Staff');
check('one Recharge action, last', actions.filter(staffRechargeMark).length === 1 && staffRechargeMark(actions.at(-1)));
check('Recharge spends no charges', actions.at(-1).uses.cost === '0' && actions.at(-1).name === 'Recharge');
check('the staff flag is not a spell mark on Recharge', !staffActionMark(actions.at(-1)));
const rechargeId = actions.at(-1)._id;
const applied = item.getFlag(ID, 'applied').staff;
check('applied snapshot', applied.rechargeLevel === 4 && applied.rows.length === 3 && applied.rows[2].actionIds.length === 2);

// -- re-apply keeps ids; removing a row drops its actions ----------------------------
const idsBefore = actions.filter(staffActionMark).map((a) => a._id);
await applyStaff(item, { resolveSpell });
actions = listOf(item);
check('re-apply keeps action ids', JSON.stringify(actions.filter(staffActionMark).map((a) => a._id)) === JSON.stringify(idsBefore));
check('re-apply does not stack notes', named('Fireball (2 charges)').notes.footer.length === 1);
check('re-apply keeps one Recharge, same id', actions.filter(staffRechargeMark).length === 1 && actions.find(staffRechargeMark)._id === rechargeId);
check('hand-made action still kept once', actions.filter((a) => a._id === 'quarterstaff').length === 1);
await setStaffConfig(item, { noRecharge: true });
await applyStaff(item, { resolveSpell });
check("can't be recharged: no Recharge action", !listOf(item).some(staffRechargeMark));
await setStaffConfig(item, { noRecharge: false });
await applyStaff(item, { resolveSpell });
actions = listOf(item);
cfg = getStaffConfig(item);
await setStaffConfig(item, { spells: cfg.spells.filter((r) => r.name !== 'Burning Hands') });
await applyStaff(item, { resolveSpell });
actions = listOf(item);
check('removed row loses its action', !named('Burning Hands (1 charge)') && actions.filter(staffActionMark).length === 3);

// -- unresolvable spell keeps its actions, and a warning ------------------------------
const missingRow = getStaffConfig(item).spells.find((r) => r.name === 'Fireball');
const fireballId = named('Fireball (2 charges)')._id;
await applyStaff(item, { resolveSpell: async (uuid) => (uuid === missingRow.uuid ? null : SPELLS[uuid]) });
actions = listOf(item);
check('unresolved row keeps its action', actions.some((a) => a._id === fireballId));
check('unresolved row warns', warnings.some((w) => w.includes('Fireball')));

// -- charges clamp to a lower maximum; the default resolver is fromUuid -----------------
await item.update({ 'system.uses.value': 10 });
await setStaffConfig(item, { maxCharges: 6 });
await applyStaff(item);
check('charges clamp to the new maximum', item.system.uses.value === 6 && item.system.uses.maxFormula === '6');
check('default resolver is fromUuid', fromUuidCalls.includes('uuid.wall'));

// -- unmarking keeps the config ----------------------------------------------------
await setStaffMark(item, false);
check('unmarked', !isStaff(item) && itemKind(item) === null);
check('config survives unmarking', getStaffConfig(item).spells.length === 2);

// -- a weapon that is also a staff (§16.15) ------------------------------------------
const qs = new Item({ name: 'Staff of the Master', type: 'weapon', img: 'qs.webp', system: {
  subType: 'simple', baseTypes: ['Quarterstaff'], price: { base: 8600 }, weight: { value: 4 }, hardness: 10, hp: { base: 10 },
  actions: { atk: { name: 'Attack', actionType: 'mwak' }, atk2: { name: 'Ram', actionType: 'mwak', uses: { cost: '1' } } },
} });
check('a quarterstaff can be made a staff', canBeStaff(qs) && !canBeStaff(new Item({ type: 'weapon', system: { baseTypes: ['Longsword'] } })));
await setStaffMark(qs, true);
check('a weapon staff stays a weapon', isWeaponStaff(qs) && qs.system.subType === 'simple' && qs.system.slot === undefined);
check('its own hardness kept', qs.system.hardness === 10);
check('first time: the weapon part is its price', weaponPart(qs) === 8600);
await addStaffSpell(qs, 'uuid.hands');
await applyStaff(qs, { resolveSpell });
const staffPrice = staffCost(qs).price;
equal('price is weapon plus staff', [qs.system.price.base, qs.cost], [8600, 8600 + staffPrice]);
equal('weapon part without the staff', weaponPart(qs), 8600);
await applyStaff(qs, { resolveSpell });
equal('re-apply does not stack the staff', qs.cost, 8600 + staffPrice);
check("the weapon's Attack spends no charge", listOf(qs).find((a) => a._id === 'atk').uses.cost === '0');
check('an explicit charge cost is kept', listOf(qs).find((a) => a._id === 'atk2').uses.cost === '1');
// enchanting it as a weapon keeps the staff's part, whichever is applied last
await setBaseCache(qs, { ...extractBaseStats(qs), price: 0 });
await setConfig(qs, { enh: 1 });
await applyToItem(qs);
equal('+1 quarterstaff and staff', [qs.cost, weaponPart(qs)], [2300 + staffPrice, 2300]);
await applyStaff(qs, { resolveSpell });
equal('same after the staff Apply', qs.cost, 2300 + staffPrice);
await setStaffMark(qs, false);
equal('no longer a staff', qs.cost, 2300);
check('staff config apart from the weapon config', !!qs.getFlag(ID, 'staffConfig') && qs.getFlag(ID, 'config').spells === undefined);

finish();
