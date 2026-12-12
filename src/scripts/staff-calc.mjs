// Staff pricing and derived numbers (DESIGN.md §16.2–16.4). Pure: no Foundry or PF1
// globals, so the export's Node run and the headless tests can call it directly.

/** RAW: "no staff can have a caster level of less than 8th". */
export const STAFF_MIN_CL = 8;

/** The book prices staves at twice the "base price" formula; the formula is the listed cost (§16.2). */
export const STAFF_PRICE_FACTOR = 2;

export const DEFAULT_SPELL_LIST = 'wizard';
export const DEFAULT_MAX_CHARGES = 10;

/** Costly material components are bought for this many activations (RAW). */
export const COMPONENT_USES = 50;

/** gp × spell level × caster level for the highest, next, and every other spell. */
const MULTIPLIERS = [400, 300, 200];

/** A fresh staff config. Rows are added with `newSpellRow`. */
export function defaultStaffConfig() {
  return {
    /** @type {number} one caster level for the whole staff */
    cl: STAFF_MIN_CL,
    /** @type {string} class tag whose list prices the rows (row `level` overrides it) */
    spellList: DEFAULT_SPELL_LIST,
    /** @type {object[]} see newSpellRow */
    spells: [],
    /** @type {number} 10 for every staff but the Staff of the Magi (50) */
    maxCharges: DEFAULT_MAX_CHARGES,
    /** @type {boolean} "cannot be recharged normally" */
    noRecharge: false,
    /** @type {{ id: string, label: string, cost: number }[]} constant abilities, priced by hand */
    extras: [],
  };
}

/**
 * A spell row. The spell's own data is cached on the row so the readout prices it
 * without resolving the spell; Apply refreshes the cache from the live document.
 * @param {string} id
 * @param {object} spell - { uuid, name, img, classes, spellLevel, school, gpValue }
 */
export function newSpellRow(id, spell) {
  return {
    id,
    uuid: spell.uuid ?? '',
    name: spell.name ?? '',
    img: spell.img ?? '',
    /** PF1 `learnedAt.class`: { wizard: 3, "sorcerer/wizard": 3, ... } */
    classes: { ...(spell.classes ?? {}) },
    /** the spell document's own `system.level`, the last fallback */
    spellLevel: Number(spell.spellLevel) || 0,
    school: spell.school ?? '',
    /** costly material component, gp per casting */
    gpValue: Number(spell.gpValue) || 0,
    charges: 1,
    /** @type {number|null} override of the level read from the spell list */
    level: null,
    note: '',
  };
}

/** `learnedAt.class` as a Map of class tag to level; "sorcerer/wizard" keys split. */
export function classLevels(learnedAtClass) {
  const out = new Map();
  for (const [key, level] of Object.entries(learnedAtClass ?? {})) {
    const n = Number(level);
    if (!Number.isFinite(n)) continue;
    for (const tag of String(key).split('/')) {
      const t = tag.trim();
      if (t && (!out.has(t) || n < out.get(t))) out.set(t, n);
    }
  }
  return out;
}

/** Whether a row carries a usable level override. */
export function hasLevelOverride(row) {
  return row?.level !== null && row?.level !== undefined && row?.level !== '' && Number.isFinite(Number(row.level));
}

/**
 * The level a row is priced at: its override, else the spell's level on the staff's
 * list, else its lowest level on any list, else the spell document's own level.
 */
export function rowLevel(row, spellList = DEFAULT_SPELL_LIST) {
  if (hasLevelOverride(row)) return Math.max(0, Number(row.level));
  const levels = classLevels(row?.classes);
  if (levels.has(spellList)) return levels.get(spellList);
  if (levels.size) return Math.min(...levels.values());
  return Math.max(0, Number(row?.spellLevel) || 0);
}

/** Charges one use of a row spends, at least 1. */
export function rowCharges(row) {
  return Math.max(1, Math.floor(Number(row?.charges) || 1));
}

/**
 * PF1's minimum caster level for a spell's class list (`ItemSpellPF.getMinimumCasterLevelBySpellData`):
 * the lowest over its classes, by each class's caster type (high, med, low).
 * @param {object} learnedAtClass
 * @param {Record<string,string>} [casterTypes] - pf1.config.classCasterType; unknown classes count as "high"
 */
export function minimumCasterLevel(learnedAtClass, casterTypes = {}) {
  let best = null;
  for (const [tag, level] of classLevels(learnedAtClass)) {
    const type = casterTypes[tag] || 'high';
    const cl = type === 'med' ? 1 + Math.max(0, level - 1) * 3
      : type === 'low' ? 1 + Math.max(0, level) * 3
        : 1 + Math.max(0, level - 1) * 2;
    best = best === null ? cl : Math.min(best, cl);
  }
  return best ?? 1;
}

/**
 * Price a staff config.
 *
 * Rows are ordered by level, highest first (RAW: dividing by charges never reorders
 * them). Equal levels put the row that spends more charges first: of the orders the
 * book could have used, that one reproduces the most core staves (§16.2). A 0-level
 * spell counts as level 1/2.
 *
 * Price is twice the spells and extras, plus costly components once: the book adds
 * component costs at face value to both cost and price (Staff of Life: cost 79,700,
 * price 109,400 = 2 x 29,700 + 50,000), as PF1 does for wands.
 *
 * @param {object} config - a staff config (see defaultStaffConfig)
 * @param {{ casterTypes?: object }} [options]
 * @returns {{
 *   rows: { id: string, name: string, level: number, charges: number, multiplier: number,
 *           spellCost: number, componentCost: number, cost: number, minCl: number }[],
 *   spellsCost: number, componentsCost: number, extrasCost: number,
 *   cost: number, price: number, cl: number, rechargeLevel: number,
 *   topSchools: string[], warnings: { key: string, names?: string[] }[]
 * }}
 */
export function computeStaffCost(config, { casterTypes = {} } = {}) {
  const cl = Math.max(1, Math.floor(Number(config?.cl) || STAFF_MIN_CL));
  const spellList = config?.spellList || DEFAULT_SPELL_LIST;
  const spells = Array.isArray(config?.spells) ? config.spells : [];

  const indexed = spells.map((row, index) => ({
    row, index, level: rowLevel(row, spellList), charges: rowCharges(row),
  }));
  const ordered = [...indexed].sort((a, b) => (b.level - a.level) || (b.charges - a.charges) || (a.index - b.index));

  const priced = new Map();
  ordered.forEach((entry, position) => {
    const multiplier = MULTIPLIERS[Math.min(position, MULTIPLIERS.length - 1)];
    const spellCost = (multiplier * Math.max(entry.level, 0.5) * cl) / entry.charges;
    const componentCost = ((Number(entry.row.gpValue) || 0) * COMPONENT_USES) / entry.charges;
    priced.set(entry.index, {
      id: entry.row.id,
      name: entry.row.name,
      level: entry.level,
      charges: entry.charges,
      multiplier,
      spellCost,
      componentCost,
      cost: spellCost + componentCost,
      minCl: minimumCasterLevel(entry.row.classes, casterTypes),
    });
  });
  // Keep the config's row order for display.
  const rows = indexed.map((e) => priced.get(e.index));

  const spellsCost = rows.reduce((t, r) => t + r.spellCost, 0);
  const componentsCost = rows.reduce((t, r) => t + r.componentCost, 0);
  const extrasCost = (config?.extras ?? []).reduce((t, x) => t + Math.max(0, Number(x?.cost) || 0), 0);
  const cost = spellsCost + componentsCost + extrasCost;

  const rechargeLevel = rows.length ? Math.max(...rows.map((r) => r.level)) : 0;
  const topSchools = [...new Set(indexed
    .filter((e) => e.level === rechargeLevel && e.row.school && e.row.school !== 'misc')
    .map((e) => e.row.school))];

  const warnings = [];
  if (!rows.length) warnings.push({ key: 'noSpells' });
  if (cl < STAFF_MIN_CL) warnings.push({ key: 'lowCl' });
  const underMin = rows.filter((r) => cl < r.minCl).map((r) => r.name);
  if (underMin.length) warnings.push({ key: 'belowSpellCl', names: underMin });

  return {
    rows,
    spellsCost,
    componentsCost,
    extrasCost,
    cost,
    price: Math.round((spellsCost + extrasCost) * STAFF_PRICE_FACTOR + componentsCost),
    cl,
    rechargeLevel,
    topSchools,
    warnings,
  };
}
