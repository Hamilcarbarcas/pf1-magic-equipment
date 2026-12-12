// Casting from a staff (DESIGN.md §16.6, §16.8): the wielder's caster level, spell level,
// and ability modifier go into the staff's spell actions, and a use is checked against
// the wielder's spell lists and hands first.
//
// The numbers are put in by a `pf1GetRollData` hook on the action, so sheet previews and
// the use itself read the same values. The checks run before `ActionUse.process`, called
// from the module's one process wrapper (engine.mjs); each warns and can be overridden.

import { MODULE_ID, loc } from './config.mjs';
import { isStaff, getStaffConfig, staffActionMark, staffRechargeMark } from './staff.mjs';
import { classLevels } from './staff-calc.mjs';

const EP_ID = 'pf1-equipment-profiles';
const ENHANCED_LINKS = 'pf1-enhanced-links';
const HELD_ID = 'pf1me-staff';

/**
 * Spellbook classes with no list of their own and the list each casts from. Same table
 * as pf1-enhanced-spellbooks (its §32).
 */
const SHARED_LISTS = Object.freeze({ arcanist: 'wizard', investigator: 'alchemist' });

/** Whether pf1-equipment-profiles handles hands and the unequipped prompt. */
function epHands() {
  const mod = globalThis.game?.modules?.get(EP_ID);
  return mod?.active ? mod.api?.hands ?? null : null;
}

/**
 * The class tag whose list a book casts from: the list pf1-enhanced-links set on it,
 * else its class's own list.
 */
export function bookListTag(actor, bookId, book) {
  const set = actor?.flags?.[ENHANCED_LINKS]?.bookLists?.[bookId];
  if (set) return set;
  const tag = book?.class ?? '';
  return SHARED_LISTS[tag] ?? tag;
}

/**
 * The wielder's book for a staff spell: of the books in use whose list has the spell,
 * the one with the highest caster level (first on a tie). Null when none has it.
 *
 * @param {Actor} actor
 * @param {object} classes - the spell's `learnedAt.class`
 * @returns {{ id: string, book: object, level: number }|null}
 */
export function staffBook(actor, classes) {
  const levels = classLevels(classes);
  if (!levels.size) return null;
  let best = null;
  for (const [id, book] of castingBooks(actor)) {
    const tag = bookListTag(actor, id, book);
    if (!levels.has(tag)) continue;
    const cl = Number(book.cl?.total) || 0;
    if (!best || cl > best.cl) best = { id, book, level: levels.get(tag), cl };
  }
  return best;
}

/** `[id, book]` for the books in use that cast from a class list. */
function castingBooks(actor) {
  return Object.entries(actor?.system?.attributes?.spells?.spellbooks ?? {})
    .filter(([id, book]) => book?.inUse && id !== 'spelllike' && book.class && book.class !== '_hd');
}

/**
 * Ids of an actor's books whose list has any of the given staff rows' spells: the books
 * that can recharge the staff (§16.9).
 */
export function staffBooks(actor, rows) {
  const lists = (rows ?? []).map((r) => classLevels(r.classes)).filter((m) => m.size);
  return castingBooks(actor)
    .filter(([id, book]) => {
      const tag = bookListTag(actor, id, book);
      return lists.some((m) => m.has(tag));
    })
    .map(([id]) => id);
}

/** The staff row a marked action casts, or null. */
function rowOf(item, mark) {
  return getStaffConfig(item).spells.find((r) => r.id === mark.row) ?? null;
}

/**
 * What a staff spell action casts at, for this wielder (§16.6):
 * - caster level: the staff's, or the wielder's for that spell's school if higher;
 * - spell level: the spell's level on the wielder's list, else the staff row's;
 * - ability modifier: the wielder's casting ability, else the minimum for the level;
 * - DC bonus: the wielder's school and universal spell DC bonuses.
 * With no book that has the spell (a Use Magic Device use) the staff's own numbers apply.
 *
 * @returns {{ cl: number, sl: number, ablMod: number, dc: number, bookId: string|null }}
 */
export function staffCastData(item, mark, rollData = {}) {
  const row = rowOf(item, mark);
  const staffCl = Number(item?.system?.cl) || 0;
  const rowLevel = Number(mark?.level) || 0;
  const found = row ? staffBook(item?.actor, row.classes) : null;
  if (!found) return { cl: staffCl, sl: rowLevel, ablMod: Math.floor(rowLevel / 2), dc: 0, bookId: null };

  const school = row.school;
  const schools = rollData.attributes?.spells?.school ?? {};
  const wielderCl = (Number(found.book.cl?.total) || 0) + (Number(schools[school]?.cl) || 0);
  const ability = found.book.ability;
  const ablMod = ability ? Number(rollData.abilities?.[ability]?.mod) || 0 : 0;
  const dc = (Number(schools[school]?.dc) || 0) + (Number(schools.all?.dc) || 0);
  return { cl: Math.max(staffCl, wielderCl), sl: found.level, ablMod, dc, bookId: found.id };
}

/**
 * `pf1GetRollData` on a staff spell action: put the wielder's numbers in. The action
 * computed its DC before this hook ran, so it is computed again here.
 */
export function onStaffRollData(doc, rollData) {
  const mark = staffActionMark(doc);
  if (!mark || !rollData) return;
  const item = doc.item;
  if (!isStaff(item)) return;
  try {
    const cast = staffCastData(item, mark, rollData);
    rollData.cl = cast.cl;
    rollData.sl = cast.sl;
    rollData.ablMod = cast.ablMod;
    rollData.staff = { dc: cast.dc, book: cast.bookId };
    if (cast.bookId) rollData.spellbook = rollData.spells?.[cast.bookId];
    if (doc.hasSave && typeof doc.getDC === 'function') rollData.dc = doc.getDC(rollData);
  } catch (err) {
    console.error(`${MODULE_ID} | staff roll data for "${item?.name}" failed`, err);
  }
}

/**
 * Override/Cancel prompt; resolves true to go ahead. Closing it cancels. `body` is HTML,
 * a paragraph unless it brings its own markup.
 */
export async function confirm(title, body) {
  const choice = await foundry.applications.api.DialogV2.wait({
    window: { title, icon: 'fa-solid fa-wand-sparkles' },
    content: body.startsWith('<') ? body : `<p>${body}</p>`,
    buttons: [
      { action: 'use', label: loc('PF1ME.Staff.UseAnyway'), icon: 'fa-solid fa-check' },
      { action: 'cancel', label: loc('Cancel'), icon: 'fa-solid fa-xmark', default: true },
    ],
    rejectClose: false,
  });
  return choice === 'use';
}

export const esc = (s) => foundry.utils.escapeHTML(String(s ?? ''));

/**
 * Checks before a staff spell is cast (§16.6, §16.8). Resolves false to stop the use.
 * - Not in hand: asked here only without pf1-equipment-profiles, which asks itself
 *   (through the held provider below) and has a setting to turn its prompt off.
 * - Not on any of the wielder's spell lists: casting it is a Use Magic Device use.
 *
 * @param {ActionUse} actionUse
 * @returns {Promise<boolean>}
 */
export async function staffCastGate(actionUse) {
  const action = actionUse?.action ?? actionUse?.shared?.action;
  const mark = staffActionMark(action);
  if (!mark) return true;
  const item = actionUse.item ?? action.item;
  const actor = item?.actor;
  if (!isStaff(item) || !actor) return true;
  // Out of charges: PF1 says so itself, so don't ask anything first.
  const charges = Number(item.charges ?? item.system?.uses?.value);
  if (Number.isFinite(charges) && charges < (Number(action.uses?.autoDeductChargesCost) || 1)) return true;

  if (!epHands() && item.system?.equipped !== true) {
    const ok = await confirm(loc('PF1ME.Staff.NotHeld.Title'), loc('PF1ME.Staff.NotHeld.Body', { item: esc(item.name) }));
    if (!ok) return false;
  }

  const row = rowOf(item, mark);
  if (row && !staffBook(actor, row.classes)) {
    const ok = await confirm(
      loc('PF1ME.Staff.NotOnList.Title'),
      loc('PF1ME.Staff.NotOnList.Body', { spell: esc(row.name), item: esc(item.name) }),
    );
    if (!ok) return false;
  }
  return true;
}

/**
 * Claim staves with pf1-equipment-profiles' held providers (its §20): a staff takes a
 * hand, has a grip, and gets its unequipped prompt. Its api is set at its own init.
 */
export function registerStaffHeld() {
  const hands = epHands();
  if (typeof hands?.registerHeld !== 'function') return;
  try {
    hands.registerHeld(HELD_ID, {
      // A weapon staff is a weapon there already, with its own grips.
      test: (item) => isStaff(item) && item.type !== 'weapon',
      grips: () => ['1h', '2h'],
      // Recharging is done by the caster, staff in hand or not (§16.9).
      usesHand: (item, options) => {
        const id = options?.actionId;
        return !(id && staffRechargeMark(item.actions?.get?.(id)));
      },
    });
  } catch (err) {
    console.error(`${MODULE_ID} | staff held provider not registered`, err);
  }
}
