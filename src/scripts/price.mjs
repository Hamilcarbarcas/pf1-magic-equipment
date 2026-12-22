// What a configured item is worth and weighs. PF1 v12 works both out from the item's fields each
// time it needs them: the stored price is the mundane one, and masterwork, material, and
// enhancement are added as separate lines. Its lines don't know our abilities, so Apply stores
// our own and they stand in for PF1's. DESIGN.md §17

import { MODULE_ID, FLAGS } from './config.mjs';
import { getMaterial, materialTraits } from './data.mjs';
import { endContext } from './ends.mjs';

/** PF1's price lines that ours replace. */
const REPLACED = new Set([
  'material.mult', 'masterwork', 'material.cost', 'material.perPound', 'material.enh', 'enh', 'material.addon',
]);

/** PF1's lines for the item's present state, which come last because they scale the whole price. */
const STATE = new Set(['broken', 'timeworn', 'timeworn.depleted']);

const copper = (gp) => Math.round(gp * pf1.config.currency.standardRate);
const appliedOf = (item) => item?.flags?.[MODULE_ID]?.[FLAGS.applied] ?? null;

/** A stored price field (`{ base, unit }`) in gp. */
export function storedPrice(price) {
  const base = Number(price?.base) || 0;
  const { currency } = pf1.config;
  if (!base || !price.unit || price.unit === currency.standard) return base;
  return pf1.utils.currency.merge({ [price.unit]: base }) / currency.standardRate;
}

/** Whether the item's own material makes the whole item priceless. */
const isPriceless = (item) => materialTraits(item.system.normalMaterial).priceless === true;

/** The lines we add to an item's price, in copper, in the shape PF1's own have. */
function ownLines(model) {
  const item = model.parent;
  const applied = appliedOf(item);
  const lines = applied?.price ?? null;
  const out = [];
  const add = (id, label, gp, detail) => {
    if (gp) out.push({ id: `${MODULE_ID}.${id}`, label, detail, type: 'flat', value: copper(gp) });
  };

  if (lines) {
    // The multiplied part of a material's price grows with the item's size, as its base price does.
    const material = (lines.scaled || 0) * model.getSizeCostMultiplier() + (lines.material || 0);
    add('material', getMaterial(model.normalMaterial)?.name ?? 'PF1ME.Cost.Material', material);
    add('masterwork', 'PF1.Masterwork', lines.masterwork);
    const equivalent = lines.equivalent || 0;
    add('enhancement', 'PF1ME.Cost.Enhancement', lines.enhancement, equivalent ? `+${equivalent}` : undefined);
    // A magic quality added in PF1's own Modifications list raises the bonus the item is priced at.
    const virtual = model.getEnhancement().virtual;
    if (virtual > 0) {
      const cost = (n) => (n > 0 ? model.getEnhancementCost(n) : 0);
      const value = cost(equivalent + virtual) - cost(equivalent);
      if (value) out.push({ id: `${MODULE_ID}.mods`, label: 'PF1ME.Cost.Modifications', detail: `+${virtual}`, type: 'flat', value });
    }
  }
  if (!isPriceless(item)) add('otherEnd', 'PF1ME.Cost.OtherEnd', endContext(item)?.others.cost);
  if (item.flags?.[MODULE_ID]?.staff === true) add('staff', 'PF1ME.Kind.staff', applied?.staffPrice);
  return out;
}

/** libWrapper WRAPPER for `PhysicalItemModel#getPriceComponents`. */
export function priceComponents(wrapped, options = {}, ...rest) {
  const parts = wrapped(options, ...rest);
  try {
    const hasLines = !!appliedOf(this.parent)?.price;
    if (!options.identified) return hasLines && isPriceless(this.parent) ? parts.filter((p) => p.id !== 'masterwork') : parts;
    const ours = ownLines(this);
    if (!hasLines && !ours.length) return parts;
    const kept = hasLines ? parts.filter((p) => !REPLACED.has(p.id)) : parts;
    const at = kept.findIndex((p) => STATE.has(p.id));
    kept.splice(at < 0 ? kept.length : at, 0, ...ours);
    return kept;
  } catch (err) {
    console.error(`${MODULE_ID} | price of ${this.parent?.name} failed`, err);
    return parts;
  }
}

/** What the item is worth now in gp, whole and undamaged. */
export function currentPrice(item) {
  const system = item?.system;
  if (!system?.getPriceComponents) return storedPrice(item?._source?.system?.price);
  const base = storedPrice(item._source.system.price) * pf1.config.currency.standardRate;
  let value = 0;
  for (const part of system.getPriceComponents({ base, identified: true })) {
    if (STATE.has(part.id)) continue;
    if (part.type === 'flat') value += part.value;
    else if (part.type === 'mult') value *= part.value;
  }
  return value / pf1.config.currency.standardRate;
}

/**
 * libWrapper WRAPPER for `PhysicalItemModel#getWeightComponents`. A double weapon's material changes
 * only its own end's share of the weight, and the other end's change goes on top.
 */
export function weightComponents(wrapped, ...args) {
  const parts = wrapped(...args);
  try {
    const ends = endContext(this.parent);
    if (!ends || ends.parent) return parts;
    // Of PF1's own parts, only the ones from Modifications carry an id.
    const kept = parts.filter((p) => p.id);
    const own = this.weight.one * weightChange(ends.share, this.normalMaterial, [...this.addonMaterial]);
    const value = own + ends.others.weight * this.getWeightMultiplier();
    if (value) kept.push({ id: `${MODULE_ID}.ends`, label: 'PF1ME.Cost.Material', type: 'flat', value });
    return kept;
  } catch (err) {
    console.error(`${MODULE_ID} | weight of ${this.parent?.name} failed`, err);
    return parts;
  }
}

/** The part of an item's weight that materials on `share` of it add (or take away). */
export function weightChange(share, normal, addons = []) {
  let mult = 1;
  let perPound = 0;
  for (const key of [normal, ...addons]) {
    const weight = getMaterial(key)?.weight;
    mult *= weight?.multiplier ?? 1;
    perPound += weight?.bonusPerPound ?? 0;
  }
  return share * (mult + perPound - 1);
}
