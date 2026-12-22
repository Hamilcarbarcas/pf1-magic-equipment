// Catalog access: special abilities (bundled, one catalog per equipment kind) and
// special materials (native PF1 registry). Everything the UI/calc needs to
// enumerate and look up options.
//
// Ability keys are NOT unique across kinds — Defiant, Ghost Touch and Impervious
// exist on all three, and the Fortification and Spell Resistance lines exist on
// both armor and shields at different prices. Every lookup therefore takes a kind,
// and anything that persists an ability records the kind alongside the key.

import { WEAPON_ABILITIES } from '../data/weapon-abilities.mjs';
import { ARMOR_ABILITIES } from '../data/armor-abilities.mjs';
import { SHIELD_ABILITIES } from '../data/shield-abilities.mjs';
import { ENH_VALUES } from '../data/enh-values.mjs';
import { HOMEBREW_ABILITIES, HOMEBREW_MATERIAL_IDS, HOMEBREW_MATERIAL_TRAITS } from '../data/homebrew.mjs';
import { MATERIAL_TRAITS } from '../data/material-traits.mjs';
import { showHomebrew } from './settings.mjs';
import { MASTERWORK_COST, itemKind } from './config.mjs';

/** @typedef {import('../data/weapon-abilities.mjs').WEAPON_ABILITIES[number]} Ability */

const CATALOGS = {
  weapon: [...WEAPON_ABILITIES],
  armor: [...ARMOR_ABILITIES],
  shield: [...SHIELD_ABILITIES],
};

// Fold in homebrew additions, tagging every entry with the kind it belongs to so a
// descriptor is self-describing once it leaves its catalog.
for (const kind of Object.keys(CATALOGS)) {
  for (const a of CATALOGS[kind]) a.kind = kind;
}
for (const a of HOMEBREW_ABILITIES) {
  const list = CATALOGS[a.kind];
  if (!list) continue;
  const idx = list.findIndex((x) => x.key === a.key);
  const entry = { ...a, homebrew: true };
  if (idx >= 0) list[idx] = { ...list[idx], ...entry }; // homebrew override of a RAW entry
  else list.push(entry);
}
for (const list of Object.values(CATALOGS)) list.sort((a, b) => a.name.localeCompare(b.name));

const BY_KEY = Object.fromEntries(
  Object.entries(CATALOGS).map(([kind, list]) => [kind, new Map(list.map((a) => [a.key, a]))]),
);

/** Every ability of a kind, including homebrew (unfiltered — for lookups, not pickers). */
export function allAbilities(kind = 'weapon') {
  return CATALOGS[kind] ?? [];
}

/** Look up one ability descriptor. Returns null for an unknown kind/key pair. */
export function getAbility(key, kind = 'weapon') {
  return BY_KEY[kind]?.get(key) ?? null;
}

/**
 * A lightweight catalog for scripts/macros building a selection UI: the ability
 * `key` (what you pass to the roll-bonus setter), display `name`, `kind`, and
 * `category` (`'1'`…`'5'` for bonus-priced, `'fixed'` for flat-cost).
 * @param {'weapon'|'armor'|'shield'} [kind] omit for every kind.
 */
export function listAbilities(kind) {
  const kinds = kind ? [kind] : Object.keys(CATALOGS);
  return kinds.flatMap((k) => CATALOGS[k].map((a) => ({
    key: a.key,
    name: a.name,
    kind: k,
    category: a.costType === 'fixed' ? 'fixed' : String(a.bonus),
    homebrew: a.homebrew === true,
  })));
}

/**
 * The category buckets the UI's first dropdown offers.
 * `+1`…`+5` map to bonus-priced abilities of that enhancement equivalent;
 * `fixed` is the flat-cost abilities; `all` is everything.
 */
export const CATEGORIES = Object.freeze(['all', '1', '2', '3', '4', '5', 'fixed']);

/** Human label for a category value. */
export function categoryLabel(cat, loc) {
  if (cat === 'all') return loc('PF1ME.Category.All');
  if (cat === 'fixed') return loc('PF1ME.Category.Fixed');
  return `+${cat}`;
}

/**
 * Abilities offered in a category bucket, for a picker. Homebrew entries are
 * omitted unless the setting allows them — the catalogs themselves stay complete,
 * so an ability already applied to an item still resolves.
 * @param {string|null} [group] keep only abilities whose catalog `groups` include it
 *   (`'ammunition'` for ammo, see config.catalogGroup). An entry with no `groups` stays.
 */
export function abilitiesInCategory(cat, kind = 'weapon', group = null) {
  const all = CATALOGS[kind] ?? [];
  const visible = all.filter((a) => (showHomebrew() || a.homebrew !== true)
    && (!group || !Array.isArray(a.groups) || a.groups.includes(group)));
  if (cat === 'all') return visible;
  if (cat === 'fixed') return visible.filter((a) => a.costType === 'fixed');
  const bonus = Number(cat);
  return visible.filter((a) => a.costType === 'bonus' && a.bonus === bonus);
}

/**
 * The pricing table a kind uses: shields are priced off the armor table (RAW: shields
 * use armor enhancement costs), ammunition off the weapon table.
 */
export function priceTable(kind = 'weapon') {
  if (kind === 'shield') return 'armor';
  if (kind === 'ammo') return 'weapon';
  return kind;
}

/** The enhancement-value price band for a given total equivalent. */
export function enhBandCost(totalEquivalent, kind = 'weapon') {
  const tableKey = priceTable(kind);
  const table = ENH_VALUES.enhValues[tableKey] ?? ENH_VALUES.enhValues.weapon;
  if (totalEquivalent <= 0) return 0;
  const idx = Math.min(totalEquivalent, table.length) - 1;
  return table[idx] ?? table.at(-1);
}

export function masterworkBaseCost(kind = 'weapon') {
  if (kind === 'ammo') return MASTERWORK_COST.ammo;
  const tableKey = priceTable(kind);
  return ENH_VALUES.masterworkCost[tableKey] ?? ENH_VALUES.masterworkCost.weapon;
}

/* --------------------------------------------------------------------------
 * Special materials — sourced from the native PF1 registry at runtime.
 * ------------------------------------------------------------------------ */

/** Material ids PF1 v12 renamed, for configs stored before it. */
const RENAMED_MATERIALS = { pyresteel: 'pyreSteel' };

/** A stored material id as PF1 names it now. */
export function materialId(key) {
  return RENAMED_MATERIALS[key] ?? key ?? '';
}

/** Get a registry Material by id, or null. */
export function getMaterial(key) {
  if (!key) return null;
  return globalThis.pf1?.registry?.materials?.get(materialId(key)) ?? null;
}

const TRAITS = { ...MATERIAL_TRAITS, ...HOMEBREW_MATERIAL_TRAITS };

/**
 * Rules for a material that the registry can't hold (see `material-traits.mjs`).
 * Takes a registry id or Material; returns {} for none.
 * @returns {import('../data/material-traits.mjs').MaterialTraits}
 */
export function materialTraits(mat) {
  const id = typeof mat === 'string' ? mat : (mat?.id ?? mat?._id);
  return (id && TRAITS[id]) || {};
}

/** Whether a material is one of ours rather than the system's. */
export function isHomebrewMaterial(mat) {
  return HOMEBREW_MATERIAL_IDS.has(mat?.id ?? mat?._id ?? mat);
}

/**
 * Whether a material can be ammunition. PF1's `isAllowed` has no case for ammunition, so this
 * stands in for it: a material with its own per-piece ammunition price, or one allowed
 * on ranged weapons (cold iron, priced as a multiplier). DESIGN.md §14.3
 */
function allowedForAmmo(mat) {
  if (mat.basic) return false;
  return (mat.price?.ammunition ?? 0) > 0 || mat.allowed?.rangedWeapon === true;
}

/** Shared visibility rule for both material selectors. */
function materialVisible(mat, item) {
  if (isHomebrewMaterial(mat) && !showHomebrew()) return false;
  if (itemKind(item) === 'ammo') return allowedForAmmo(mat);
  try {
    return mat.isAllowed(item);
  } catch (_e) {
    return false;
  }
}

/**
 * Materials selectable for a given item: the registry's own compatibility check
 * (`isAllowed`) decides, which already understands armor and shields. Excludes
 * addon materials, which have their own selector. Returns [{ id, name, homebrew }]
 * sorted by name.
 */
export function materialsForItem(item) {
  const reg = globalThis.pf1?.registry?.materials;
  if (!reg) return [];
  const out = [];
  for (const mat of reg) {
    if (mat.addon) continue; // normal materials only; addons handled separately
    if (!materialVisible(mat, item)) continue;
    out.push({ id: mat.id, name: mat.name ?? mat.id, homebrew: isHomebrewMaterial(mat) });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

/**
 * Addon materials selectable for an item (e.g. alchemical silver): addon entries
 * allowed for the item and compatible with the chosen normal material. Returns
 * [{ id, name, homebrew }] sorted by name.
 */
export function addonMaterialsForItem(item, normalKey) {
  const reg = globalThis.pf1?.registry?.materials;
  if (!reg) return [];
  const out = [];
  for (const mat of reg) {
    if (!mat.addon) continue;
    if (!materialVisible(mat, item)) continue;
    try {
      if (normalKey && mat.isValidAddon && mat.isValidAddon(normalKey) === false) continue;
    } catch (_e) {
      continue;
    }
    out.push({ id: mat.id, name: mat.name ?? mat.id, homebrew: isHomebrewMaterial(mat) });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}
