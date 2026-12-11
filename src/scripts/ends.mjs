// Double weapons kept as two items (pf1-equipment-profiles): the weapon is its main end plus the
// whole object's price and weight, and the other end is a child item worth 0. Each end is
// enchanted, made masterwork, and made of a material by itself; what the child's work costs goes
// onto the weapon's price. DESIGN.md §15

import { MODULE_ID, FLAGS } from './config.mjs';

const endsApi = () => globalThis.game?.modules?.get?.('pf1-equipment-profiles')?.api?.double;

/** What an end's last Apply added to the weapon: `{ cost, weight }`. */
export function appliedEnd(child) {
  const end = child?.flags?.[MODULE_ID]?.[FLAGS.applied]?.end;
  return { cost: Number(end?.cost) || 0, weight: Number(end?.weight) || 0 };
}

/**
 * How an item fits into a weapon made of several items, or null for an ordinary item.
 * @returns {null | {
 *   parent: object|null,   the weapon, when the item is one of its ends
 *   share: number,         part of the object a material is priced and weighed on
 *   applied: { cost: number, weight: number },  already on the parent (an end)
 *   others: { cost: number, weight: number },   added by the other ends (the weapon)
 * }}
 */
export function endContext(item) {
  const api = endsApi();
  if (!api || item?.type !== 'weapon') return null;
  const parent = api.parentOf?.(item) ?? null;
  const children = parent ? [] : (api.endChildrenOf?.(item) ?? []);
  if (!parent && !children.length) return null;
  const parts = 1 + (parent ? (api.endChildrenOf?.(parent) ?? []) : children).length;
  const others = { cost: 0, weight: 0 };
  for (const child of children) {
    const end = appliedEnd(child);
    others.cost += end.cost;
    others.weight += end.weight;
  }
  return { parent, share: 1 / parts, applied: parent ? appliedEnd(item) : { cost: 0, weight: 0 }, others };
}
