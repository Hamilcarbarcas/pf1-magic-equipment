// Bringing items the Foundry v13 version applied up to date.
//
//     node tools/tests/migrate.test.mjs

import { ID, Item, actor, check, equal, finish, settings, warnings } from './pf1.mjs';

await import('../../src/scripts/armor-handlers.mjs');
const { keepIds } = await import('../../src/common/migration/keep-ids.mjs');
const { migrate, migrateWorldOnce } = await import('../../src/scripts/migrate.mjs');

console.table = () => {};
const applied = (data) => ({ [ID]: { config: { abilities: [] }, ...data } });
const run = async (items, options = { dryRun: false }) => { game.items = items; return migrate(options); };

// -- PF1's converter keeps ids -----------------------------------------------------------------
{
  let n = 0;
  pf1.utils.internal = { addWithUniqueId(parent, data) { const id = `new${n++}`; parent[id] = data; return id; } };
  class BaseItemModel { static migrateData(source) { if (source.links?.charges) source._pending = { ...source._pending, charges: source.links.charges }; return source; } }
  class FeatModel extends BaseItemModel { static migrateData(source) { return super.migrateData(source); } }
  pf1.models.item = { abstract: { BaseItemModel } };
  keepIds();
  const fn = pf1.utils.internal.addWithUniqueId;
  keepIds();
  check('installed once', fn === pf1.utils.internal.addWithUniqueId);
  const out = {};
  equal('ids kept, unusable and repeated ones replaced',
    [{ _id: 'abc' }, { _id: 'abc' }, { text: 'x' }, { _id: 'a b' }].map((d) => fn(out, d)), ['abc', 'new0', 'new1', 'new2']);
  const pending = (source) => FeatModel.migrateData(source)._pending;
  equal('an empty charge link list leaves nothing pending', pending({ links: { charges: [] } }), undefined);
  equal('nor does one already saved', pending({ _pending: { charges: [] } }), undefined);
  equal('other pending conversions stay', pending({ links: { charges: [] }, _pending: { changes: true } }), { changes: true });
  equal('real links stay for PF1', pending({ links: { charges: [{ uuid: 'x' }] } }), { charges: [{ uuid: 'x' }] });
}

// -- a +1 flaming cold iron longsword: v13 wrote 10,330 gp ------------------------------------------
const sword = () => new Item({ type: 'weapon', name: '+1 Flaming Longsword', system: {
  subType: 'martial', weaponSubtype: '1h', price: { base: 10330, unit: 'gp' }, unidentified: { price: { base: 15 } }, weight: { value: 4 },
  hardness: 12, enh: 1, masterwork: true, material: { normal: { value: 'coldIron' } }, cl: 10,
  actions: { atk: { name: 'Attack', notes: { effect: ['mine'] } } },
}, flags: applied({
  // The draft was changed after Apply; only what was applied counts.
  config: { enh: 5, abilities: [], materialKey: '' },
  baseCache: { price: 15, weight: 4, hardness: 10, hpBase: 5, name: 'Longsword' },
  applied: { abilities: [{ key: 'Flaming', kind: 'weapon', params: {} }], weaponPrice: 10330, alignedAxes: [], effectNotes: [], booleanFlags: [], changeIds: [], contextNoteTexts: [] },
}) });
{
  const item = sword();
  check('PF1 alone would charge it twice', item.cost > 10330, item.cost);
  const before = JSON.stringify(item._source);
  const rows = await run([item], {});
  check('dry run changes nothing', JSON.stringify(item._source) === before && rows.length === 1);
  equal('dry run says what it would do', [rows[0].price, rows[0].base], [10330, 15]);
  await run([item]);
  equal('price and weight', [item.cost, item.weight], [10330, 4]);
  equal('numbers changed by hand stay', [item._source.system.hardness, item._source.system.cl, item.name], [12, 10, '+1 Flaming Longsword']);
  equal('actions untouched', item._source.system.actions.atk, { name: 'Attack', notes: { effect: ['mine'] } });
  const flag = item.getFlag(ID, 'applied');
  check('old keys gone', !('weaponPrice' in flag) && !('contextNoteTexts' in flag) && !('ammo' in flag), flag);
  equal('second run finds nothing', (await run([item])).length, 0);
}

// -- armor: changes, notes, DR ----------------------------------------------------------------------
const armor = (changeId = 'chg1') => new Item({ type: 'equipment', name: 'Armor', system: {
  subType: 'armor', equipmentSubtype: 'heavyArmor', price: { base: 20000 }, weight: { value: 50 }, masterwork: true,
  armor: { value: 9, dex: 1, acp: 6, enh: 1, material: { normal: { value: 'adamantine' } } },
  changes: {
    [changeId]: { _id: changeId, formula: '2', target: 'will', type: 'resistance', flavor: 'Mind Buttressing' },
    mine: { _id: 'mine', formula: '2', target: 'fort', type: 'resist' },
  },
  contextNotes: {
    n1: { target: 'will', text: 'Mind Buttressing — immune to possession and mental control.' },
    n2: { target: 'misc', text: 'Restful — 2 hours' },
    n3: { target: 'ac', text: 'mine' },
  },
}, flags: {
  'pf1-defense-manager': { defenses: JSON.stringify([{ name: 'Adamantine', amount: '3', pf1meMaterial: true }, { name: 'Own', amount: '1' }]) },
  ...applied({
    baseCache: { price: 1500, weight: 50, armorValue: 9, maxDex: 1, acp: 6, asf: 35 },
    applied: { abilities: [{ key: 'MindButtressing', kind: 'armor' }, { key: 'Restful', kind: 'armor' }], changeIds: ['chg1'],
      contextNoteTexts: ['Mind Buttressing — immune to possession and mental control.', 'Restful — 2 hours'] },
  }),
} });
for (const [label, id] of [['armor', 'chg1'], ['armor whose change ids were lost', 'other']]) {
  const item = armor(id);
  await run([item]);
  const { changes, contextNotes, dr } = item._source.system;
  equal(`${label}: our change has the right bonus type, once`,
    Object.values(changes).filter((c) => c.target === 'will').map((c) => c.type), ['resist']);
  check(`${label}: hand-made change kept`, !!changes.mine);
  equal(`${label}: notes`, Object.values(contextNotes).map((n) => n.text.slice(0, 6)), ['mine', 'Mind B']);
  equal(`${label}: ids recorded`, item.getFlag(ID, 'applied').contextNoteIds.filter((n) => n in contextNotes).length, 1);
  equal(`${label}: DR moved to the armor`, dr, [{ formula: '3', types: [] }]);
  equal(`${label}: the other module keeps its own entry`, JSON.parse(item.flags['pf1-defense-manager'].defenses).map((d) => d.name), ['Own']);
}

// -- ammunition: enhancement and material lived in our flag --------------------------------------------
{
  const item = new Item({ type: 'ammo', name: 'Arrow', system: { price: { base: 206.05 }, weight: { value: 0.15 } }, flags: applied({
    baseCache: { price: 0.05, weight: 0.15 },
    applied: { abilities: [{ key: 'Flaming', kind: 'weapon' }], ammo: { enh: 1, masterwork: true, materialKey: 'pyresteel', addonKey: '' } },
  }) });
  await run([item]);
  const { enh, masterwork, material } = item._source.system;
  equal('ammo fields', [enh, masterwork, material.normal.value], [1, true, 'pyreSteel']);
  equal('arrow base price', item._source.system.price.base, 0.05);
  check('ammo flag gone', !('ammo' in item.getFlag(ID, 'applied')));
}

// -- a weapon that is a staff ----------------------------------------------------------------------------
const spells = [{ id: 'r', name: 'Burning Hands', uuid: 'x', classes: { wizard: 1 }, spellLevel: 1, charges: 1 }];
const { staffCost } = await import('../../src/scripts/staff.mjs');
{
  const item = new Item({ type: 'weapon', name: 'Staff', system: { weaponSubtype: '2h', price: { base: 0 }, weight: { value: 4 } }, flags: applied({
    staff: true, staffConfig: { spells }, applied: { staff: { weaponPrice: 600, rows: [] } },
  }) });
  const { price } = staffCost(item);
  item._source.system.price.base = 600 + price;
  await run([item]);
  equal('weapon staff: the weapon\'s price, the staff\'s on top', [item._source.system.price.base, item.cost], [600, 600 + price]);
  equal('second run finds nothing', (await run([item])).length, 0);
}

// -- a plain quarterstaff whose other end is +1 -------------------------------------------------------------
{
  const owner = actor();
  const parent = new Item({ actor: owner, type: 'weapon', name: 'Quarterstaff', system: { weaponSubtype: '2h', price: { base: 2300 }, weight: { value: 4 } } });
  const child = new Item({ actor: owner, type: 'weapon', name: 'Off end', system: { weaponSubtype: '2h', price: { base: 0 }, enh: 1, masterwork: true }, flags: applied({
    baseCache: { price: 0, weight: 0 }, applied: { abilities: [], end: { cost: 2300, weight: 0 } },
  }) });
  game.modules.set('pf1-equipment-profiles', { api: { double: {
    parentOf: (i) => (i === child ? parent : null), endChildrenOf: (i) => (i === parent ? [child] : []),
  } } });
  game.actors = [owner];
  await run([]);
  equal('weapon base without the end, same total', [parent._source.system.price.base, parent.cost, child.cost], [0, 2300, 0]);
  equal('second run finds nothing', (await run([])).length, 0);
  game.actors = [];
  game.modules.delete('pf1-equipment-profiles');
}

// -- what it leaves alone ---------------------------------------------------------------------------------------
{
  const plain = new Item({ type: 'weapon', name: 'Dagger', system: { price: { base: 2 } } });
  equal('an item never applied', (await run([plain])).length, 0);
  const lost = sword();
  delete lost._source.flags[ID].baseCache;
  const [row] = await run([lost]);
  check('no base: reported, unchanged', !!row.problem && lost._source.system.price.base === 10330);
  const pending = sword();
  pending._source.system._pending = { actions: true };
  check('PF1 not done: reported', !!(await run([pending]))[0].problem);
}

// -- once per world -------------------------------------------------------------------------------------------------
{
  const item = sword();
  game.items = [item];
  await migrateWorldOnce();
  check('the world runs it once', item.cost === 10330 && settings['items-migrated'] === true);
  game.items = [sword()];
  await migrateWorldOnce();
  check('and not again', game.items[0]._source.system.price.base === 10330);
  check('no warnings', !warnings.length, warnings);
}

finish();
