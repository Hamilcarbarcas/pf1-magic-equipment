// The Staff section on an equipment sheet (DESIGN.md §16.3–16.5): a Staff toggle on
// Other equipment, and on a staff its caster level, pricing list, charges, spell rows,
// constant-ability cost lines, cost readout, and Apply.

import { loc } from './config.mjs';
import {
  isStaff, canBeStaff, getStaffConfig, setStaffConfig, setStaffMark, addStaffSpell, applyStaff, staffCost, weaponPart,
} from './staff.mjs';
import { rowLevel, hasLevelOverride, DEFAULT_SPELL_LIST } from './staff-calc.mjs';

const gp = new Intl.NumberFormat();
const gpSigned = new Intl.NumberFormat(undefined, { signDisplay: 'always' });
const gpStr = (n) => `${gp.format(Math.round(n || 0))} gp`;
const gpDelta = (n) => `${gpSigned.format(Math.round(n || 0))} gp`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Render hook entry point, called before the weapon and armor section. Returns true
 * when the item is staff territory (the toggle was drawn), so the caller stops there.
 */
export function injectStaff(app, html) {
  const root = html?.[0] ?? html;
  const item = app?.item ?? app?.document;
  if (!root || !(isStaff(item) || canBeStaff(item))) return false;
  // A weapon staff keeps its Magic Equipment section too; see injectWeaponStaff.
  if (item.type === 'weapon') return false;

  // The Type select only renders for identified items, so players looking at an
  // unidentified staff see neither the toggle nor the section.
  const anchor = root.querySelector('select[name="system.subType"]')?.closest('.form-group');
  if (!anchor) return true;
  root.querySelector('.pf1me-staff-toggle')?.remove();
  root.querySelector('.pf1me-item-section')?.remove();

  const editable = app.isEditable !== false;
  const toggle = buildToggle(item, editable);
  anchor.after(toggle);
  if (isStaff(item)) {
    const section = buildSection(item, editable);
    toggle.after(section);
    wireSection(section, item, editable);
  }
  return true;
}

/**
 * A weapon that is also a staff (§16.15): the Staff toggle and section after its Type
 * select, beside the weapon's own Magic Equipment section, which this leaves alone.
 * The toggle shows on quarterstaves and on any weapon already a staff.
 */
export function injectWeaponStaff(app, html) {
  const root = html?.[0] ?? html;
  const item = app?.item ?? app?.document;
  if (!root || item?.type !== 'weapon' || !(isStaff(item) || canBeStaff(item))) return;
  const anchor = root.querySelector('select[name="system.subType"]')?.closest('.form-group');
  if (!anchor) return;
  root.querySelector('.pf1me-staff-toggle')?.remove();
  root.querySelector('.pf1me-staff')?.remove();
  const editable = app.isEditable !== false;
  const toggle = buildToggle(item, editable);
  anchor.after(toggle);
  if (isStaff(item)) {
    const section = buildSection(item, editable);
    toggle.after(section);
    wireSection(section, item, editable);
  }
}

function buildToggle(item, editable) {
  const el = document.createElement('div');
  el.className = 'form-group pf1me-staff-toggle';
  el.innerHTML = `
    <label title="${esc(loc('PF1ME.Staff.MarkHint'))}">${esc(loc('PF1ME.Staff.Mark'))}</label>
    <div class="form-fields">
      <input type="checkbox" ${isStaff(item) ? 'checked' : ''} ${editable ? '' : 'disabled'}/>
    </div>`;
  el.querySelector('input').addEventListener('change', async (ev) => {
    ev.stopPropagation();
    await setStaffMark(item, ev.currentTarget.checked);
  });
  return el;
}

/* -------------------------------------------- */
/*  Spell search                                 */
/* -------------------------------------------- */

let spellIndex = null;

/**
 * Spell names to uuids from every Item compendium's index, built once per session.
 * A name in several packs resolves to a module or world pack's copy before the
 * system's, so a world's own spells win over PF1's.
 */
function spellNames() {
  if (spellIndex) return spellIndex;
  spellIndex = new Map();
  const packs = [...(globalThis.game?.packs ?? [])]
    .filter((p) => p.documentName === 'Item')
    .sort((a, b) => (a.metadata.packageType === 'system') - (b.metadata.packageType === 'system'));
  for (const pack of packs) {
    for (const entry of pack.index) {
      if (entry.type !== 'spell' || !entry.name || spellIndex.has(entry.name)) continue;
      spellIndex.set(entry.name, entry.uuid ?? `Compendium.${pack.collection}.Item.${entry._id}`);
    }
  }
  return spellIndex;
}

/** Case-insensitive name lookup. */
function findSpellUuid(name) {
  const index = spellNames();
  if (index.has(name)) return index.get(name);
  const lower = name.toLowerCase();
  for (const [n, uuid] of index) if (n.toLowerCase() === lower) return uuid;
  return null;
}

/* -------------------------------------------- */
/*  Section                                      */
/* -------------------------------------------- */

function listOptions(cfg) {
  const tags = new Set([DEFAULT_SPELL_LIST, ...Object.keys(globalThis.pf1?.config?.classCasterType ?? {})]);
  for (const row of cfg.spells) for (const key of Object.keys(row.classes ?? {})) for (const t of key.split('/')) tags.add(t);
  tags.add(cfg.spellList);
  const label = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  return [...tags].filter(Boolean).sort((a, b) => label(a).localeCompare(label(b)))
    .map((t) => `<option value="${esc(t)}" ${t === cfg.spellList ? 'selected' : ''}>${esc(label(t))}</option>`)
    .join('');
}

function spellRowsHtml(cfg, cost, disabled) {
  if (!cfg.spells.length) return `<p class="notes pf1me-hint">${esc(loc('PF1ME.Staff.NoSpells'))}</p>`;
  const head = `
    <div class="pf1me-staff-row pf1me-staff-head">
      <span>${esc(loc('PF1ME.Staff.Spell'))}</span>
      <span title="${esc(loc('PF1ME.Staff.LevelHint'))}">${esc(loc('PF1ME.Staff.Level'))}</span>
      <span>${esc(loc('PF1ME.Staff.Charges'))}</span>
      <span>${esc(loc('PF1ME.Staff.Cost'))}</span>
      <span></span>
    </div>`;
  const rows = cfg.spells.map((row, i) => {
    const priced = cost.rows[i];
    const listLevel = rowLevel({ ...row, level: null }, cfg.spellList);
    return `
    <div class="pf1me-staff-row" data-row="${esc(row.id)}">
      <a class="pf1me-staff-spell" data-action="staff-open" title="${esc(row.uuid)}">
        ${row.img ? `<img src="${esc(row.img)}" alt=""/>` : ''}<span>${esc(row.name || row.uuid)}</span>
      </a>
      <input type="number" class="pf1me-input" data-action="staff-level" min="0" max="9" step="1"
        value="${hasLevelOverride(row) ? Number(row.level) : ''}" placeholder="${listLevel}"
        title="${esc(loc('PF1ME.Staff.LevelHint'))}" ${disabled}/>
      <input type="number" class="pf1me-input" data-action="staff-charges" min="1" step="1" value="${Number(row.charges) || 1}" ${disabled}/>
      <span class="pf1me-staff-cost" title="${esc(`× ${priced?.multiplier ?? ''}`)}">${gpStr(priced?.cost)}</span>
      ${disabled ? '<span></span>' : `<a class="pf1me-staff-remove" data-action="staff-remove" title="${esc(loc('PF1ME.Staff.Remove'))}"><i class="fas fa-times"></i></a>`}
      <input type="text" class="pf1me-input pf1me-staff-note" data-action="staff-note" value="${esc(row.note)}"
        placeholder="${esc(loc('PF1ME.Staff.Note'))}" ${disabled}/>
    </div>`;
  }).join('');
  return head + rows;
}

function extrasHtml(cfg, disabled) {
  const rows = cfg.extras.map((x) => `
    <div class="pf1me-staff-extra" data-extra="${esc(x.id)}">
      <input type="text" class="pf1me-input" data-action="extra-label" value="${esc(x.label)}" placeholder="${esc(loc('PF1ME.Staff.ExtraLabel'))}" ${disabled}/>
      <input type="number" class="pf1me-input" data-action="extra-cost" min="0" step="1" value="${Number(x.cost) || 0}" title="${esc(loc('PF1ME.Staff.ExtraCost'))}" ${disabled}/>
      ${disabled ? '' : `<a data-action="extra-remove" title="${esc(loc('PF1ME.Staff.Remove'))}"><i class="fas fa-times"></i></a>`}
    </div>`).join('');
  return `
    <div class="pf1me-staff-extras">
      <label title="${esc(loc('PF1ME.Staff.ExtrasHint'))}">${esc(loc('PF1ME.Staff.Extras'))}</label>
      ${rows}
      ${disabled ? '' : `<a class="pf1me-staff-add" data-action="extra-add"><i class="fas fa-plus"></i> ${esc(loc('PF1ME.Staff.AddExtra'))}</a>`}
    </div>`;
}

function schoolText(topSchools) {
  return topSchools.map((k) => {
    const entry = globalThis.pf1?.config?.spellSchools?.[k];
    return entry ? loc(entry) : k;
  }).join(', ');
}

function warningText(w) {
  if (w.key === 'belowSpellCl') return loc('PF1ME.Staff.Warn.belowSpellCl', { names: w.names.join(', ') });
  return loc(`PF1ME.Staff.Warn.${w.key}`);
}

function costHtml(item, cost) {
  const current = Number(item.system?.price) || 0;
  // A weapon staff's price is its weapon price plus the staff's (§16.15).
  const weapon = weaponPart(item);
  const total = cost.price + weapon;
  const delta = total - current;
  const deltaClass = delta > 0 ? 'up' : (delta < 0 ? 'down' : '');
  const school = schoolText(cost.topSchools);
  const warnings = cost.warnings
    .map((w) => `<div class="pf1me-warn"><i class="fas fa-triangle-exclamation"></i> ${esc(warningText(w))}</div>`)
    .join('');
  return `
    <div class="pf1me-cost">
      <div class="pf1me-cost-total">
        <span>${esc(loc('PF1ME.Staff.Price'))}</span>
        <strong>${gpStr(total)}</strong>
        <span class="pf1me-delta ${deltaClass}">${gpDelta(delta)}</span>
      </div>
      <div class="pf1me-cost-breakdown">
        ${weapon ? `<div><span>${esc(loc('PF1ME.Staff.WeaponPrice'))}</span><span>${gpStr(weapon)}</span></div>` : ''}
        <div><span>${esc(loc('PF1ME.Staff.CostSpells'))}</span><span>${gpStr(cost.spellsCost)}</span></div>
        ${cost.componentsCost ? `<div><span>${esc(loc('PF1ME.Staff.CostComponents'))}</span><span>${gpStr(cost.componentsCost)}</span></div>` : ''}
        ${cost.extrasCost ? `<div><span>${esc(loc('PF1ME.Staff.Extras'))}</span><span>${gpStr(cost.extrasCost)}</span></div>` : ''}
        <div><span>${esc(loc('PF1ME.Staff.CostToCreate'))}</span><span>${gpStr(cost.cost)}</span></div>
        <div><span>${esc(loc('PF1ME.Aura.Readout'))}</span><span>${esc(school ? `CL ${cost.cl} · ${school}` : `CL ${cost.cl}`)}</span></div>
        ${cost.rows.length ? `<div><span>${esc(loc('PF1ME.Staff.RechargeLevel'))}</span><span>${cost.rechargeLevel}</span></div>` : ''}
      </div>
      ${warnings}
    </div>`;
}

function buildSection(item, editable) {
  const cfg = getStaffConfig(item);
  const cost = staffCost(item, cfg);
  const disabled = editable ? '' : 'disabled';
  const listId = `pf1me-staff-spells-${item.id}`;
  const options = editable
    ? [...spellNames().keys()].sort((a, b) => a.localeCompare(b)).map((n) => `<option value="${esc(n)}"></option>`).join('')
    : '';

  const el = document.createElement('div');
  // Not `pf1me-item-section` on a weapon: the weapon's own section removes that class
  // on each render.
  el.className = item.type === 'weapon' ? 'pf1me-section pf1me-staff' : 'pf1me-section pf1me-item-section pf1me-staff';
  el.innerHTML = `
    <h3 class="pf1me-header"><i class="fas fa-hat-wizard"></i> ${esc(loc('PF1ME.Staff.Title'))}</h3>

    <div class="form-group">
      <label>${esc(loc('PF1ME.Staff.CasterLevel'))}</label>
      <input type="number" class="pf1me-input" data-action="staff-cl" min="1" step="1" value="${cost.cl}" ${disabled}/>
    </div>
    <div class="form-group">
      <label title="${esc(loc('PF1ME.Staff.SpellListHint'))}">${esc(loc('PF1ME.Staff.SpellList'))}</label>
      <select class="pf1me-input" data-action="staff-list" ${disabled}>${listOptions(cfg)}</select>
    </div>
    <div class="form-group">
      <label>${esc(loc('PF1ME.Staff.MaxCharges'))}</label>
      <input type="number" class="pf1me-input" data-action="staff-max" min="1" step="1" value="${Number(cfg.maxCharges) || 10}" ${disabled}/>
      <label class="pf1me-rename" title="${esc(loc('PF1ME.Staff.NoRechargeHint'))}">
        <input type="checkbox" data-action="staff-norecharge" ${cfg.noRecharge ? 'checked' : ''} ${disabled}/>
        ${esc(loc('PF1ME.Staff.NoRecharge'))}
      </label>
    </div>

    <div class="pf1me-staff-spells">${spellRowsHtml(cfg, cost, disabled)}</div>
    ${editable ? `
    <div class="pf1me-staff-add-spell">
      <div class="pf1me-drop" data-action="staff-drop"><span class="pf1me-basename">${esc(loc('PF1ME.Staff.Drop'))}</span></div>
      <input type="text" class="pf1me-input" data-action="staff-search" list="${listId}" placeholder="${esc(loc('PF1ME.Staff.Search'))}"/>
      <datalist id="${listId}">${options}</datalist>
    </div>` : ''}

    ${extrasHtml(cfg, disabled)}
    ${costHtml(item, cost)}

    <div class="pf1me-actions">
      <button type="button" class="pf1me-apply" data-action="staff-apply" ${disabled}>
        <i class="fas fa-check"></i> ${esc(loc('PF1ME.Apply'))}
      </button>
    </div>`;
  return el;
}

/* -------------------------------------------- */
/*  Events                                       */
/* -------------------------------------------- */

function wireSection(section, item, editable) {
  section.addEventListener('click', async (ev) => {
    const target = ev.target.closest('[data-action]');
    if (!target || !section.contains(target)) return;
    const action = target.dataset.action;

    if (action === 'staff-open') {
      ev.preventDefault();
      const doc = await fromUuid(target.title).catch(() => null);
      doc?.sheet?.render(true);
      return;
    }
    if (!editable) return;

    if (action === 'staff-remove') {
      ev.preventDefault();
      const id = target.closest('[data-row]')?.dataset.row;
      const cfg = getStaffConfig(item);
      await setStaffConfig(item, { spells: cfg.spells.filter((r) => r.id !== id) });
    } else if (action === 'extra-add') {
      ev.preventDefault();
      const cfg = getStaffConfig(item);
      cfg.extras.push({ id: foundry.utils.randomID(), label: '', cost: 0 });
      await setStaffConfig(item, { extras: cfg.extras });
    } else if (action === 'extra-remove') {
      ev.preventDefault();
      const id = target.closest('[data-extra]')?.dataset.extra;
      const cfg = getStaffConfig(item);
      await setStaffConfig(item, { extras: cfg.extras.filter((x) => x.id !== id) });
    } else if (action === 'staff-apply') {
      ev.preventDefault();
      target.disabled = true;
      const ok = await applyStaff(item);
      if (ok) globalThis.ui?.notifications?.info(`${item.name}: ${loc('PF1ME.Apply')} ✓`);
    }
  });

  if (!editable) return;

  // Commit on change, so typing doesn't re-render the sheet under the cursor. The
  // sheet's own form must not also see these inputs.
  section.addEventListener('change', async (ev) => {
    const target = ev.target.closest('[data-action]');
    if (!target) return;
    ev.stopPropagation();
    const action = target.dataset.action;
    const cfg = getStaffConfig(item);
    const rowId = target.closest('[data-row]')?.dataset.row;
    const row = cfg.spells.find((r) => r.id === rowId);
    const extraId = target.closest('[data-extra]')?.dataset.extra;
    const extra = cfg.extras.find((x) => x.id === extraId);
    const int = (v, min) => Math.max(min, Math.floor(Number(v) || 0));

    switch (action) {
      case 'staff-cl': return setStaffConfig(item, { cl: int(target.value, 1) });
      case 'staff-list': return setStaffConfig(item, { spellList: target.value || DEFAULT_SPELL_LIST });
      case 'staff-max': return setStaffConfig(item, { maxCharges: int(target.value, 1) });
      case 'staff-norecharge': return setStaffConfig(item, { noRecharge: !!target.checked });
      case 'staff-level':
        if (!row) return;
        row.level = target.value === '' ? null : Math.min(9, int(target.value, 0));
        return setStaffConfig(item, { spells: cfg.spells });
      case 'staff-charges':
        if (!row) return;
        row.charges = int(target.value, 1);
        return setStaffConfig(item, { spells: cfg.spells });
      case 'staff-note':
        if (!row) return;
        row.note = target.value.trim();
        return setStaffConfig(item, { spells: cfg.spells });
      case 'extra-label':
        if (!extra) return;
        extra.label = target.value.trim();
        return setStaffConfig(item, { extras: cfg.extras });
      case 'extra-cost':
        if (!extra) return;
        extra.cost = int(target.value, 0);
        return setStaffConfig(item, { extras: cfg.extras });
      case 'staff-search': {
        const name = target.value.trim();
        if (!name) return;
        const uuid = findSpellUuid(name);
        if (!uuid) {
          globalThis.ui?.notifications?.warn(loc('PF1ME.Staff.NotFound', { name }));
          return;
        }
        target.value = '';
        await addStaffSpell(item, uuid);
        return;
      }
      default:
    }
  });

  const drop = section.querySelector('.pf1me-drop');
  if (drop) {
    drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('dragover'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('dragover'));
    drop.addEventListener('drop', async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      drop.classList.remove('dragover');
      const data = foundry.applications?.ux?.TextEditor?.implementation?.getDragEventData?.(ev)
        ?? globalThis.TextEditor?.getDragEventData?.(ev);
      if (!data || data.type !== 'Item' || !data.uuid) return;
      const name = await addStaffSpell(item, data.uuid);
      if (!name) globalThis.ui?.notifications?.warn(loc('PF1ME.Staff.NotSpell'));
    });
  }
}
