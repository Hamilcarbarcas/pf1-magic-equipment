// Brings items the Foundry v13 version of this module applied up to date.
//
// PF1 v11 stored an item's finished price and weight, so that is what Apply wrote. PF1 v12 stores
// the mundane numbers and adds to them, and its own migration keeps the old total as the mundane
// price. The base stats Apply cached say what it should be. Ammunition's enhancement, masterwork,
// and material, material armor DR, and note ids move to PF1's own fields in the same pass.
// Safe to run twice: a finished item has `applied.price`.

import { MODULE_ID, FLAGS, defaultConfig, itemKind } from './config.mjs';
import { cents } from './calc.mjs';
import { endContext } from './ends.mjs';
import { buildUpdate, getAppliedAbilities, getBaseCache } from './item-config.mjs';
import { storedPrice } from './price.mjs';
import { isWeaponStaff, staffCost } from './staff.mjs';
import { materialId } from './data.mjs';

export const MIGRATED_SETTING = 'items-migrated';

/** Armor DR used to be an entry in this module's list, marked as ours. */
const DEFENSE_MANAGER_ID = 'pf1-defense-manager';
const ARMOR_DR_MARK = 'pf1meMaterial';

/** Bonus types v13 wrote on changes, by what they should have been. */
const OLD_TYPES = { resist: 'resistance', enh: 'enhancement' };

const appliedOf = (item) => item.flags?.[MODULE_ID]?.[FLAGS.applied] ?? null;

/** Whether the item carries a v13 Apply. */
const isOld = (item) => {
  const applied = appliedOf(item);
  return Array.isArray(applied?.abilities) && !applied.price;
};

/** The config that describes what is on the item now, whatever its draft says. */
function appliedConfig(item) {
  const sys = item._source.system;
  const ammo = appliedOf(item).ammo;
  const worn = item.type === 'equipment' ? sys.armor ?? {} : sys;
  return {
    ...defaultConfig(),
    abilities: getAppliedAbilities(item),
    enh: Number(ammo?.enh ?? worn.enh) || 0,
    masterwork: ammo?.masterwork ?? sys.masterwork === true,
    materialKey: materialId(ammo?.materialKey ?? worn.material?.normal?.value),
    addonKey: materialId(ammo?.addonKey ?? worn.material?.addon?.[0]),
    rename: false,
    setAura: false,
  };
}

/** What v13 stored about its last Apply, in today's terms. */
function previous(item, config) {
  const { changes = {}, contextNotes = {} } = item._source.system;
  const applied = appliedOf(item);
  const texts = new Set(applied.contextNoteTexts ?? []);
  const changeIds = (applied.changeIds ?? []).filter((id) => id in changes);
  // The world was first loaded without our id keeper: find our changes by what they say.
  if (changeIds.length < (applied.changeIds?.length ?? 0)) {
    const { update } = buildUpdate(item, { base: getBaseCache(item), config, prev: {} });
    for (const ours of Object.values(update.system.changes ?? {})) {
      const match = Object.entries(changes).find(([id, c]) => !changeIds.includes(id)
        && c.target === ours.target && c.formula === ours.formula && [ours.type, OLD_TYPES[ours.type]].includes(c.type));
      if (match) changeIds.push(match[0]);
    }
  }
  return {
    ...applied,
    changeIds,
    contextNoteIds: Object.entries(contextNotes).filter(([, note]) => texts.has(note.text)).map(([id]) => id),
  };
}

/** pf1-defense-manager's entries without the armor DR we kept there, or undefined when there was none. */
function withoutArmorDR(item) {
  const raw = item._source.flags?.[DEFENSE_MANAGER_ID]?.defenses;
  let entries = raw;
  if (typeof raw === 'string') {
    try { entries = JSON.parse(raw); } catch { return undefined; }
  }
  entries = Object.values(entries ?? {});
  const kept = entries.filter((entry) => !entry?.[ARMOR_DR_MARK]);
  if (kept.length === entries.length) return undefined;
  return kept.length ? JSON.stringify(kept) : _del;
}

/** Set a staff's share of a weapon's price apart from the weapon's own. */
function splitStaffPrice(item, update) {
  const applied = appliedOf(item);
  update.flags[MODULE_ID][FLAGS.applied].staffPrice = staffCost(item).price;
  if (applied.staff?.weaponPrice !== undefined) {
    foundry.utils.setProperty(update.flags[MODULE_ID][FLAGS.applied], 'staff.weaponPrice', _del);
  }
}

/** The update for an item v13 applied. */
function appliedUpdate(item) {
  const config = appliedConfig(item);
  const base = getBaseCache(item);
  const { update: full } = buildUpdate(item, { base, config, prev: previous(item, config) });
  const applied = full.flags[MODULE_ID][FLAGS.applied];
  // An end's cost was worked out from the whole weapon, which is changing in this same pass.
  delete applied.end;
  Object.assign(applied, { weaponPrice: _del, contextNoteTexts: _del, ammo: _del });

  // Only what moved: the other numbers Apply writes are on the item already, and may have been
  // changed by hand since.
  const { price, weight, unidentified, dr, changes, contextNotes } = full.system;
  const system = { price, weight, unidentified };
  for (const [key, value] of Object.entries({ dr, changes, contextNotes })) if (value !== undefined) system[key] = value;
  if (itemKind(item) === 'ammo') {
    const { enh, masterwork, material } = full.system;
    Object.assign(system, { enh, masterwork, material });
  }
  const update = { system, flags: { [MODULE_ID]: { [FLAGS.applied]: applied } } };
  const defenses = withoutArmorDR(item);
  if (defenses !== undefined) update.flags[DEFENSE_MANAGER_ID] = { defenses };
  if (isWeaponStaff(item)) splitStaffPrice(item, update);
  return update;
}

/** The update for a weapon that is a staff and was never applied as a weapon, or null. */
function staffUpdate(item) {
  const applied = appliedOf(item);
  const own = applied?.staff?.weaponPrice ?? applied?.weaponPrice;
  if (!isWeaponStaff(item) || own === undefined) return null;
  const update = {
    system: { price: { base: Number(own) || 0, unit: pf1.config.currency.standard } },
    flags: { [MODULE_ID]: { [FLAGS.applied]: { weaponPrice: _del } } },
  };
  splitStaffPrice(item, update);
  return update;
}

/** The update for a plain double weapon whose other end was applied: that end's cost is on it, or null. */
function weaponUpdate(item) {
  const context = endContext(item);
  if (!context || context.parent) return null;
  const { others } = context;
  if (!others.cost && !others.weight) return null;
  // The end is migrated with the weapon, so one that still looks old means this wasn't done.
  const api = game.modules.get('pf1-equipment-profiles').api.double;
  if (!api.endChildrenOf(item).some(isOld)) return null;
  const sys = item._source.system;
  return {
    system: {
      price: { base: Math.max(0, cents(storedPrice(sys.price) - others.cost)), unit: pf1.config.currency.standard },
      weight: { value: Math.max(0, (Number(sys.weight?.value) || 0) - others.weight) },
    },
  };
}

/**
 * One item's update.
 * @returns {{ update?: object, problem?: string }|null} null when there is nothing to do
 */
function itemUpdate(item) {
  const old = isOld(item);
  if (old && !getBaseCache(item)) return { problem: 'no base item: link one and Apply' };
  const update = old ? appliedUpdate(item) : staffUpdate(item) ?? weaponUpdate(item);
  if (!update) return null;
  if (!foundry.utils.isEmpty(item._source.system._pending)) return { problem: 'not migrated by PF1 yet' };
  return { update: { _id: item.id, ...update } };
}

/**
 * Update stored items in the world, and optionally in unlocked compendiums.
 *
 * @param {object} [options]
 * @param {boolean} [options.dryRun=true] - Only report what would change.
 * @param {boolean} [options.packs=false] - Include every unlocked Item and Actor compendium.
 * @returns {Promise<object[]>} One row per item: the stored price before and after, and any problem.
 */
export async function migrate({ dryRun = true, packs = false } = {}) {
  if (!game.user.isGM) return [];
  const rows = [];

  const run = async (where, items, commit) => {
    const updates = [];
    for (const item of items) {
      let result = null;
      try {
        result = itemUpdate(item);
      } catch (err) {
        console.error(`${MODULE_ID} | ${item.uuid}`, err);
        result = { problem: err.message };
      }
      if (!result) continue;
      const { update, problem = '' } = result;
      const price = storedPrice(item._source.system.price);
      rows.push({ where, item: item.name, price, base: update?.system?.price?.base ?? price, problem });
      if (update) updates.push(update);
    }
    if (updates.length && !dryRun) await commit(updates);
  };
  const onActor = (where, actor, items = [...actor.items]) =>
    run(where, items, (updates) => actor.updateEmbeddedDocuments('Item', updates));

  await run('World items', [...game.items], (updates) => Item.implementation.updateDocuments(updates));
  for (const actor of game.actors) await onActor(`Actor: ${actor.name}`, actor);
  for (const scene of game.scenes) {
    for (const token of scene.tokens) {
      if (token.actorLink || !token.actor) continue;
      // Only the items the token stores itself; the rest are the world actor's.
      const own = new Set((token.delta?._source.items ?? []).map((i) => i._id));
      await onActor(`Token: ${token.name} (${scene.name})`, token.actor, token.actor.items.filter((i) => own.has(i.id)));
    }
  }

  if (packs) {
    for (const pack of game.packs) {
      if (pack.locked || !['Item', 'Actor'].includes(pack.documentName)) continue;
      const docs = await pack.getDocuments();
      const where = `Compendium: ${pack.collection}`;
      if (pack.documentName === 'Item') {
        await run(where, docs, (updates) => Item.implementation.updateDocuments(updates, { pack: pack.collection }));
      } else {
        for (const actor of docs) await onActor(`${where} / ${actor.name}`, actor);
      }
    }
  }

  if (rows.length) console.table(rows);
  return rows;
}

/** Update this world the first time the active GM loads it, after PF1's own migration. */
export async function migrateWorldOnce() {
  if (!game.users.activeGM?.isSelf || game.settings.get(MODULE_ID, MIGRATED_SETTING)) return;
  if (pf1.migrations.check().need) {
    await new Promise((resolve) => {
      const id = Hooks.on('pf1.migration.finished', ({ scope } = {}) => {
        if (scope !== 'world') return;
        Hooks.off('pf1.migration.finished', id);
        resolve();
      });
    });
  }
  const rows = await migrate({ dryRun: false });
  await game.settings.set(MODULE_ID, MIGRATED_SETTING, true);
  if (rows.length) console.log(`${MODULE_ID} | Updated ${rows.filter((row) => !row.problem).length} items from Foundry v13.`);
}
