// Staves (DESIGN.md §16): the staff mark, its config, adding spells, and Apply, which
// writes the price, caster level, aura, charges, and one action per linked spell.
// Pricing itself is in staff-calc.mjs. Casting at the wielder's caster level and DC
// (§16.6), holding (§16.8) and recharging (§16.9) build on what Apply writes here.

import { MODULE_ID, FLAGS, loc } from './config.mjs';
import { currentPrice, storedPrice } from './price.mjs';
import { computeStaffCost, defaultStaffConfig, newSpellRow, rowLevel, rowCharges } from './staff-calc.mjs';

/** Item flag marking an equipment item as a staff. */
export const STAFF_FLAG = 'staff';

/** RAW physical numbers, set when an item becomes a staff and its own are blank. */
const STAFF_PHYSICAL = Object.freeze({ weight: 5, hardness: 5, hp: 10 });

/** An item marked as a staff: Other equipment, or a weapon that is also a staff (§16.15). */
export function isStaff(item) {
  return (item?.type === 'equipment' || item?.type === 'weapon') && item.getFlag?.(MODULE_ID, STAFF_FLAG) === true;
}

/** A staff that is a weapon (a staff of the master is a +1/+1 quarterstaff), priced as both. */
export function isWeaponStaff(item) {
  return item?.type === 'weapon' && isStaff(item);
}

/**
 * Items that can be made a staff: Other equipment (rods and staves live there), and
 * quarterstaves. Another weapon is made one through the API (`api.staff.mark`).
 */
export function canBeStaff(item) {
  if (item?.type === 'equipment') return item.system?.subType === 'other';
  if (item?.type !== 'weapon') return false;
  return [...(item.system?.baseTypes ?? [])].some((t) => String(t).toLowerCase() === 'quarterstaff');
}

/** The staff config (defaults merged with what is stored). */
export function getStaffConfig(item) {
  const stored = item?.getFlag?.(MODULE_ID, FLAGS.staffConfig) ?? {};
  const base = defaultStaffConfig();
  const cfg = {
    ...base,
    ...Object.fromEntries(Object.keys(base).map((k) => [k, stored[k] ?? base[k]])),
  };
  cfg.spells = Array.isArray(cfg.spells) ? cfg.spells.map((r) => ({ ...r, classes: { ...(r.classes ?? {}) } })) : [];
  cfg.extras = Array.isArray(cfg.extras) ? cfg.extras.map((x) => ({ ...x })) : [];
  return cfg;
}

/** Merge a partial into the stored config. Arrays are replaced whole by the flag merge. */
export function setStaffConfig(item, partial) {
  return item.setFlag(MODULE_ID, FLAGS.staffConfig, partial);
}

/** The class caster types PF1 knows, for the minimum caster level check. */
function casterTypes() {
  return globalThis.pf1?.config?.classCasterType ?? {};
}

/** Price, warnings, and per-row numbers for an item's current config. */
export function staffCost(item, config = getStaffConfig(item)) {
  return computeStaffCost(config, { casterTypes: casterTypes() });
}

/** The fields a spell row caches from its spell document. */
function spellData(doc, uuid) {
  const sys = doc?.system ?? {};
  return {
    uuid: uuid ?? doc?.uuid ?? '',
    name: doc?.name ?? '',
    img: doc?.img ?? '',
    classes: { ...(sys.learnedAt?.class ?? {}) },
    spellLevel: Number(sys.level) || 0,
    school: sys.school ?? '',
    gpValue: Number(sys.materials?.gpValue) || 0,
  };
}

/** Whether a resolved document is a spell item. */
function isSpellDoc(doc) {
  return doc?.documentName === 'Item' && doc.type === 'spell';
}

/**
 * Mark an item as a staff, or clear the mark. Marking also makes it slotless Other
 * equipment with charges, and fills in a staff's weight, hardness, and hit points
 * where the item has none. Clearing keeps the config, so marking again restores it.
 */
export async function setStaffMark(item, on) {
  if (!on) return item.update({ [`flags.${MODULE_ID}.${STAFF_FLAG}`]: false });
  const sys = item._source.system;
  const update = { [`flags.${MODULE_ID}.${STAFF_FLAG}`]: true };
  // A weapon keeps its own type; it is a staff as well (§16.15).
  if (item.type !== 'weapon') Object.assign(update, { 'system.subType': 'other', 'system.slot': 'slotless' });
  if (sys.uses?.per !== 'charges') {
    update['system.uses.per'] = 'charges';
    update['system.uses.maxFormula'] = String(getStaffConfig(item).maxCharges);
    update['system.uses.value'] = getStaffConfig(item).maxCharges;
  }
  if (!(Number(sys.weight?.value) > 0)) update['system.weight.value'] = STAFF_PHYSICAL.weight;
  if (!(Number(sys.hardness) > 0)) update['system.hardness'] = STAFF_PHYSICAL.hardness;
  if (!(Number(sys.hp?.base) > 0)) update['system.hp.base'] = STAFF_PHYSICAL.hp;
  return item.update(update);
}

/**
 * Add a spell by uuid (a drop or the search box). Returns the spell's name, or null
 * when the uuid isn't a spell.
 */
export async function addStaffSpell(item, uuid) {
  const doc = await fromUuid(uuid).catch(() => null);
  if (!isSpellDoc(doc)) return null;
  const cfg = getStaffConfig(item);
  cfg.spells.push(newSpellRow(foundry.utils.randomID(), spellData(doc, uuid)));
  await setStaffConfig(item, { spells: cfg.spells });
  return doc.name;
}

/** "1 charge", "3 charges". */
function chargesLabel(n) {
  return loc(n === 1 ? 'PF1ME.Staff.ChargeOne' : 'PF1ME.Staff.ChargeMany', { n });
}

/** The staff mark on one of its spell actions: { row, source, level }, or null. */
export function staffActionMark(action) {
  // The staff item's own flag of the same name is `true`, not a mark.
  const mark = action?.flags?.[MODULE_ID]?.staff;
  return mark && typeof mark === 'object' ? mark : null;
}

/** Copies of an item's stored actions, in order. */
export function actionsOf(item) {
  return Object.entries(item?._source?.system?.actions ?? {})
    .map(([_id, action]) => ({ ...foundry.utils.deepClone(action), _id }))
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
}

/** Action flag marking a staff's Recharge action (§16.9). */
export const RECHARGE_FLAG = 'staffRecharge';

/** Whether an action is a staff's Recharge action. */
export function staffRechargeMark(action) {
  return action?.flags?.[MODULE_ID]?.[RECHARGE_FLAG] === true;
}

/** Whether an action is one Apply writes (a spell action or Recharge). */
function isAppliedAction(action) {
  return !!staffActionMark(action) || staffRechargeMark(action);
}

/**
 * The Recharge action. Using it never reaches PF1's own use: staff-recharge.mjs takes
 * it over before `ActionUse.process` runs, so it spends no charges and makes no card.
 */
function rechargeAction(id) {
  return {
    _id: id,
    name: loc('PF1ME.Staff.Recharge.Action'),
    img: 'icons/magic/light/beam-rays-blue.webp',
    actionType: 'other',
    activation: { type: 'special', cost: 1, unchained: { type: 'special', cost: 1 } },
    uses: { cost: '0' },
    flags: { [MODULE_ID]: { [RECHARGE_FLAG]: true } },
  };
}

/**
 * One staff action from one of the spell's actions. The spell's formulas keep `@cl`,
 * `@sl`, and `@ablMod`; the save DC becomes the spell formula `10 + @sl + @ablMod`
 * plus `@staff.dc` (the wielder's school DC bonuses) and the spell's own DC offset.
 * staff-cast.mjs puts the wielder's numbers in (§16.6). The charge cost is the row's.
 */
function staffAction(source, { row, level, charges, spellName, spellImg, many, id }) {
  const a = foundry.utils.deepClone(source);
  a._id = id;
  const label = chargesLabel(charges);
  a.name = many ? `${spellName}: ${source.name} (${label})` : `${spellName} (${label})`;
  if (!a.img && spellImg) a.img = spellImg;
  a.uses = { cost: String(charges) };
  if (a.save?.type) {
    const offset = String(a.save.dc ?? '').trim();
    a.save.dc = `10 + @sl + @ablMod + @staff.dc${offset ? ` + (${offset})` : ''}`;
  }
  if (row.note) {
    a.notes ??= {};
    a.notes.footer = [...(a.notes.footer ?? []), row.note];
  }
  a.flags = { ...(a.flags ?? {}), [MODULE_ID]: { ...(a.flags?.[MODULE_ID] ?? {}), staff: { row: row.id, source: source._id, level } } };
  return a;
}

/** A weapon staff's own price as a weapon, without what the staff adds to it (§16.15), in gp. */
export function weaponPart(item) {
  if (item?.type !== 'weapon') return 0;
  const staff = isStaff(item) ? Number(item.flags?.[MODULE_ID]?.[FLAGS.applied]?.staffPrice) || 0 : 0;
  return currentPrice(item) - staff;
}

/** What the item is priced at now as a staff, in gp: a weapon staff's price includes the weapon's. */
export function staffPrice(item) {
  return isWeaponStaff(item) ? currentPrice(item) : storedPrice(item?._source?.system?.price);
}

/** Localized names of the staff's highest-level schools, or one school key. */
function auraFrom(topSchools) {
  if (topSchools.length <= 1) return { school: topSchools[0] ?? '', custom: false };
  const names = topSchools.map((k) => {
    const entry = globalThis.pf1?.config?.spellSchools?.[k];
    return entry ? loc(entry) : k;
  });
  return { school: names.join(', '), custom: true };
}

/**
 * Apply the staff config: refresh each row's cached spell data from the live spell,
 * then write price, caster level, aura, charges, and the spell actions. Idempotent:
 * actions are rebuilt from the links each time, keeping the ids of rows that are still
 * there, and only actions this module marked are replaced. A row whose spell can't be
 * resolved keeps its existing actions and cached data.
 *
 * @param {Item} item
 * @param {{ resolveSpell?: (uuid: string) => Promise<Item|null> }} [options] - the
 *   export's Node run supplies its own resolver; in Foundry it is fromUuid.
 * @returns {Promise<boolean>}
 */
export async function applyStaff(item, { resolveSpell = (uuid) => fromUuid(uuid) } = {}) {
  const config = getStaffConfig(item);
  const unresolved = [];
  const docs = new Map();
  for (const row of config.spells) {
    const doc = row.uuid ? await Promise.resolve(resolveSpell(row.uuid)).catch(() => null) : null;
    if (isSpellDoc(doc)) {
      docs.set(row.id, doc);
      Object.assign(row, spellData(doc, row.uuid));
    } else {
      unresolved.push(row.name || row.uuid || '?');
    }
  }

  const cost = staffCost(item, config);
  const current = actionsOf(item);
  const actions = {};
  // PF1 charges an item's uses to every action by default, a weapon's Attack included:
  // an action of the user's own that names no charge cost spends none of the staff's.
  const kept = current.filter((a) => !isAppliedAction(a));
  for (const a of kept) if (!a.uses?.cost) actions[a._id] = { uses: { cost: '0' } };
  const previous = current.filter((a) => staffActionMark(a));
  const recharge = config.noRecharge === true
    ? []
    : [rechargeAction(current.find(staffRechargeMark)?._id ?? foundry.utils.randomID(8))];
  const idFor = (rowId, sourceId) => previous.find((a) => {
    const m = staffActionMark(a);
    return m.row === rowId && m.source === sourceId;
  })?._id ?? foundry.utils.randomID(8);

  const spellActions = [];
  const appliedRows = [];
  for (const row of config.spells) {
    const level = rowLevel(row, config.spellList);
    const charges = rowCharges(row);
    const doc = docs.get(row.id);
    let own;
    if (doc) {
      const sources = actionsOf(doc);
      own = sources.map((source) => staffAction(source, {
        row, level, charges, spellName: doc.name, spellImg: doc.img, many: sources.length > 1, id: idFor(row.id, source._id),
      }));
    } else {
      own = previous.filter((a) => staffActionMark(a).row === row.id);
    }
    spellActions.push(...own);
    appliedRows.push({ id: row.id, uuid: row.uuid, level, charges, actionIds: own.map((a) => a._id) });
  }

  // Ours go after the item's own actions, each written whole over what the last Apply left.
  let sort = Math.max(0, ...kept.map((a) => a.sort ?? 0));
  for (const a of [...spellActions, ...recharge]) {
    actions[a._id] = _replace({ ...a, sort: (sort += CONST.SORT_INTEGER_DENSITY) });
  }
  for (const a of current) if (isAppliedAction(a) && !actions[a._id]) actions[a._id] = _del;

  const sys = item._source.system;
  const max = Math.max(1, Math.floor(Number(config.maxCharges) || 10));
  const firstApply = !item.getFlag(MODULE_ID, FLAGS.applied)?.staff;
  const value = Number(sys.uses?.value) || 0;
  const aura = auraFrom(cost.topSchools);

  const update = {
    system: {
      cl: cost.cl,
      aura,
      actions,
      uses: {
        per: 'charges',
        maxFormula: String(max),
        value: firstApply && value === 0 ? max : Math.min(value, max),
      },
    },
    flags: {
      [MODULE_ID]: {
        [FLAGS.staffConfig]: { spells: config.spells },
        [FLAGS.applied]: {
          staff: {
            rows: appliedRows,
            cl: cost.cl,
            spellList: config.spellList,
            rechargeLevel: cost.rechargeLevel,
            noRecharge: config.noRecharge === true,
          },
          // A weapon staff keeps its weapon's price; price.mjs adds this to it (§16.15).
          staffPrice: isWeaponStaff(item) ? cost.price : 0,
        },
      },
    },
  };
  if (!isWeaponStaff(item)) update.system.price = { base: cost.price, unit: pf1.config.currency.standard };
  if (!sys.unidentified?.name) update.system.unidentified = { name: loc('PF1ME.Staff.UnidentifiedName') };

  await item.update(update);
  if (unresolved.length) {
    globalThis.ui?.notifications?.warn(loc('PF1ME.Staff.Unresolved', { names: unresolved.join(', ') }));
  }
  return true;
}
