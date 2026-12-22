// Per-item state: the live "draft" config (flags), the linked base item and its
// numeric fallback cache, and the Apply step that writes the easy-bucket stats to
// the weapon's native fields.

import { MODULE_ID, FLAGS, defaultConfig, loc, MERCIFUL_CONDITIONAL, itemKind } from './config.mjs';
import { computeDerived, buildMagicName } from './calc.mjs';
import { storedPrice } from './price.mjs';
import { actionsOf, isStaff, staffCost, staffActionMark, staffRechargeMark } from './staff.mjs';
import { getHandler } from './ability-handlers.mjs';
import { materialId } from './data.mjs';
import { endContext } from './ends.mjs';

/** Read the merged config off an item (defaults ∪ stored). */
export function getConfig(item) {
  const stored = item?.getFlag(MODULE_ID, FLAGS.config) ?? {};
  const cfg = { ...defaultConfig(), ...stored };
  cfg.abilities = Array.isArray(cfg.abilities) ? cfg.abilities.map((r) => ({ ...r })) : [];
  return cfg;
}

/**
 * Merge a partial into the stored config. Arrays (abilities) are replaced
 * wholesale by Foundry's flag merge, which is what we want.
 */
export function setConfig(item, partial) {
  return item.setFlag(MODULE_ID, FLAGS.config, partial);
}

/**
 * Pull the base stats we care about off a resolved item document. Read from the stored data:
 * PF1 works masterwork, material, and enhancement into the prepared numbers. A stored number that
 * matches PF1's default isn't there at all.
 */
export function extractBaseStats(doc) {
  const sys = doc?._source?.system ?? {};
  const stats = {
    price: storedPrice(sys.price),
    weight: sys.weight?.value ?? 0,
    hardness: sys.hardness ?? 0,
    hpBase: sys.hp?.base ?? 10,
    name: doc?.name ?? '',
  };
  // Armor and shields carry four more numbers the material adjusts. `dex` is null
  // for unlimited max Dex, which must survive the round-trip as null.
  const kind = itemKind(doc);
  if (kind === 'armor' || kind === 'shield') {
    stats.armorValue = sys.armor?.value ?? 0;
    stats.maxDex = sys.armor?.dex ?? null;
    stats.acp = sys.armor?.acp ?? 0;
    stats.asf = sys.spellFailure ?? 0;
  }
  return stats;
}

/** Cache a numeric baseline so Apply survives the base item going missing. */
export function setBaseCache(item, stats) {
  return item.setFlag(MODULE_ID, FLAGS.baseCache, stats);
}

export function getBaseCache(item) {
  return item?.getFlag(MODULE_ID, FLAGS.baseCache) ?? null;
}

/**
 * The compendium item this one was imported from, if any. Foundry stamps
 * `_stats.compendiumSource` on import and on a drop from a compendium, and it rides
 * along when the item is copied between actors.
 */
export function compendiumSourceOf(item) {
  return item?._stats?.compendiumSource || null;
}

/**
 * Whether the item should get its compendium source linked as the base: nothing
 * linked or cached, never applied, the GM hasn't cleared the base, and the item reads
 * as mundane. An enhancement bonus or caster level means it's already magic;
 * masterwork or a special material means its base isn't what the source is.
 */
function autoBaseEligible(item, cfg) {
  if (item?.pack || cfg.baseUuid || cfg.noAutoBase || getBaseCache(item)) return false;
  if (item?.getFlag(MODULE_ID, FLAGS.applied)) return false;
  const sys = item?._source?.system ?? {};
  const worn = item?.type === 'equipment';
  const enh = worn ? sys.armor?.enh : sys.enh;
  const material = worn ? sys.armor?.material : sys.material;
  if ((Number(enh) || 0) > 0 || (Number(sys.cl) || 0) > 0) return false;
  if (sys.masterwork || material?.normal?.value || material?.addon?.length) return false;
  return true;
}

/** Items already tried this session, so an unresolvable source isn't refetched every render. */
const autoLinkTried = new Set();

/**
 * Link the item's compendium source as its base, if it qualifies (see
 * autoBaseEligible) and the source resolves to an item of the same kind. One update,
 * so one re-render. Returns true when it linked.
 */
export async function autoLinkBase(item) {
  if (!autoBaseEligible(item, getConfig(item))) return false;
  const uuid = compendiumSourceOf(item);
  if (!uuid || autoLinkTried.has(item.uuid)) return false;
  autoLinkTried.add(item.uuid);
  const doc = await fromUuid(uuid).catch(() => null);
  if (!(doc instanceof Item) || itemKind(doc) !== itemKind(item)) return false;
  await item.update({
    [`flags.${MODULE_ID}.${FLAGS.config}.baseUuid`]: uuid,
    [`flags.${MODULE_ID}.${FLAGS.baseCache}`]: extractBaseStats(doc),
  });
  return true;
}

/**
 * The abilities that were live as of the last Apply (read by the engine), each as
 * `{ key, params }`. Tolerates the older string-only snapshot format.
 */
export function getAppliedAbilities(item) {
  const applied = item?.getFlag(MODULE_ID, FLAGS.applied);
  const arr = Array.isArray(applied?.abilities) ? applied.abilities : [];
  // `kind` was added when armor landed; snapshots written before that are weapons.
  const kind = itemKind(item);
  const fallback = kind && kind !== 'ammo' ? kind : 'weapon';
  return arr
    .map((a) => (typeof a === 'string'
      ? { key: a, kind: fallback, params: {} }
      : { key: a?.key, kind: a?.kind ?? fallback, params: a?.params ?? {} }))
    .filter((a) => a.key);
}

/**
 * An ammunition item's enhancement bonus, masterwork, and materials, or null for another item.
 * DESIGN.md §14.4
 * @returns {{ enh: number, masterwork: boolean, materialKey: string, addonKey: string }|null}
 */
export function getAmmoStats(item) {
  if (itemKind(item) !== 'ammo') return null;
  const sys = item.system;
  return {
    enh: Math.max(0, Number(sys.enh) || 0),
    masterwork: sys.masterwork === true,
    materialKey: materialId(sys.material?.normal?.value),
    addonKey: materialId([...(sys.material?.addon ?? [])][0]),
  };
}

/**
 * Link a base item by uuid (from a drop). Resolves it, stores the uuid, and
 * refreshes the fallback cache. Returns the resolved item's name, or null.
 */
export async function setBaseItem(item, uuid) {
  const doc = await fromUuid(uuid).catch(() => null);
  if (!doc || !(doc instanceof Item)) return null;
  const stats = extractBaseStats(doc);
  await setConfig(item, { baseUuid: uuid });
  await setBaseCache(item, stats);
  return stats.name;
}

/**
 * Remove the base link and its cache. `noAutoBase` stops the compendium source being
 * linked again, so a cleared base stays cleared.
 */
export async function clearBaseItem(item) {
  await setConfig(item, { baseUuid: '', noAutoBase: true });
  await item.unsetFlag(MODULE_ID, FLAGS.baseCache);
}

/**
 * Resolve the base stats for a recompute: prefer the live linked item, fall back
 * to the cached numbers. Returns null if neither is available.
 */
export async function resolveBase(item) {
  const cfg = getConfig(item);
  if (cfg.baseUuid) {
    const doc = await fromUuid(cfg.baseUuid).catch(() => null);
    if (doc instanceof Item) {
      const stats = extractBaseStats(doc);
      // opportunistically refresh the cache while we have the live doc
      setBaseCache(item, stats).catch(() => {});
      return stats;
    }
  }
  return getBaseCache(item);
}

/**
 * The whole weapon's base stats, for pricing an end's material (§15): its linked base, else the
 * weapon itself while it is still mundane.
 */
export function objectBase(parent) {
  if (!parent) return null;
  return getBaseCache(parent) ?? (autoBaseEligible(parent, getConfig(parent)) ? extractBaseStats(parent) : null);
}

/** Stored entries of one of the item's record fields, as `[id, data]` pairs. */
const entriesOf = (item, field) => Object.entries(item._source.system?.[field] ?? {});

/**
 * Material armor DR (adamantine, Kanthaal) as a DR/- row in the armor's own damage reduction,
 * which counts while it is worn. `prev` is the row's formula from the last Apply, so a re-apply
 * replaces only ours. See DESIGN §13.4.
 */
function writeArmorDR(item, update, armorDR, prev) {
  const rows = [...(item._source.system?.dr ?? [])];
  const at = prev ? rows.findIndex((row) => row.formula === prev && !row.types?.length) : -1;
  if (!armorDR && at < 0) return;
  if (at >= 0) rows.splice(at, 1);
  if (armorDR) rows.push({ formula: armorDR, types: [] });
  update.system.dr = rows;
}

/**
 * Swap our entries in one of the item's record fields (changes, context notes) for new ones.
 * @returns {string[]} the new entries' ids
 */
function replaceEntries(item, update, field, prevIds, entries) {
  const record = {};
  for (const [id] of entriesOf(item, field)) if (prevIds.includes(id)) record[id] = _del;
  const ids = [];
  for (const entry of entries) {
    const id = foundry.utils.randomID(8);
    // PF1 keeps a change's id on it too; a context note has no such field.
    record[id] = field === 'changes' ? { ...entry, _id: id } : entry;
    ids.push(id);
  }
  if (Object.keys(record).length) update.system[field] = record;
  return ids;
}

/**
 * The update that makes an item what a config says, computed from its base stats. Ability
 * *effects* (the hard bucket) are handled elsewhere at use-time and are not part of it.
 * @param {object} args
 * @param {object} args.base - see calc.BaseStats
 * @param {object} args.config - see config.defaultConfig
 * @param {object} [args.prev] - what the last Apply stored, for the entries to replace
 * @returns {{ update: object, derived: object }}
 */
export function buildUpdate(item, { base, config, prev = item.getFlag(MODULE_ID, FLAGS.applied) ?? {} }) {
  const kind = itemKind(item) ?? 'weapon';
  const end = endContext(item);
  const d = computeDerived({ item, base, config, end, object: objectBase(end?.parent) });

  // Materialize the "applied" ability set the use-time engine reads. Draft edits
  // don't affect combat until this snapshot is written. Each entry carries its
  // catalog kind and its parameters (e.g. Bane's designated creature type).
  const appliedAbilities = (config.abilities ?? [])
    .filter((r) => r.key)
    .map((r) => ({ key: r.key, kind: r.kind ?? kind, params: r.params ?? {} }));

  const applied = {
    abilities: appliedAbilities,
    // Written whole: an old entry left in place would be merged with the new one.
    price: _replace(d.lines),
    // A weapon that is also a staff is priced as both (§16.15).
    staffPrice: isStaff(item) ? staffCost(item).price : 0,
  };
  const unit = pf1.config.currency.standard;
  const update = {
    system: {
      // The mundane price and weight: PF1 and price.mjs add the rest.
      price: { base: d.price, unit },
      weight: { value: d.weight },
      hardness: d.hardness,
      hp: { base: d.hpBase },
      unidentified: { price: { base: d.price, unit } },
      masterwork: d.masterwork,
    },
    flags: { [MODULE_ID]: { [FLAGS.applied]: applied } },
  };
  const material = { normal: { value: d.materialKey }, addon: d.addonKey ? [d.addonKey] : [] };

  // The enhancement bonus lives in a different place per kind. For a shield it is
  // an AC bonus only: it is deliberately NOT carried into the bash attack, which
  // needs its own weapon enchantment (see config.catalogKinds).
  if (item.type === 'equipment') {
    update.system.armor = { enh: d.enh, value: d.armorValue, dex: d.maxDex, acp: d.acp, material };
    update.system.spellFailure = d.asf;
  } else {
    update.system.enh = d.enh > 0 ? d.enh : null;
    update.system.material = material;
  }
  if (d.end) applied.end = d.end;

  applied.armorDR = d.armorDR > 0 ? String(d.armorDR) : '';
  writeArmorDR(item, update, applied.armorDR, prev.armorDR);

  // Native writes onto the item's actions, for weapons and a shield's bash action,
  // which picks up weapon-catalog abilities:
  //  - DR alignment (Holy/Unholy/Anarchic/Axiomatic → good/evil/chaotic/lawful).
  //    Nothing stored = inherit, true = aligned.
  //  - Merciful's "deal lethal" conditional, which must live on the action to show
  //    as a toggle in the attack dialog.
  //  - effect notes (condition-on-hit).
  // All three are weapon-catalog abilities, so only weapon-kind rows are consulted, and
  // only what this or the last Apply set is touched.
  //
  // Ammunition gets none of the item-side writes below: its abilities act
  // only through the engine when it is fired (§14.5). Its rows are left out here.
  const effectRows = kind === 'ammo' ? [] : appliedAbilities;
  const weaponRows = effectRows.filter((a) => a.kind === 'weapon');
  const ALIGN_MAP = { Holy: 'good', Unholy: 'evil', Anarchic: 'chaotic', Axiomatic: 'lawful' };
  const newAxes = [...new Set(weaponRows.map((a) => ALIGN_MAP[a.key]).filter(Boolean))];
  const prevAxes = prev.alignedAxes ?? [];
  const wantMerciful = weaponRows.some((a) => a.key === 'Merciful');

  // Effect-note enrichers (condition-on-hit) from weapon handlers; boolean flags from any
  // handler (Fortuitous on a weapon, Wild on armor or a shield).
  const newEffectNotes = [];
  const desiredFlags = [];
  for (const { key, kind: k } of weaponRows) {
    const h = getHandler(key, k);
    if (h?.effectNote) {
      const t = typeof h.effectNote === 'function' ? h.effectNote() : h.effectNote;
      if (t) newEffectNotes.push(t);
    }
  }
  for (const { key, kind: k } of effectRows) {
    const flag = getHandler(key, k)?.booleanFlag;
    if (flag && !desiredFlags.includes(flag)) desiredFlags.push(flag);
  }
  const prevEffectNotes = prev.effectNotes ?? [];

  const current = actionsOf(item);
  const actions = {};
  for (const a of current) {
    // A staff's spell and Recharge actions aren't the weapon's (§16.15).
    if (staffActionMark(a) || staffRechargeMark(a)) continue;
    const change = {};
    for (const axis of new Set([...prevAxes, ...newAxes])) {
      (change.alignments ??= {})[axis] = newAxes.includes(axis) ? true : _del;
    }
    const toggles = Object.entries(a.conditionals ?? {}).filter(([, cond]) => cond.name === MERCIFUL_CONDITIONAL);
    if (wantMerciful && !toggles.length) {
      const id = foundry.utils.randomID(8);
      change.conditionals = { [id]: { _id: id, name: MERCIFUL_CONDITIONAL, default: false, modifiers: {} } };
    } else if (!wantMerciful && toggles.length) {
      change.conditionals = Object.fromEntries(toggles.map(([id]) => [id, _del]));
    }
    if (newEffectNotes.length || prevEffectNotes.length) {
      const own = (a.notes?.effect ?? []).filter((n) => !prevEffectNotes.includes(n));
      change.notes = { effect: [...new Set([...own, ...newEffectNotes])] };
    }
    if (Object.keys(change).length) actions[a._id] = change;
  }
  applied.alignedAxes = newAxes;
  applied.merciful = wantMerciful;
  applied.effectNotes = newEffectNotes;
  applied.booleanFlags = desiredFlags;

  // PF1 boolean item flags (e.g. Fortuitous), stored as a list.
  const prevFlags = prev.booleanFlags ?? [];
  if (desiredFlags.length || prevFlags.length) {
    const own = [...(item._source.system?.flags?.boolean ?? [])].filter((flag) => !prevFlags.includes(flag));
    update.system.flags = { boolean: [...new Set([...own, ...desiredFlags])] };
  }

  // Actor-facing abilities: item-level changes + context notes (gathered while the
  // item is equipped). This is the primary mechanism for armor and shields, where
  // almost every ability is a passive worn bonus rather than a use-time injection.
  // Tracked by id so a re-apply removes our old ones without disturbing any
  // the GM added by hand.
  const cfg = { enh: d.enh, config, kind };
  const newChanges = [];
  const newContextNotes = [];
  for (const { key, kind: k } of effectRows) {
    const h = getHandler(key, k);
    for (const { formula, target, type } of h?.itemChanges?.(cfg) ?? []) newChanges.push({ formula, target, type, operator: 'add' });
    for (const n of h?.itemContextNotes?.(cfg) ?? []) newContextNotes.push({ ...n });
  }
  applied.changeIds = replaceEntries(item, update, 'changes', prev.changeIds ?? [], newChanges);
  applied.contextNoteIds = replaceEntries(item, update, 'contextNotes', prev.contextNoteIds ?? [], newContextNotes);

  // Actions an ability adds (Animated's Animate, §12.9). Each is marked with the ability's
  // `kind:key` in its own flags, so a re-apply keeps the existing action (and its id, and any
  // edits to it), adds a missing one, and removes one whose ability is gone. Hand-made actions
  // carry no mark and are never touched.
  const wantActions = new Map();
  for (const { key, kind: k } of effectRows) {
    const [data] = getHandler(key, k)?.itemActions?.(cfg) ?? [];
    if (data) wantActions.set(`${k}:${key}`, data);
  }
  const markOf = (a) => a?.flags?.[MODULE_ID]?.ability ?? null;
  for (const a of current) if (markOf(a) && !wantActions.has(markOf(a))) actions[a._id] = _del;
  let sort = Math.max(0, ...current.map((a) => a.sort ?? 0));
  for (const [mark, data] of wantActions) {
    if (current.some((a) => markOf(a) === mark)) continue;
    const id = foundry.utils.randomID(8);
    actions[id] = {
      ...data, _id: id, sort: (sort += CONST.SORT_INTEGER_DENSITY),
      flags: { ...(data.flags ?? {}), [MODULE_ID]: { ability: mark } },
    };
  }
  if (Object.keys(actions).length) update.system.actions = actions;

  // Optional caster level + aura. Both are recomputed from scratch, so removing the
  // last magic property clears them back to mundane. `auraStrength` and the identify
  // DC are derived by the system from `cl` and are deliberately not written.
  if (config.setAura) {
    update.system.cl = d.aura.cl;
    update.system.aura = { school: d.aura.school, custom: d.aura.custom };
  }

  // Optional renaming: set the identified name to reflect the magic properties,
  // and give the unidentified item the base name (only if it has none yet).
  if (config.rename) {
    const magicName = buildMagicName({ base, config, kind });
    if (magicName) update.name = magicName;
    if (!item._source.system?.unidentified?.name && base.name) {
      update.system.unidentified.name = base.name;
    }
  }

  return { update, derived: d };
}

/** Apply the item's config: recompute from the base and write the item. */
export async function applyToItem(item) {
  const base = await resolveBase(item);
  if (!base) {
    globalThis.ui?.notifications?.warn(loc('PF1ME.BaseItem.Missing'));
    return false;
  }
  const config = getConfig(item);
  const { update, derived } = buildUpdate(item, { base, config });
  await item.update(update);

  // Keep the draft's masterwork flag in sync with what was actually applied,
  // so reopening the section shows the real state.
  if (config.masterwork !== derived.masterwork) {
    await setConfig(item, { masterwork: derived.masterwork }).catch(() => {});
  }
  return true;
}
