// The parts of Foundry v14 and PF1 v12 these tests need. Item prices, weights, and materials come
// from PF1's own source, read from a checkout: `PF1_SOURCE`, or `reference/foundryvtt-pathfinder1`
// next to the mods. Everything else is a stand-in.
//
// pathfinder-db's tools/apply_magic_equipment.mjs (v14 line) runs Apply through this file for its exports: keep `Item`,
// `PF1_SOURCE`, and the PF1 setup working without a test around them.

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ID = 'pf1-magic-equipment';

/* -- reporting ------------------------------------------------------------------- */
let failed = 0;
export const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok || detail === '' ? '' : `  (${JSON.stringify(detail)})`}`);
  if (!ok) failed++;
};
export const equal = (label, got, want) => check(label, JSON.stringify(got) === JSON.stringify(want), { got, want });
export function finish() {
  console.log(failed ? `\n${failed} FAILED` : '\nall passed');
  process.exit(failed ? 1 : 0);
}

/* -- Foundry --------------------------------------------------------------------- */
const DELETE = Symbol('delete');
class Replace { constructor(value) { this.value = value; } }
globalThis._del = DELETE;
globalThis._replace = (value) => new Replace(value);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Set) && !(v instanceof Replace);
const plain = (v) => {
  if (v instanceof Replace) return plain(v.value);
  if (v instanceof Set) return [...v];
  if (Array.isArray(v)) return v.map(plain);
  if (!isObject(v)) return v;
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== DELETE && x !== undefined).map(([k, x]) => [k, plain(x)]));
};
/** Apply an update the way a document does: dotted paths, merged objects, `_del`, `_replace`. */
export function merge(target, changes) {
  for (const [path, value] of Object.entries(changes)) {
    if (value === undefined) continue;
    const keys = path.split('.');
    let o = target;
    for (const k of keys.slice(0, -1)) o = isObject(o[k]) ? o[k] : (o[k] = {});
    const last = keys.at(-1);
    if (value === DELETE) delete o[last];
    else if (isObject(value)) o[last] = merge(isObject(o[last]) ? o[last] : {}, value);
    else o[last] = plain(value);
  }
  return target;
}

// Core's Set methods; `map` and `filter` give a Set.
for (const k of ['some', 'every', 'find', 'map', 'filter']) {
  Object.defineProperty(Set.prototype, k, { value(f) { const out = [...this][k](f); return Array.isArray(out) ? new Set(out) : out; } });
}

let ids = 0;
export const lang = JSON.parse(readFileSync(new URL('../../lang/en.json', import.meta.url), 'utf8'));
export const warnings = [];
const format = (k, data = {}) => (lang[k] ?? k).replace(/\{(\w+)\}/g, (_, key) => data[key] ?? '');
/** Any data field: keeps its options, and a schema's or element's inner field. */
class Field { constructor(a, b) { this.inner = b === undefined && a?.constructor === Object && !Object.values(a).some((v) => v instanceof Field) ? null : a; this.options = b ?? (this.inner ? {} : a) ?? {}; } }
globalThis.foundry = {
  utils: {
    randomID: (n = 16) => `${ids++}`.padStart(n, 'x'),
    deepClone: (o) => structuredClone(o),
    escapeHTML: (s) => s.replace(/</g, '&lt;'),
    isEmpty: (o) => o === undefined || o === null || !Object.keys(o).length,
    setProperty: (o, path, value) => {
      const keys = path.split('.');
      for (const k of keys.slice(0, -1)) o = (o[k] ??= {});
      o[keys.at(-1)] = value;
    },
  },
  data: { fields: new Proxy({}, { get: () => Field }) },
  applications: { api: { ApplicationV2: class {}, DialogV2: { wait: async () => null } } },
};
globalThis.CONST = { SORT_INTEGER_DENSITY: 100000 };
globalThis._loc = format;
export const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once: (n, f) => (hooks[n] ??= []).push(f), off() {} };
export const settings = { masterworkMaterials: 'Adamantine, Mithral, Darkwood', showHomebrew: true, rageBuffNames: 'Rage', rageBuffFlags: 'Rage', armorMultiplierToWeapons: false };
globalThis.game = {
  i18n: { localize: (k) => lang[k] ?? k, format },
  modules: new Map(),
  settings: { get: (_ns, key) => settings[key], set: async (_ns, key, value) => { settings[key] = value; } },
  time: { worldTime: 0 }, user: { isGM: true, targets: new Set() }, users: { activeGM: { isSelf: true } },
  items: [], actors: [], scenes: [], packs: [],
};
globalThis.ui = { notifications: { warn: (m) => warnings.push(m), info() {} } };

/* -- PF1 ------------------------------------------------------------------------- */
const candidates = [process.env.PF1_SOURCE, ...['../../../..', '../../../../../FoundryVTT'].map((up) => fileURLToPath(new URL(`${up}/reference/foundryvtt-pathfinder1`, import.meta.url)))];
export const PF1_SOURCE = candidates.find((dir) => dir && existsSync(`${dir}/module/config.mjs`));
if (!PF1_SOURCE) {
  console.log('SKIPPED: no PF1 checkout found; set PF1_SOURCE to one.');
  process.exit(0);
}
/** A source file as plain statements, its imports dropped. */
const code = (file) => readFileSync(`${PF1_SOURCE}/module/${file}`, 'utf8')
  .replace(/^import [\s\S]*?;$/gm, '').replace(/^export \*.*$/gm, '').replace(/^export /gm, '');
const load = (files, names, prelude = '') =>
  new Function(`${prelude}\n${files.map((f) => `{ ${code(f)}\n Object.assign(out, { ${names[files.indexOf(f)]} }); }`).join('\n')}\nreturn out;`
    .replace(/^/, 'const out = {};\n'))();

const config = load(['config.mjs'], ['currency, masterwork, itemEnhancement, armorWeight, armorCost, weaponWeight, weaponCost, costMultipliers'],
  'const Color = { from: () => ({ multiply() { return this; } }) };');
const { merge: mergeCurrency } = load(['utils/currency.mjs'], ['merge']);
const { Material, Materials } = load(['registry/materials.mjs'], ['Material, Materials'],
  'class Registry {} class RegistryEntry { static defineSchema() { return {}; } get id() { return this._id; } }');

/** A schema's defaults with data laid over them. */
function fill(schema, data = {}) {
  const out = {};
  for (const [key, field] of Object.entries(schema)) {
    const value = data[key];
    if (isObject(field.inner) && !(field.inner instanceof Field)) out[key] = fill(field.inner, value);
    else if (field.inner instanceof Field) out[key] = new Set(value ?? field.options.initial ?? []);
    else out[key] = value ?? (typeof field.options.initial === 'function' ? field.options.initial(data) : field.options.initial);
  }
  return out;
}
const materials = new Map();
const addMaterial = (_id, data) => {
  const values = fill(Material.defineSchema(), { ...data, _id });
  values.name = data.name ?? _id[0].toUpperCase() + _id.slice(1);
  materials.set(_id, Object.assign(new Material(), values, { _id }));
};
for (const [id, data] of Object.entries(Materials._defaultData)) addMaterial(id, data);
materials[Symbol.iterator] = () => materials.values();

globalThis.pf1 = {
  config: { ...config, spellSchools: { evo: 'Evocation', con: 'Conjuration', trs: 'Transmutation' }, classCasterType: { bard: 'med' } },
  registry: { materials },
  utils: { currency: { merge: mergeCurrency }, Size: { getKey: () => undefined }, Alignment: { parse: (s) => ({ evil: s.includes('e'), good: s.includes('g') }) } },
  migrations: { check: () => ({ need: false }) },
  models: { components: { MetaChange: class { constructor(data) { Object.assign(this, data); } } } },
};
const { registerMaterials } = await import('../../src/scripts/materials.mjs');
registerMaterials();
for (const fn of hooks['pf1.register.Materials']) fn({ register: (_ns, id, data) => addMaterial(id, data) });

const { PhysicalItemModel } = load(['models/item/abstract/physical-item-model.mjs'], ['PhysicalItemModel'], `
  class ActionItemModel {
    static metadata = {};
    get normalMaterial() { return this.material?.normal?.value || this.baseMaterial; }
    get addonMaterial() { return this.material?.addon || new Set(); }
    get baseMaterial() { return this.material?.base?.value ?? ''; }
    get hasFiniteCharges() { return false; }
  }`);
const model = (file, name) => {
  globalThis.PhysicalItemModelForTest = PhysicalItemModel;
  return load([file], [name], 'const PhysicalItemModel = globalThis.PhysicalItemModelForTest;')[name];
};
const MODELS = {
  weapon: model('models/item/weapon-model.mjs', 'WeaponModel'),
  equipment: model('models/item/equipment-model.mjs', 'EquipmentModel'),
  ammo: model('models/item/ammo-model.mjs', 'AmmoModel'),
};

const { priceComponents, weightComponents } = await import('../../src/scripts/price.mjs');
const { getPriceComponents, getWeightComponents } = PhysicalItemModel.prototype;
PhysicalItemModel.prototype.getPriceComponents = function (...args) { return priceComponents.call(this, getPriceComponents.bind(this), ...args); };
PhysicalItemModel.prototype.getWeightComponents = function (...args) { return weightComponents.call(this, getWeightComponents.bind(this), ...args); };

/* -- documents ------------------------------------------------------------------- */
const record = (values) => Object.assign(new Map(Object.entries(values ?? {})), { find(f) { return [...this.values()].find(f); } });

export class Item {
  constructor({ actor = null, ...data }) {
    this._source = plain({ name: 'Item', flags: {}, system: {}, ...data });
    this._source._id ??= foundry.utils.randomID();
    this.actor = actor;
    actor?.items.set(this.id, this);
  }
  get id() { return this._source._id; }
  get uuid() { return `Item.${this.id}`; }
  get type() { return this._source.type; }
  get name() { return this._source.name; }
  get img() { return this._source.img; }
  get flags() { return this._source.flags; }
  get actions() { return record(this._source.system.actions); }
  /** Prepared data; made fresh each time, as nothing here holds on to it. */
  get system() {
    const src = structuredClone(this._source.system);
    const Model = MODELS[this.type] ?? Object;
    const sys = Object.assign(Object.create(Model.prototype), src, { parent: this, _source: src });
    if (!MODELS[this.type]) return sys;
    const sets = (m) => ({ base: { value: '' }, ...m, normal: { value: '', ...m?.normal }, addon: new Set(m?.addon ?? []) });
    sys.quantity ??= 1; sys.size ??= 'med'; sys.identified ??= true; sys.cl ??= null; sys.uses ??= {};
    sys.price = { base: 0, unit: 'gp', ...src.price };
    sys.unidentified = { ...src.unidentified, price: { base: 0, unit: 'gp', ...src.unidentified?.price } };
    sys.weight = { value: 0, ...src.weight, total: NaN };
    sys.hp = { base: 10, ...src.hp, value: 10 };
    sys.baseTypes = new Set(src.baseTypes ?? []);
    sys.properties = new Set(src.properties ?? []);
    sys.material = sets(src.material);
    if (this.type === 'equipment') {
      sys.armor = { value: 0, dex: null, acp: 0, enh: 0, ...src.armor, material: sets(src.armor?.material) };
      if (!('isArmor' in sys)) sys.isArmor = ['armor', 'shield'].includes(sys.subType);
    }
    sys.masterwork ??= false;
    if ((sys.enh ?? sys.armor?.enh ?? 0) > 0) sys.masterwork = true;
    return sys;
  }
  get cost() { return this.system.getValue({ inLowestDenomination: false, single: true }); }
  get weight() { return this.system.getWeight().one; }
  getFlag(ns, key) { return this.flags[ns]?.[key]; }
  setFlag(ns, key, value) { return this.update({ [`flags.${ns}.${key}`]: value }); }
  async unsetFlag(ns, key) { delete this.flags[ns]?.[key]; return this; }
  async update(changes) { merge(this._source, changes); return this; }
  toObject() { return structuredClone(this._source); }
  static async updateDocuments(updates) { for (const { _id, ...u } of updates) await game.items.find((i) => i.id === _id).update(u); }
}
Item.implementation = Item;
globalThis.Item = Item;

export function actor(data = {}) {
  const items = new Map();
  items.filter = (f) => [...items.values()].filter(f);
  items[Symbol.iterator] = () => items.values();
  return {
    name: 'Actor', type: 'character', flags: {}, system: {}, items,
    async updateEmbeddedDocuments(_type, updates) { for (const { _id, ...u } of updates) await items.get(_id).update(u); },
    ...data,
  };
}
