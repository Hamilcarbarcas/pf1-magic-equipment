// Apply, prices, and weights against PF1's own price code (DESIGN.md §3, §5, §17).
//
//     node tools/tests/price.test.mjs

import { ID, Item, actor, check, equal, finish } from './pf1.mjs';

await import('../../src/scripts/armor-handlers.mjs');
const { applyToItem, setConfig } = await import('../../src/scripts/item-config.mjs');
const { computeCost } = await import('../../src/scripts/calc.mjs');
const { getConfig, getBaseCache, extractBaseStats } = await import('../../src/scripts/item-config.mjs');

const LONGSWORD = { type: 'weapon', name: 'Longsword', system: {
  subType: 'martial', weaponSubtype: '1h', price: { base: 15 }, weight: { value: 4 }, hardness: 10, hp: { base: 5 },
  actions: { atk: { name: 'Attack', actionType: 'mwak', sort: 0 } },
} };
const CHAIN_SHIRT = { type: 'equipment', name: 'Chain Shirt', system: {
  subType: 'armor', equipmentSubtype: 'lightArmor', price: { base: 100 }, weight: { value: 25 },
  armor: { value: 4, dex: 4, acp: 2 }, spellFailure: 20,
} };
const FULL_PLATE = { type: 'equipment', name: 'Full Plate', system: {
  subType: 'armor', equipmentSubtype: 'heavyArmor', price: { base: 1500 }, weight: { value: 50 },
  armor: { value: 9, dex: 1, acp: 6 }, spellFailure: 35,
} };
const BUCKLER = { type: 'equipment', name: 'Buckler', system: {
  subType: 'shield', equipmentSubtype: 'other', price: { base: 5 }, weight: { value: 5 }, armor: { value: 1, acp: 1 }, spellFailure: 5,
} };
const ARROW = { type: 'ammo', name: 'Arrow', system: { subType: 'arrow', price: { base: 0.05 }, weight: { value: 0.15 } } };

const ability = (key, kind = 'weapon', params = {}) => ({ key, kind, category: 'all', params });
async function make(base, config) {
  const item = new Item(structuredClone(base));
  await item.setFlag(ID, 'baseCache', extractBaseStats(item));
  await setConfig(item, config);
  await applyToItem(item);
  return item;
}

const CASES = [
  ['longsword, nothing', LONGSWORD, {}, 15, 4],
  ['masterwork longsword', LONGSWORD, { masterwork: true }, 315, 4],
  ['+1 longsword', LONGSWORD, { enh: 1 }, 2315, 4],
  ['adamantine longsword', LONGSWORD, { materialKey: 'adamantine' }, 3015, 4],
  ['+1 flaming cold iron longsword', LONGSWORD, { enh: 1, materialKey: 'coldIron', abilities: [ability('Flaming')] }, 10330, 4],
  ['alchemical silver longsword', LONGSWORD, { addonKey: 'alchemicalSilver' }, 105, 4],
  ['mithral chain shirt', CHAIN_SHIRT, { materialKey: 'mithral' }, 1100, 12.5],
  ['+1 chain shirt', CHAIN_SHIRT, { enh: 1 }, 1250, 25],
  ['adamantine full plate', FULL_PLATE, { materialKey: 'adamantine' }, 16500, 50],
  ['+1 buckler', BUCKLER, { enh: 1 }, 1155, 5],
  ['+1 arrow', ARROW, { enh: 1 }, 46.05, 0.15],
  ['kanthaal longsword (priceless)', LONGSWORD, { enh: 1, materialKey: 'kanthaalSteel' }, 0, 2],
];
for (const [label, base, config, price, weight] of CASES) {
  const item = await make(base, config);
  equal(label, [item.cost, item.weight], [price, weight]);
  const again = computeCost({ item, base: getBaseCache(item), config: getConfig(item) });
  check(`${label}: nothing left to change`, Math.abs(again.delta) < 0.005, again.delta);
  await applyToItem(item);
  equal(`${label}: applied twice`, [item.cost, item.weight], [price, weight]);
  await setConfig(item, { enh: 0, masterwork: false, materialKey: '', addonKey: '', abilities: [] });
  await applyToItem(item);
  equal(`${label}: removed`, [item.cost, item.weight], [base.system.price.base, base.system.weight.value]);
}

// -- size -------------------------------------------------------------------------------
{
  const large = structuredClone(LONGSWORD);
  large.system.size = 'lg';
  const mult = new Item(large).system.getSizeCostMultiplier();
  const item = await make(large, { enh: 1, materialKey: 'coldIron' });
  // Base and the doubled part grow with size; masterwork, the enhancement, and its surcharge don't.
  equal('large +1 cold iron longsword', item.cost, 30 * mult + 300 + 2000 + 2000);
}

// -- what Apply writes ---------------------------------------------------------------------
{
  const item = await make(FULL_PLATE, { materialKey: 'adamantine' });
  equal('adamantine armor DR in the armor\'s own DR', item._source.system.dr, [{ formula: '3', types: [] }]);
  item._source.system.dr.unshift({ formula: '5', types: ['magic'] });
  await applyToItem(item);
  equal('a DR row of the GM\'s stays', item._source.system.dr.length, 2);
  await setConfig(item, { materialKey: '' });
  await applyToItem(item);
  equal('ours goes with the material', item._source.system.dr, [{ formula: '5', types: ['magic'] }]);
}
{
  const item = await make(CHAIN_SHIRT, { enh: 1, abilities: [ability('Slick', 'armor'), ability('Creeping', 'armor')] });
  const changes = Object.entries(item._source.system.changes);
  equal('skill bonus change', changes.map(([id, c]) => [id === c._id, c.target, c.formula, c.type]), [[true, 'skill.escapeArtist', '5', 'competence']]);
  equal('note on the skill', Object.values(item._source.system.contextNotes).map((n) => n.target), ['skill.stealth']);
  item._source.system.changes.mine = { _id: 'mine', formula: '1', target: 'ac', type: 'dodge' };
  await setConfig(item, { abilities: [] });
  await applyToItem(item);
  equal('removed with the ability, hand-made change kept', Object.keys(item._source.system.changes), ['mine']);
  equal('notes removed', Object.keys(item._source.system.contextNotes), []);
}
{
  const item = await make(LONGSWORD, { enh: 1, abilities: [ability('Holy'), ability('Merciful'), ability('Seeking')] });
  const { atk } = item._source.system.actions;
  equal('Holy aligns the attack', atk.alignments, { good: true });
  equal('Merciful adds its toggle', Object.values(atk.conditionals).length, 1);
  equal('Seeking sets its flag', item._source.system.flags.boolean, ['ignoreMissChance']);
  await applyToItem(item);
  equal('toggle not doubled', Object.values(item._source.system.actions.atk.conditionals).length, 1);
  await setConfig(item, { abilities: [] });
  await applyToItem(item);
  const after = item._source.system.actions.atk;
  equal('all removed', [after.alignments, Object.keys(after.conditionals), item._source.system.flags.boolean], [{}, [], []]);
}

// -- a double weapon kept as two items (§15) --------------------------------------------------
{
  const owner = actor();
  const STAFF = { ...LONGSWORD, name: 'Quarterstaff', actor: owner, system: { ...LONGSWORD.system, weaponSubtype: '2h', price: { base: 0 } } };
  const parent = new Item(STAFF);
  const child = new Item({ ...STAFF, name: 'Off end', system: { ...STAFF.system, price: { base: 0 }, weight: { value: 0 } } });
  game.modules.set('pf1-equipment-profiles', { active: true, api: { double: {
    parentOf: (i) => (i === child ? parent : null), endChildrenOf: (i) => (i === parent ? [child] : []),
  } } });
  await parent.setFlag(ID, 'baseCache', extractBaseStats(parent));
  await child.setFlag(ID, 'baseCache', extractBaseStats(child));
  await setConfig(child, { enh: 1 });
  await applyToItem(child);
  equal('the end\'s work is on the weapon', [parent.cost, child.cost], [2300, 0]);
  await setConfig(parent, { enh: 2 });
  await applyToItem(parent);
  equal('both ends', [parent.cost, child.cost], [8300 + 2300, 0]);
  await setConfig(child, { enh: 0, masterwork: false, addonKey: 'alchemicalSilver' });
  await applyToItem(child);
  equal('one silvered head', parent.cost, 8300 + 90);
  game.modules.delete('pf1-equipment-profiles');
}

finish();
