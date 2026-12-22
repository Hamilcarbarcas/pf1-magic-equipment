// What abilities, materials, and fired ammunition add to attack and damage rolls, and how they get
// past damage reduction in PF1's own Apply Damage dialog.
//
//     node tools/tests/roll.test.mjs

import { pathToFileURL } from 'node:url';
import { ID, Item, actor, check, equal, finish, PF1_SOURCE } from './pf1.mjs';

/* -- the rest of PF1 that rolls and Apply Damage touch ---------------------------------- */
class Collection extends Map {
  *[Symbol.iterator]() { yield* this.values(); }
  first() { return this.values().next().value; }
  some(f) { return [...this.values()].some(f); }
  map(f) { return [...this.values()].map(f); }
  filter(f) { return [...this.values()].filter(f); }
  find(f) { return [...this.values()].find(f); }
}
const setMethod = (name, value) => { if (!Set.prototype[name]) Object.defineProperty(Set.prototype, name, { value }); };
setMethod('equals', function (o) { return this.size === o.size && [...this].every((x) => o.has(x)); });
setMethod('intersects', function (o) { return [...this].some((x) => o.has(x)); });
Object.defineProperty(Array.prototype, 'findSplice', { value(f) { const i = this.findIndex(f); return i < 0 ? null : this.splice(i, 1)[0]; }, configurable: true });
const clone = (o) => {
  if (o === null || typeof o !== 'object') return o;
  if (Array.isArray(o)) return o.map(clone);
  if (o instanceof Set) return new Set(o);
  return Object.assign(Object.create(Object.getPrototypeOf(o)), Object.fromEntries(Object.entries(o).map(([k, v]) => [k, clone(v)])));
};
class AppV2 { constructor(options = {}) { this.options = options; } }
Object.assign(foundry.utils, { Collection, deepClone: clone, mergeObject: Object.assign });
foundry.applications = { api: { ApplicationV2: AppV2, HandlebarsApplicationMixin: (B) => B, DocumentSheetV2: AppV2 }, handlebars: {} };
const types = new Collection([['slashing', 'physical'], ['fire', 'energy'], ['nonlethal', 'misc']]
  .map(([id, category]) => [id, { id, name: id, category, isPhysical: category === 'physical', isEnergy: category === 'energy' }]));
class Part {
  constructor({ types: ids = [], ...rest } = {}) { Object.assign(this, rest); this.types = new Set(ids); }
  get names() { return [...this.types]; }
  get standard() { return new Set([...this.types].map((t) => types.get(t)).filter(Boolean)); }
}
pf1.registry.damageTypes = types;
Object.assign(pf1.config, { damageResistances: { good: 'Good', evil: 'Evil' }, enhancementMaterialPenetration: { 3: ['alchemicalSilver', 'coldIron'] }, savingThrows: {} });
Object.assign(pf1.utils, { deepClone: clone, i18n: { join: (a) => [...a].join(', ') }, internal: { formatResistanceEntry: () => '', callOldHook() {} } });
pf1.models.action = { DamagePartModel: Part };
pf1.dice = {};
pf1.applications = {};
const setting = game.settings.get;
game.settings.get = (ns, key) => (ns === 'pf1' && key !== 'armorMultiplierToWeapons' ? { getActorConfig: () => ({ rules: {} }) } : setting(ns, key));
const { ApplyDamage } = await import(pathToFileURL(`${PF1_SOURCE}/module/applications/apply-damage.mjs`));
pf1.applications.ApplyDamage = ApplyDamage;
globalThis.libWrapper = { register: (_id, path, fn) => {
  const keys = path.split('.');
  const last = keys.pop();
  const owner = keys.reduce((o, k) => o[k], globalThis);
  const original = owner[last];
  owner[last] = function (...args) { return fn.call(this, original.bind(this), ...args); };
} };

await import('../../src/scripts/armor-handlers.mjs');
const engine = await import('../../src/scripts/engine.mjs');
const { addBypassGrant } = await import('../../src/scripts/bypass.mjs');
engine.patchApplyDamage();

/* -- a use, as PF1 runs its hooks ----------------------------------------------------------- */
const owner = actor();
const applied = (abilities, params = {}) => ({ [ID]: { applied: { abilities: abilities.map((key) => ({ key, kind: 'weapon', params })) } } });
const weapon = (system, abilities = [], params) => new Item({ actor: owner, type: 'weapon', name: 'Weapon', system, flags: applied(abilities, params) });
const ammo = (system, abilities = []) => new Item({ actor: owner, type: 'ammo', name: 'Arrow', system, flags: applied(abilities) });

const actionOf = (item, { conditionals = [], ...data } = {}) => ({
  item, actor: owner, actionType: 'mwak', isHealing: false, alignments: {}, damageSources: [],
  normalMaterial: item.system.normalMaterial, addonMaterial: item.system.addonMaterial, enhancementBonus: item.system.enh ?? 0,
  damage: { parts: [{ formula: '1d8', types: new Set(['slashing']) }] },
  conditionals: Object.assign([...conditionals], {}), ...data,
});
/** PF1's own enhancement and masterwork changes, then ours, highest one only. */
function configure(item, { target = 'damage', shared = {}, critCount = 0, critical = 20, action = actionOf(item) } = {}) {
  const { enh, masterwork } = item.system;
  const changes = [];
  if (enh > 0) changes.push({ type: 'enh', operator: 'add', value: enh, flavor: 'own' });
  else if (masterwork && target === 'attack') changes.push({ type: 'enh', operator: 'add', value: 1, flavor: _loc('PF1.Masterwork') });
  const parts = target === 'attack' ? [] : [{ base: '1d8', extra: [], damageType: new Set(['slashing']), type: critCount ? 'crit' : 'normal' }];
  const rollData = { critCount, critMult: critCount ? 3 : 1 };
  const rollOptions = { critical };
  if (target === 'attack') engine.onConfigureAttack(action, {}, rollOptions, { rollData, parts, changes, options: { shared } });
  else engine.onConfigureDamage(action, { shared }, { rollData, parts, changes });
  const best = changes.reduce((a, c) => (c.value > (a?.value ?? 0) ? c : a), null);
  return { bonus: best?.value ?? 0, from: best?.flavor, extra: parts[0]?.extra, added: parts.slice(1).map((p) => `${p.base}:${p.type}`), types: [...(parts[0]?.damageType ?? [])], critical: rollOptions.critical };
}
const aim = (...targets) => { game.user.targets = new Set(targets.map((a) => ({ actor: a }))); };
const orc = { system: { details: { alignment: 'ce' }, traits: { creatureTypes: { standard: new Set(['humanoid']) }, creatureSubtypes: { standard: new Set(['Orc']) } } } };
const goblin = { system: { details: { alignment: 'ne' }, traits: { creatureTypes: { standard: new Set(['humanoid']) }, creatureSubtypes: { standard: new Set(['Goblinoid']) } } } };

// -- energy and bursts -------------------------------------------------------------------------
{
  const sword = weapon({ enh: 1 }, ['FlamingBurst']);
  equal('fire once on the normal roll', configure(sword).added, ['1d6[Flaming Burst]:nonCrit']);
  equal('burst on each extra critical roll, no more fire', [1, 2].map((critCount) => configure(sword, { critCount }).added), [['1d10[Flaming Burst]:crit'], ['1d10[Flaming Burst]:crit']]);
}

// -- Bane and Furious raise the bonus ----------------------------------------------------------------
{
  const bane = weapon({ enh: 1, masterwork: true }, ['Bane'], { creatureType: 'humanoid', subtype: 'orc' });
  aim(orc);
  equal('orc-bane +1: +3 on attack', [configure(bane, { target: 'attack' }).bonus, configure(bane, { target: 'attack' }).from], [3, 'Bane']);
  const hit = configure(bane);
  equal('orc-bane +1: +3 and 2d6 on damage', [hit.bonus, hit.extra], [3, ['2d6[Bane]']]);
  equal('and no 2d6 on a critical\'s extra roll', configure(bane, { critCount: 1 }).extra, []);
  aim(goblin);
  equal('goblin: +1 only', [configure(bane).bonus, configure(bane).extra], [1, []]);
  aim(orc, goblin);
  equal('two targets: +1 only', configure(bane).bonus, 1);
  aim(orc);
  const plain = weapon({ masterwork: true }, ['Bane'], { creatureType: 'humanoid', subtype: 'orc' });
  equal('masterwork isn\'t a bonus to raise', configure(plain, { target: 'attack' }).bonus, 2);
  aim();
}

// -- Keen, Merciful, Holy, a material's own bonus --------------------------------------------------------
{
  equal('Keen doubles 19-20', configure(weapon({ enh: 1 }, ['Keen']), { target: 'attack', critical: 19 }).critical, 17);
  const merciful = weapon({ enh: 1 }, ['Merciful']);
  const roll = configure(merciful);
  equal('Merciful: nonlethal and 1d6', [roll.types, roll.extra], [['slashing', 'nonlethal'], ['1d6[Merciful]']]);
  const action = actionOf(merciful, { conditionals: [{ id: 'c', name: 'Deal lethal (Merciful)' }] });
  const lethal = configure(merciful, { action, shared: { conditionals: ['c'] } });
  equal('deal lethal: neither', [lethal.types, lethal.extra], [['slashing'], []]);
  aim(orc);
  equal('Holy against evil', configure(weapon({ enh: 1 }, ['Holy'])).extra, ['2d6[Holy]']);
  aim();
  equal('kanthaal steel\'s own +1', configure(weapon({ material: { normal: { value: 'kanthaalSteel' } } }), { target: 'attack' }).bonus, 1);
}

// -- ammunition --------------------------------------------------------------------------------------------------
{
  const bow = weapon({ enh: 1, weaponSubtype: 'ranged' }, ['Frost']);
  const plain = ammo({});
  const magic = ammo({ enh: 2, masterwork: true }, ['Flaming', 'Frost']);
  const shared = (...fired) => ({ attacks: fired.map((a) => ({ ammo: { id: a.id } })), chatAttacks: [] });
  const action = actionOf(bow, { actionType: 'rwak' });
  const first = configure(bow, { action, shared: shared(magic, plain) });
  equal('the higher enhancement counts', [first.bonus, first.from], [2, 'Arrow']);
  equal('its fire is added, its frost is the bow\'s already', first.added, ['1d6[Frost]:nonCrit', '1d6[Flaming]:nonCrit']);
  const second = { ...shared(magic, plain), chatAttacks: [{}] };
  equal('the next attack fires the plain arrow', [configure(bow, { action, shared: second }).bonus, configure(bow, { action, shared: second }).added], [1, ['1d6[Frost]:nonCrit']]);
  equal('a roll outside a use', configure(bow, { action }).bonus, 1);
}

// -- a critical rolled later from the card (pf1-critical-effects) ------------------------------------------------------------
{
  const sword = weapon({ enh: 1 });
  const conditional = { id: 'x', name: 'Deal lethal (Merciful)' };
  const action = actionOf(sword, { conditionals: [conditional] });
  engine.addGrant(action, ['Merciful', 'FlamingBurst']);
  const kept = { rollData: {}, shared: {} };
  engine.onKeepCritInputs({ action, shared: { conditionals: ['x'] } }, kept);
  engine.clearGrants(action);
  action.conditionals = [];
  const shared = JSON.parse(JSON.stringify(kept.shared));
  const crit = configure(sword, { action, shared, critCount: 1 });
  equal('granted burst, and the toggle that came with a grant', [crit.added, crit.types], [['1d10[Flaming Burst]:crit'], ['slashing']]);
  equal('the grant is gone again', configure(sword, { action, critCount: 1 }).added, []);
  const none = { rollData: {}, shared: {} };
  engine.onKeepCritInputs({ action, shared: {} }, none);
  equal('nothing to keep', none.shared, {});
}

// -- damage reduction, in PF1's dialog ---------------------------------------------------------------------------------
const trait = () => ({ standard: new Set(), custom: new Set(), total: new Set() });
const foe = ({ dr = [], er = [] } = {}) => {
  const defs = { dr, er, di: trait(), dv: trait(), h: 0, ci: new Set() };
  return { uuid: 'Actor.foe', name: 'Foe', getDefenses: () => defs, system: { traits: { di: defs.di, dv: defs.dv } } };
};
const dr = (amount, ...t) => ({ amount, types: new Set(t) });
/** The damage of a 10-point hit after the target's defenses. */
function apply(action, target, { message, attackIndex, type = 'slashing' } = {}) {
  const instance = Object.assign(new Part({ types: [type] }), { value: 10 });
  const app = new pf1.applications.ApplyDamage({ value: 10, instances: [instance], targets: [target], action, message, attackIndex });
  return app._getTargetDamage(app.targets.first());
}
/** The use's message, as PF1 hands it to our hook. */
function cardOf(action, { attacks = [] } = {}) {
  const chatAttacks = attacks.map(() => ({}));
  const messageData = {};
  engine.onConfigureMessage({ action, item: action.item, actor: owner, shared: {
    messageData, chatAttacks, attacks: attacks.map((a, i) => ({ ammo: { id: a.id }, chatAttack: chatAttacks[i] })),
  } });
  return { flags: { [ID]: { bypass: messageData[`flags.${ID}.bypass`] } } };
}
{
  const steel = actionOf(weapon({}));
  equal('plain steel meets DR/silver', apply(steel, foe({ dr: [dr(5, 'alchemicalSilver')] })), 5);
  const silvered = actionOf(weapon({ material: { addon: ['alchemicalSilver'] } }));
  equal('a silvered steel sword gets past it', apply(silvered, foe({ dr: [dr(5, 'alchemicalSilver')] })), 10);
  const kanthaal = actionOf(weapon({ material: { normal: { value: 'kanthaalSteel' } } }));
  equal('kanthaal counts as cold iron', apply(kanthaal, foe({ dr: [dr(5, 'coldIron')] }), { message: cardOf(kanthaal) }), 10);

  const smite = actionOf(weapon({}));
  addBypassGrant(smite, { ignoreAll: true, sources: ['Smite'] });
  const message = cardOf(smite);
  engine.clearGrants(smite);
  equal('Smite, ended before damage is applied', apply(smite, foe({ dr: [dr(5, 'alchemicalSilver'), dr(10)] }), { message }), 10);

  const reduce = actionOf(weapon({}));
  addBypassGrant(reduce, { overrides: [{ mode: 'erReduce', type: 'fire', amount: 6 }] });
  equal('fire resistance lowered by 6', apply(reduce, foe({ er: [dr(10, 'fire')] }), { message: cardOf(reduce), type: 'fire' }), 6);

  const bow = actionOf(weapon({ weaponSubtype: 'ranged' }), { actionType: 'rwak' });
  const cold = ammo({ material: { normal: { value: 'coldIron' } } });
  const card = cardOf(bow, { attacks: [ammo({}), cold] });
  equal('only the cold iron arrow gets past DR/cold iron', [0, 1].map((attackIndex) => apply(bow, foe({ dr: [dr(5, 'coldIron')] }), { message: card, attackIndex })), [5, 10]);
}

finish();
