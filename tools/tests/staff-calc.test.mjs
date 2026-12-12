// Headless checks for staff pricing (DESIGN.md §16.2, §16.4).
//
//     node tools/tests/staff-calc.test.mjs [staves.json]
//
// Unit checks always run. With a staves.json (pathfinder-db's core staves: name, price, cost, cl,
// rows of { name, classes, charges, gp }), it also reports how many book prices the formula
// reproduces, by the default list rule and with the best level per spell.

import { readFileSync } from 'node:fs';
import {
  computeStaffCost, defaultStaffConfig, newSpellRow, rowLevel, classLevels, minimumCasterLevel,
} from '../../src/scripts/staff-calc.mjs';

let failed = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok || !detail ? '' : `  (${detail})`}`);
  if (!ok) failed++;
};
const row = (id, name, classes, charges = 1, extra = {}) => ({ ...newSpellRow(id, { name, classes }), charges, ...extra });
const near = (a, b) => Math.abs(a - b) < 0.01;

// --- unit checks ---
check('classLevels splits combined keys', classLevels({ 'sorcerer/wizard': 3, cleric: 4 }).get('wizard') === 3);
check('rowLevel prefers the staff list', rowLevel(row('a', 'x', { bard: 3, wizard: 4 }), 'wizard') === 4);
check('rowLevel falls back to the lowest list', rowLevel(row('a', 'x', { bard: 3, cleric: 4 }), 'wizard') === 3);
check('rowLevel override wins', rowLevel(row('a', 'x', { wizard: 4 }, 1, { level: 2 }), 'wizard') === 2);
check('rowLevel override 0 is honored', rowLevel(row('a', 'x', { wizard: 4 }, 1, { level: 0 }), 'wizard') === 0);
check('minimum CL: wizard 3 -> 5', minimumCasterLevel({ wizard: 3 }) === 5);
check('minimum CL: med caster 3 -> 7', minimumCasterLevel({ bard: 3 }, { bard: 'med' }) === 7);

// Staff of Charming at CL 8: charm monster (wizard 4, 2 charges) + charm person (1): 6400 + 2400.
{
  const cfg = { ...defaultStaffConfig(), cl: 8, spells: [
    row('p', 'Charm Person', { wizard: 1, bard: 1 }), row('m', 'Charm Monster', { wizard: 4, bard: 3 }, 2)] };
  const c = computeStaffCost(cfg);
  check('Staff of Charming cost 8,800', near(c.cost, 8800), c.cost);
  check('Staff of Charming price 17,600', c.price === 17600, c.price);
  check('display order kept', c.rows[0].name === 'Charm Person' && c.rows[0].multiplier === 300);
  check('recharge level is the highest spell', c.rechargeLevel === 4);
}
// 0-level counts as 1/2; ties at equal level give the 400 to the row with more charges (§16.2).
{
  const cfg = { ...defaultStaffConfig(), cl: 8, spells: [
    row('b', 'One', { wizard: 1 }, 1), row('a', 'Two', { wizard: 1 }, 2), row('c', 'Cantrip', { wizard: 0 })] };
  const c = computeStaffCost(cfg);
  check('tie: 2-charge row gets 400', c.rows[1].multiplier === 400 && c.rows[0].multiplier === 300);
  check('0-level priced as 1/2', near(c.rows[2].spellCost, 200 * 0.5 * 8));
}
// Costly components: 50 uses, divided by charges. Extras added to cost.
{
  const cfg = { ...defaultStaffConfig(), cl: 11, extras: [{ id: 'x', label: 'Speed', cost: 1000 }], spells: [
    row('r', 'Raise Dead', { cleric: 5 }, 5, { gpValue: 5000 })] };
  const c = computeStaffCost(cfg);
  check('components: 5000 x 50 / 5 = 50,000', near(c.componentsCost, 50000), c.componentsCost);
  check('extras added', near(c.extrasCost, 1000));
}
// Staff of Life (CL 11): heal (cleric 6) + raise dead (cleric 5, 5 charges, 5,000 gp diamond).
{
  const cfg = { ...defaultStaffConfig(), cl: 11, spellList: 'cleric', spells: [
    row('h', 'Heal', { cleric: 6 }), row('r', 'Raise Dead', { cleric: 5 }, 5, { gpValue: 5000 })] };
  const c = computeStaffCost(cfg);
  check('Staff of Life cost 79,700', near(c.cost, 79700), c.cost);
  check('Staff of Life price 109,400 (components once)', c.price === 109400, c.price);
}
// Warnings.
{
  const c = computeStaffCost({ ...defaultStaffConfig(), cl: 6, spells: [row('w', 'Wall of Force', { wizard: 5 })] });
  const keys = c.warnings.map((w) => w.key);
  check('warns under CL 8', keys.includes('lowCl'));
  check('warns under the spell minimum', keys.includes('belowSpellCl'));
  check('warns with no spells', computeStaffCost(defaultStaffConfig()).warnings.some((w) => w.key === 'noSpells'));
}

// --- book comparison ---
const path = process.argv[2];
if (path) {
  const staves = JSON.parse(readFileSync(path, 'utf8'));
  const toCfg = (s, levels = null) => ({
    ...defaultStaffConfig(), cl: s.cl,
    spells: s.rows.map((r, i) => row(String(i), r.name, r.classes, r.charges, { gpValue: r.gp, level: levels?.[i] ?? null })),
  });
  let byDefault = 0; let byBest = 0; const misses = [];
  for (const s of staves) {
    if (Math.abs(computeStaffCost(toCfg(s)).price - s.price) <= s.price * 0.01) byDefault++;
    const options = s.rows.map((r) => [...new Set(Object.values(r.classes))].sort((a, b) => a - b));
    const combos = options.reduce((n, o) => n * Math.max(1, o.length), 1);
    let hit = false;
    if (combos <= 20000) {
      const pick = (i, acc) => {
        if (hit) return;
        if (i === options.length) { hit = Math.abs(computeStaffCost(toCfg(s, acc)).price - s.price) <= s.price * 0.01; return; }
        for (const lv of options[i].length ? options[i] : [null]) pick(i + 1, [...acc, lv]);
      };
      pick(0, []);
    }
    if (hit) byBest++; else misses.push(s.name);
  }
  console.log(`\nbook prices within 1%: ${byDefault}/${staves.length} with the default list rule (wizard, else lowest),`);
  console.log(`${byBest}/${staves.length} with the best level per spell (row overrides)`);
  console.log(`not reproduced: ${misses.join(', ')}`);
}

process.exit(failed ? 1 : 0);
