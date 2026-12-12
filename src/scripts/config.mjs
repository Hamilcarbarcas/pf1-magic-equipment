// Module-wide constants, flag keys, and small shared helpers.

export const MODULE_ID = 'pf1-magic-equipment';

/**
 * The equipment kinds we augment. A kind decides which ability catalog,
 * price table, masterwork cost and native fields apply — see DESIGN.md §12, §14.
 */
export const KINDS = Object.freeze(['weapon', 'armor', 'shield', 'ammo', 'staff']);

/** Flag keys under this module's namespace on an item. */
export const FLAGS = Object.freeze({
  /** The live "draft" config (see defaultConfig). */
  config: 'config',
  /** Numeric baseline captured from the linked base item, used as a fallback
   *  when the base item can't be resolved at Apply time. */
  baseCache: 'baseCache',
  /** Snapshot written on Apply: the ability effects that are actually "live" and
   *  read by the use-time injection engine. Separate from the draft config so an
   *  unapplied edit never changes combat behavior. */
  applied: 'applied',
  /** A staff's config (§16.3), apart from `config`, which a weapon staff also has. */
  staffConfig: 'staffConfig',
});

/** Base masterwork surcharge (gp) by item kind. From pf1-auto-forge defaults; ammo is RAW, per piece. */
export const MASTERWORK_COST = Object.freeze({ weapon: 300, armor: 150, shield: 150, ammo: 6 });

/**
 * Magic ammunition is priced per batch of this many pieces (RAW), while a PF1 ammo item's
 * price is per piece; the enchanting cost is divided by it. DESIGN.md §14.2
 */
export const AMMO_BATCH = 50;

/** Hard cap on total enhancement equivalent (base enh + bonus-priced abilities). */
export const MAX_ENH_EQUIVALENT = 10;

/** Name of the attack-dialog conditional that suppresses Merciful (deals lethal). */
export const MERCIFUL_CONDITIONAL = 'Deal lethal (Merciful)';

/** A fresh, fully-defaulted config object. */
export function defaultConfig() {
  return {
    /** @type {string} UUID of the linked base (unmodified) item. */
    baseUuid: '',
    /** @type {boolean} the GM cleared the base, so the item's compendium source is
     *  no longer linked automatically (see item-config autoLinkBase). */
    noAutoBase: false,
    /** @type {number} base enhancement bonus, 0–5. */
    enh: 0,
    /** @type {{ kind: string, key: string, category: string, params: object }[]}
     *  ordered ability rows. `kind` names the catalog the key belongs to — a shield
     *  can carry both shield and weapon abilities, and keys collide across catalogs
     *  (Defiant, Ghost Touch, Impervious, …), so a row is only meaningful with it. */
    abilities: [],
    /** @type {string} pf1.registry.materials id (normal material), '' for none. */
    materialKey: '',
    /** @type {string} pf1.registry.materials id (addon material, e.g. alchemical silver), '' for none. */
    addonKey: '',
    /** @type {boolean} the GM's explicit masterwork choice (may be force-set true). */
    masterwork: false,
    /** @type {boolean} on Apply, rename the item to reflect its magic properties
     *  and set the unidentified name to the base item's name. */
    rename: true,
    /** @type {boolean} on Apply, recompute the caster level and aura school from
     *  the enhancement bonus and the abilities' own prerequisites. */
    setAura: true,
  };
}

/** Localize helper with a graceful fallback to the key. */
export function loc(key, data) {
  const g = globalThis.game;
  if (!g?.i18n) return key;
  return data ? g.i18n.format(key, data) : g.i18n.localize(key);
}

/**
 * Which equipment kind an item is, or null if we don't augment it. `equipment`
 * also covers rings, wondrous items and clothing, so the subType check matters;
 * ammunition is a `loot` item of subType `ammo`; a staff is equipment carrying this
 * module's `staff` mark (DESIGN.md §16.3).
 * @returns {'weapon'|'armor'|'shield'|'ammo'|'staff'|null}
 */
export function itemKind(item) {
  if (!item) return null;
  if (item.type === 'weapon') return 'weapon';
  if (item.type === 'loot') return item.system?.subType === 'ammo' ? 'ammo' : null;
  if (item.type !== 'equipment') return null;
  if (item.getFlag?.(MODULE_ID, 'staff') === true) return 'staff';
  const sub = item.system?.subType;
  if (sub === 'armor') return 'armor';
  if (sub === 'shield') return 'shield';
  return null;
}

/** Whether this item is one we augment. */
export function isSupported(item) {
  return itemKind(item) !== null;
}

/**
 * The ability catalogs an item of this kind may draw from, in display order. A
 * shield can be enchanted as both a shield and a weapon (for its bash), so it
 * offers both; its bash picks up the weapon abilities at use time. The shield's
 * enhancement bonus is AC-only and is never injected into the bash attack — that
 * needs its own enchantment and is deliberately not modelled.
 */
export function catalogKinds(kind) {
  if (kind === 'ammo') return ['weapon'];
  return kind === 'shield' ? ['shield', 'weapon'] : [kind];
}

/**
 * The catalog `groups` tag an item's picker is narrowed to, or null for the whole
 * catalog. Ammunition draws from the weapon catalog, limited to the abilities the
 * catalog marks usable on ammunition. DESIGN.md §14.1
 */
export function catalogGroup(kind) {
  return kind === 'ammo' ? 'ammunition' : null;
}
