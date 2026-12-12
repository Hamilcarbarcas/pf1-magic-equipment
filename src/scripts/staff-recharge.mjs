// Recharging a staff (DESIGN.md §16.9). The staff's Recharge action opens a dialog: who
// recharges it, and how: spend a spell slot for one charge, or enter days of rest for a
// charge each with no slots spent. Limits are warned, not enforced: the caster needs one
// of the staff's spells on a list, and a staff and a caster each recharge once a day.
// The slot's level is not checked; the staff's highest spell level is shown as a hint.

import { MODULE_ID, loc } from './config.mjs';
import { isStaff, getStaffConfig, staffRechargeMark } from './staff.mjs';
import { rowLevel } from './staff-calc.mjs';
import { staffBooks, confirm, esc } from './staff-cast.mjs';
import { pick, spend, ordinal } from '../common/spell-slots/slot-picker.mjs';

/** Flag key on the staff and on the caster: the world day of their last recharge. */
export const RECHARGED_DAY = 'staffRechargedDay';

/** The world day, for the once-a-day limits. */
export function worldDay() {
  return Math.floor((Number(globalThis.game?.time?.worldTime) || 0) / 86400);
}

/** The staff's charges now and at most. */
function chargesOf(item) {
  const uses = item.system?.uses ?? {};
  const max = Number(uses.max) || Number(uses.maxFormula) || 0;
  return { value: Math.max(0, Number(uses.value) || 0), max };
}

/**
 * Who can recharge the staff: its owner first, then the user's other characters whose
 * books have one of its spells. Each comes with those books' ids.
 *
 * @returns {Array<{ actor: Actor, books: string[] }>}
 */
export function casterCandidates(item, rows, actors = globalThis.game?.actors ?? []) {
  const out = [];
  const add = (actor) => {
    if (actor && !out.some((c) => c.actor === actor)) out.push({ actor, books: staffBooks(actor, rows) });
  };
  add(item.actor);
  for (const actor of actors) {
    if (actor?.type !== 'character' || !actor.isOwner || actor === item.actor) continue;
    if (staffBooks(actor, rows).length) add(actor);
  }
  return out;
}

/**
 * The reasons a recharge breaks a limit, as localized sentences.
 * Days of rest skip the once-a-day limits: they are their own days.
 */
export function rechargeWarnings({ item, caster, books, mode, day = worldDay() }) {
  const out = [];
  const names = { item: esc(item.name), caster: esc(caster.name) };
  if (!books.length) out.push(loc('PF1ME.Staff.Recharge.Warn.offList', names));
  if (mode === 'slot') {
    if (item.getFlag?.(MODULE_ID, RECHARGED_DAY) === day) out.push(loc('PF1ME.Staff.Recharge.Warn.staffToday', names));
    if (caster.getFlag?.(MODULE_ID, RECHARGED_DAY) === day) out.push(loc('PF1ME.Staff.Recharge.Warn.casterToday', names));
  }
  return out;
}

/** The dialog: caster and mode. Resolves `{ casterIndex, mode, days }` or null. */
async function askRecharge(item, candidates, { value, max, level }) {
  const first = Math.max(0, candidates.findIndex((c) => c.books.length));
  const casterField = candidates.length > 1
    ? `<div class="form-group"><label>${loc('PF1ME.Staff.Recharge.Caster')}</label>
        <select name="caster">${candidates.map((c, i) =>
          `<option value="${i}"${i === first ? ' selected' : ''}>${esc(c.actor.name)}</option>`).join('')}</select></div>`
    : '';
  const content = `<div class="pf1me-staff-recharge">
      <p>${loc('PF1ME.Staff.Recharge.Status', { value, max, level })}</p>
      ${casterField}
      <div class="form-group"><label class="checkbox"><input type="radio" name="mode" value="slot" checked>
        ${loc('PF1ME.Staff.Recharge.ModeSlot')}</label></div>
      <div class="form-group"><label class="checkbox"><input type="radio" name="mode" value="rest">
        ${loc('PF1ME.Staff.Recharge.ModeRest')}</label>
        <input type="number" name="days" min="1" step="1" value="${Math.max(1, max - value)}"></div>
    </div>`;
  return foundry.applications.api.DialogV2.wait({
    window: { title: loc('PF1ME.Staff.Recharge.Title', { item: item.name }), icon: 'fa-solid fa-battery-bolt' },
    content,
    buttons: [
      {
        action: 'recharge', label: loc('PF1ME.Staff.Recharge.Go'), icon: 'fa-solid fa-check', default: true,
        callback: (_event, button) => {
          const f = button.form.elements;
          return {
            casterIndex: Number(f.caster?.value ?? first) || 0,
            mode: f.mode.value === 'rest' ? 'rest' : 'slot',
            days: Math.max(1, Math.floor(Number(f.days.value) || 1)),
          };
        },
      },
      { action: 'cancel', label: loc('Cancel'), icon: 'fa-solid fa-xmark' },
    ],
    rejectClose: false,
  }).then((r) => (r && typeof r === 'object' ? r : null));
}

const DEFAULT_DEPS = { askRecharge, confirm, pick, spend };

/**
 * Recharge a staff, asking who and how. Resolves the charges added (0 when stopped).
 *
 * @param {Item} item
 * @param {{ deps?: object }} [options] - tests swap the dialogs and slot spending.
 * @returns {Promise<number>}
 */
export async function rechargeStaff(item, { deps = {} } = {}) {
  const d = { ...DEFAULT_DEPS, ...deps };
  if (!isStaff(item)) return 0;
  const notify = globalThis.ui?.notifications;
  const config = getStaffConfig(item);
  if (config.noRecharge) {
    notify?.warn(loc('PF1ME.Staff.Recharge.Cannot', { item: item.name }));
    return 0;
  }
  const { value, max } = chargesOf(item);
  if (max > 0 && value >= max) {
    notify?.info(loc('PF1ME.Staff.Recharge.Full', { item: item.name }));
    return 0;
  }
  const rows = config.spells;
  const level = rows.length ? Math.max(...rows.map((r) => rowLevel(r, config.spellList))) : 0;
  const candidates = casterCandidates(item, rows);
  if (!candidates.length) return 0;

  const choice = await d.askRecharge(item, candidates, { value, max, level });
  if (!choice) return 0;
  const { actor: caster, books } = candidates[choice.casterIndex] ?? candidates[0];
  const day = worldDay();

  const reasons = rechargeWarnings({ item, caster, books, mode: choice.mode, day });
  if (reasons.length) {
    const body = `<ul>${reasons.map((r) => `<li>${r}</li>`).join('')}</ul><p>${loc('PF1ME.Staff.Recharge.Anyway')}</p>`;
    if (!(await d.confirm(loc('PF1ME.Staff.Recharge.WarnTitle'), body))) return 0;
  }

  let gained;
  let chatKey;
  const chatData = { caster: esc(caster.name), item: esc(item.name) };
  if (choice.mode === 'rest') {
    gained = Math.min(choice.days, max - value);
    chatKey = choice.days === 1 ? 'PF1ME.Staff.Recharge.ChatRestOne' : 'PF1ME.Staff.Recharge.ChatRest';
    chatData.days = choice.days;
  } else {
    const allowed = new Set(books);
    const slot = await d.pick({
      actor: caster,
      title: loc('PF1ME.Staff.Recharge.PickTitle', { item: item.name, level: ordinal(level) }),
      icon: 'fa-solid fa-battery-bolt',
      confirmLabel: loc('PF1ME.Staff.Recharge.Go'),
      // Off the caster's lists (overridden above): any book.
      books: allowed.size ? (_book, id) => allowed.has(id) : null,
      gain: () => 1,
      meter: { label: loc('PF1ME.Staff.Recharge.Meter'), value, max },
    });
    if (!slot || !(await d.spend(caster, slot))) return 0;
    gained = 1;
    chatKey = 'PF1ME.Staff.Recharge.ChatSlot';
    chatData.level = ordinal(slot.level);
    chatData.spell = slot.spellName ? ` (${esc(slot.spellName)})` : '';
  }

  const next = value + gained;
  await item.update({ 'system.uses.value': next, [`flags.${MODULE_ID}.${RECHARGED_DAY}`]: day });
  await caster.setFlag(MODULE_ID, RECHARGED_DAY, day);
  const ChatMessage = globalThis.ChatMessage;
  if (ChatMessage?.create) {
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: caster }),
      content: `<p>${loc(chatKey, { ...chatData, value: next, max })}</p>`,
    });
  }
  return gained;
}

/**
 * Called from the module's `ActionUse.process` wrapper (engine.mjs): a Recharge action
 * runs the recharge instead of PF1's use. Resolves true when it took the use over.
 */
export async function staffRechargeUse(actionUse) {
  const action = actionUse?.action ?? actionUse?.shared?.action;
  if (!staffRechargeMark(action)) return false;
  const item = actionUse.item ?? action.item;
  try {
    await rechargeStaff(item);
  } catch (err) {
    console.error(`${MODULE_ID} | recharging "${item?.name}" failed`, err);
  }
  return true;
}
