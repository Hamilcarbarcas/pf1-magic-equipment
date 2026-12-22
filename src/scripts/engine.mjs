// Use-time injection engine. Reads an item's *applied* abilities and injects their
// effects into the in-flight roll/card WITHOUT mutating the action's editable data.
//
// Everything goes in through PF1's own hooks: attack and damage while each roll is being
// configured, notes and footnotes once the card's are gathered and before they are turned
// into HTML. Two methods are wrapped as well: the damage formula the combat tab shows, and
// `ActionUse#process`, whose every exit has to release what a use was granted.

import { MODULE_ID, isSupported, itemKind } from './config.mjs';
import { getAppliedAbilities, getAmmoStats } from './item-config.mjs';
import { getHandler } from './ability-handlers.mjs';
import { getAbility, getMaterial, materialTraits } from './data.mjs';
import { getSingleTargetActor } from './conditions.mjs';
import { staffCastGate } from './staff-cast.mjs';
import { staffActionMark, staffRechargeMark } from './staff.mjs';
import { staffRechargeUse } from './staff-recharge.mjs';
import {
  collectBypass, collectAmmoBypass, hasBypass, writeSnapshot, bypassFootnotes, clearBypassGrants,
  patchApplyDamage as installApplyDamagePatches,
} from './bypass.mjs';

/* --------------------------------------------------------------------------
 * Transient ability grants — abilities handed to an action for the duration of a
 * single use by the roll-bonuses bridge (see roll-bonuses-bridge.mjs). Keyed by
 * the in-flight action; populated before the rolls, cleared when the use ends.
 * ------------------------------------------------------------------------ */
const GRANTS = new Map();

/**
 * Add granted abilities for an action's current use (action -> Map<key, params>).
 * Entries are ability keys or `{ key, params }`; the first grant of a key wins.
 * @param {object} action the in-flight ItemAction.
 * @param {(string | { key: string, params?: object })[]} entries
 */
export function addGrant(action, entries) {
  if (!action || !entries?.length) return;
  let map = GRANTS.get(action);
  if (!map) GRANTS.set(action, (map = new Map()));
  for (const e of entries) {
    const { key, params } = typeof e === 'string' ? { key: e } : (e ?? {});
    if (key && !map.has(key)) map.set(key, params ?? {});
  }
}

/**
 * Attack-dialog conditionals we injected onto a granted action for one use, keyed by
 * action (action -> [conditional id]). Applied abilities get their conditional written
 * to the item at Apply; a *granted* ability has no such write, so we add it live for
 * the use (see ensureDialogConditionals) and remove it here.
 */
const INJECTED_CONDITIONALS = new Map();

/** Clear an action's transient grants (call at the end of the use). */
export function clearGrants(action) {
  if (!action) return;
  GRANTS.delete(action);
  clearBypassGrants(action);
  const injected = INJECTED_CONDITIONALS.get(action);
  if (injected) {
    for (const id of injected) action.conditionals?.delete?.(id);
    INJECTED_CONDITIONALS.delete(action);
  }
}

/**
 * Build the ctx helper that tells a handler if a named conditional is toggled on.
 * @param {object} action the in-flight Action.
 * @param {object} [shared] the use's shared data: its enabled conditionals, by id.
 */
function conditionalCheckerFor(action, shared) {
  const enabled = new Set(shared?.conditionals ?? []);
  return (name) => {
    if (shared?.[KEPT_KEY]?.conditionals.includes(name)) return true;
    const cond = action?.conditionals?.find((c) => c.name === name);
    return !!cond && enabled.has(cond.id);
  };
}

/** `shared` key of what a critical rolled after the use needs from it. */
const KEPT_KEY = 'pf1MagicEquipment';

/**
 * `pf1CriticalEffects.keepCritInputs(chatAttack, kept)`: pf1-critical-effects can roll critical
 * damage from the card, when the grants and the conditionals they brought are gone.
 */
export function onKeepCritInputs({ action, shared }, kept) {
  const enabled = new Set(shared.conditionals ?? []);
  const conditionals = [...(action.conditionals ?? [])].filter((c) => enabled.has(c.id)).map((c) => c.name);
  const grants = grantedAbilities(action).map(({ key, params }) => ({ key, params: foundry.utils.deepClone(params) }));
  if (conditionals.length || grants.length) kept.shared[KEPT_KEY] = { conditionals, grants };
}

function grantedAbilities(action) {
  const map = GRANTS.get(action);
  // The roll-bonuses bridge only ever grants from the weapon catalog.
  return map ? [...map].map(([key, params]) => ({ key, kind: 'weapon', params })) : [];
}

/**
 * Whether a used item runs through this engine as the attacking item: any supported
 * kind but ammunition, which is never the used item (it rides a launcher's attack,
 * see the ammunition section below).
 */
function isEngineItem(item) {
  return isSupported(item) && itemKind(item) !== 'ammo';
}

/* --------------------------------------------------------------------------
 * Ammunition — DESIGN.md §14
 *
 * PF1 picks ammo per attack (`shared.attacks[i].ammo`), but the roll hooks don't say which
 * attack is being rolled. PF1 adds each attack's card entry once its rolls are done, so the
 * one in progress is the one with no entry yet.
 * ------------------------------------------------------------------------ */

/** An ammo item that is more than plain, or null. */
function magicAmmo(actor, id) {
  const ammo = id ? actor?.items?.get(id) : null;
  if (itemKind(ammo) !== 'ammo') return null;
  const { enh, masterwork, materialKey, addonKey } = getAmmoStats(ammo);
  return enh || masterwork || materialKey || addonKey || getAppliedAbilities(ammo).length ? ammo : null;
}

/** The magic ammo the attack being rolled fired, or null. A roll made outside a use has none. */
function ammoForRoll(action, shared) {
  const attack = shared?.attacks?.[shared.chatAttacks?.length ?? 0];
  return magicAmmo(action?.actor, attack?.ammo?.id);
}

/** The magic ammo behind one of the card's attacks, or null. */
function ammoForCard(actionUse, chatAttack) {
  const attack = actionUse.shared.attacks.find((a) => a.chatAttack === chatAttack);
  return magicAmmo(actionUse.actor, attack?.ammo?.id);
}

/** Every distinct magic ammo a use fired, in attack order. */
function ammoForUse(actionUse) {
  const out = [];
  for (const atk of actionUse?.shared?.attacks ?? []) {
    const ammo = magicAmmo(actionUse.actor, atk?.ammo?.id);
    if (ammo && !out.includes(ammo)) out.push(ammo);
  }
  return out;
}

/**
 * The ammo's weapon-catalog abilities that the launcher doesn't already supply. RAW the
 * launcher's abilities carry to its ammunition, and two copies of one ability don't stack,
 * so a flaming arrow from a flaming bow adds its fire once.
 * @param {ItemPF} ammo
 * @param {{key: string}[]} launcher  the launcher's active abilities
 */
function ammoAbilities(ammo, launcher = []) {
  if (!ammo) return [];
  const have = new Set(launcher.map((a) => a.key));
  return getAppliedAbilities(ammo).filter((a) => (a.kind ?? 'weapon') === 'weapon' && !have.has(a.key));
}

/** An `enh` change for a roll. PF1 keeps only the highest one: enhancement bonuses don't stack. */
function enhChange(target, value, flavor) {
  return new pf1.models.components.MetaChange({
    formula: String(value), operator: 'add', target, type: 'enh', value, flavor,
  });
}

/** What the abilities raise an enhancement bonus by, as `{ value, flavor }`; Bane and Furious don't stack. */
function raisedBy(abilities, ctx) {
  let best = { value: 0, flavor: '' };
  for (const { key, params } of abilities) {
    const value = getHandler(key)?.enhancement?.({ ...ctx, params }) ?? 0;
    if (value > best.value) best = { value, flavor: getAbility(key)?.name ?? key };
  }
  return best;
}

/**
 * Put the enhancement bonuses PF1 doesn't know about into a roll's changes: a weapon material's
 * own, the fired ammo's (RAW, the higher of the ammo's and the launcher's counts), and what Bane
 * or Furious raises the bonus to. PF1 already added the weapon's own enhancement and masterwork.
 */
function addEnhancement(action, changes, target, { own, ammo, launcher, fromAmmo, ctx }) {
  if (!Array.isArray(changes) || action.isHealing) return;
  if (own) {
    const intrinsic = intrinsicEnh(action);
    if (intrinsic) changes.push(enhChange(target, intrinsic, getMaterial(action.normalMaterial)?.name ?? ''));

    const raised = raisedBy(launcher, ctx);
    if (raised.value) {
      // Masterwork is a +1 of the same type, but it isn't an enhancement bonus to raise.
      const masterwork = _loc('PF1.Masterwork');
      const bonuses = changes.filter((c) => c.type === 'enh' && c.operator !== 'set' && c.flavor !== masterwork);
      const current = Math.max(0, ...bonuses.map((c) => Number(c.value) || 0));
      changes.push(enhChange(target, current + raised.value, raised.flavor));
    }
  }
  if (ammo && WEAPON_ACTION_TYPES.has(action.actionType)) {
    const { enh, masterwork } = getAmmoStats(ammo);
    const value = enh + raisedBy(fromAmmo, ctx).value;
    if (value) changes.push(enhChange(target, value, ammo.name));
    else if (target === 'attack' && masterwork) changes.push(enhChange(target, 1, ammo.name));
  }
}

/** A staff's spell or Recharge action. */
function isStaffSpell(action) {
  return !!(staffActionMark(action) || staffRechargeMark(action));
}

/**
 * Item's persisted abilities plus any transient grants for this action's use,
 * restricted to the weapon catalog — this engine's seams are all attack-time, and
 * armor/shield abilities are passive worn effects handled at Apply instead.
 *
 * A shield reaches here through its bash action and correctly contributes only the
 * weapon-catalog abilities applied to it; its own shield abilities and its AC
 * enhancement bonus stay out of the attack.
 */
function activeAbilities(item, action) {
  // A weapon staff's spells aren't the weapon's attacks (§16.15).
  if (isStaffSpell(action)) return [];
  return [...getAppliedAbilities(item), ...grantedAbilities(action)]
    .filter((a) => (a.kind ?? 'weapon') === 'weapon');
}

/**
 * The DR bypass this use grants (see bypass.mjs).
 *
 * Only *granted* abilities are consulted: an ability applied to the weapon has
 * already had its alignment written to `action.alignments` at Apply, which the system
 * reads natively — re-adding it here would only duplicate the footnote. Grants have
 * no such write, which is exactly the gap.
 *
 * Deliberately not weapon-gated: a roll-bonuses bypass grant must also cover unarmed
 * strikes and natural attacks (Smite Evil applies to those), which are `attack` items.
 * @param {ItemPF} item
 * @param {object} action
 */
function bypassForUse(item, action) {
  return collectBypass(grantedAbilities(action), {
    item, action, actor: item?.actor, target: getSingleTargetActor(),
  });
}

/**
 * `pf1.action.message.configure(actionUse)`: the last hook before the chat message is
 * created. Snapshot the use's DR bypass onto the outgoing message, so apply-damage
 * still sees it if the granting buff has ended by the time the GM applies damage.
 */
export function onConfigureMessage(actionUse) {
  const bypass = bypassForUse(actionUse?.item, actionUse?.action);
  writeSnapshot(actionUse?.shared?.messageData, bypass, ammoBypassByAttack(actionUse));
}

/**
 * Each attack's ammo bypass, keyed by attack index: what the fired ammo's material,
 * enhancement bonus and abilities defeat. Keyed by index because PF1 opens apply-damage
 * for one attack of the card (`attackIndex`), and a full attack can fire mixed ammo.
 * The index is the card's: `shared.chatAttacks` order, which is what PF1 numbers.
 * @returns {Record<number, object>} empty when no attack fired magic ammo
 */
function ammoBypassByAttack(actionUse) {
  const out = {};
  const action = actionUse?.action;
  const item = actionUse?.item;
  const launcher = isEngineItem(item) ? activeAbilities(item, action) : [];
  const target = getSingleTargetActor();
  (actionUse?.shared?.chatAttacks ?? []).forEach((chatAttack, index) => {
    const ammo = ammoForCard(actionUse, chatAttack);
    if (!ammo) return;
    const b = collectAmmoBypass(ammo, getAmmoStats(ammo), ammoAbilities(ammo, launcher), {
      item, action, actor: item?.actor, target,
    });
    if (hasBypass(b)) out[index] = b;
  });
  return out;
}

/** Install the apply-damage wrappers that consume that snapshot. Call once at setup. */
export function patchApplyDamage() {
  installApplyDamagePatches(registerWrapper);
}

/**
 * The base weapon's damage type ids, gathered from the action's damage parts.
 * Used by contributions that add "untyped" damage which should instead match the
 * weapon (e.g. Holy's +2d6 on a slashing sword deals slashing). Falls back to
 * ['untyped'] if the action declares no typed damage.
 * @param {object} action
 * @returns {string[]}
 */
function baseDamageTypes(action) {
  const out = new Set();
  for (const p of action?.damage?.parts ?? []) {
    for (const id of p?.types ?? []) out.add(id);
  }
  return out.size ? [...out] : ['untyped'];
}

/** Action types that get PF1's masterwork bonus, and so a material's enhancement bonus. */
const WEAPON_ACTION_TYPES = new Set(['mwak', 'rwak', 'twak', 'mcman', 'rcman']);

/** A weapon material's own enhancement bonus (Kanthaal's +1), or 0. */
function intrinsicEnh(action) {
  if (itemKind(action?.item) !== 'weapon' || !WEAPON_ACTION_TYPES.has(action.actionType)) return 0;
  return materialTraits(action.normalMaterial).intrinsicEnh ?? 0;
}

/**
 * `pf1.action.damage.configure(action, options, { rollData, parts, changes })`: parts are
 * `{ base, extra[], damageType, type }`. On a critical hit PF1 rolls the normal damage once,
 * then the extra damage (multiplier - 1) times, and this fires for each; `rollData.critCount`
 * is 0 on the normal roll and counts the extra ones.
 * Energy (nonCrit) damage is therefore added on the normal roll only, so it lands
 * exactly once and is not multiplied.
 */
export function onConfigureDamage(action, options, extra) {
  const kept = options?.shared?.[KEPT_KEY];
  if (!kept?.grants.length || GRANTS.has(action)) return configureDamage(action, options, extra);
  addGrant(action, kept.grants);
  try {
    configureDamage(action, options, extra);
  } finally {
    GRANTS.delete(action);
  }
}

function configureDamage(action, options, { rollData, parts, changes }) {
  const item = action?.item;
  if (!item || !Array.isArray(parts)) return;
  const own = isEngineItem(item);
  const ammo = ammoForRoll(action, options?.shared);
  if (!own && !ammo) return;

  const launcher = own ? activeAbilities(item, action) : [];
  const fromAmmo = ammoAbilities(ammo, launcher);
  const applied = [...launcher, ...fromAmmo];

  // A broken weapon's extra roll has a multiplier of 1, so the count decides.
  const isCrit = (rollData?.critCount ?? 0) > 0 || (rollData?.critMult ?? 1) > 1;
  const base = {
    item, action, actor: item.actor, rollData, isCrit,
    target: getSingleTargetActor(),
    isConditionalEnabled: conditionalCheckerFor(action, options?.shared),
  };

  // Added on every firing, like PF1's own enhancement bonus, so it's multiplied on a crit.
  addEnhancement(action, changes, 'damage', { own, ammo, launcher, fromAmmo, ctx: base });

  for (const { key, params } of applied) {
    const handler = getHandler(key);
    if (!handler?.damage) continue;
    const label = getAbility(key)?.name ?? key;
    for (const c of handler.damage({ ...base, params }) ?? []) {
      if (!c?.formula) continue;
      const damageType = c.inheritType ? baseDamageTypes(action) : (c.types ?? ['untyped']);
      // Flavor label so the card shows the source, e.g. "1d6[Flaming]".
      const formula = (c.label ?? label) ? `${c.formula}[${c.label ?? label}]` : c.formula;
      const part = { base: formula, extra: [], damageType };

      if (c.onCrit) {
        // Burst-style: added on each crit-bonus firing, so a flat "1d10" here
        // totals (critMult - 1)d10 across the crit. Skipped on the normal roll.
        if (!isCrit) continue;
        part.type = 'crit';
      } else if (c.multiplied) {
        // Enhancement-style: added on every firing (once on the normal roll, once
        // per crit-bonus firing), so a +2 totals (critMult × 2) on a crit.
        part.type = isCrit ? 'crit' : 'normal';
      } else {
        // Energy-style (default): added once, on the non-crit roll, not multiplied.
        if (isCrit) continue;
        if (c.inheritType && parts[0]) {
          // Same damage type as the weapon (e.g. Merciful, Holy, Bane): fold into the
          // base damage instance as a modifier (parts[0].extra) instead of a separate
          // same-type line. It's added only on the normal roll — never the crit-bonus
          // roll — so it isn't multiplied, and it shares parts[0]'s damageType (plus
          // any augment like Merciful's nonlethal, applied below).
          (parts[0].extra ??= []).push(formula);
          continue;
        }
        part.type = 'nonCrit';
      }
      parts.push(part);
    }
  }

  // Type augmentation (e.g. Merciful adds 'nonlethal' to every damage part). Applied
  // after all contributions so it covers the weapon's own damage too.
  const augment = new Set();
  for (const { key, params } of applied) {
    const handler = getHandler(key);
    for (const t of handler?.augmentTypes?.({ ...base, params }) ?? []) augment.add(t);
  }
  if (augment.size) {
    for (const p of parts) {
      const cur = new Set(p.damageType instanceof Set ? [...p.damageType] : (Array.isArray(p.damageType) ? p.damageType : []));
      for (const t of augment) cur.add(t);
      p.damageType = [...cur];
    }
  }
}

/**
 * `pf1.action.attack.configure(action, config, rollOptions, { parts, changes, ... })`: inject
 * attack bonuses (formula strings like "2[Dueling]") and crit-range changes from applied
 * abilities. `rollOptions.critical` is the threat-range low bound.
 */
export function onConfigureAttack(action, config, rollOptions, { rollData, parts, changes, options }) {
  const item = action?.item;
  if (!item) return;
  const own = isEngineItem(item);
  const ammo = ammoForRoll(action, options?.shared);
  if (!own && !ammo) return;

  const launcher = own ? activeAbilities(item, action) : [];
  const fromAmmo = ammoAbilities(ammo, launcher);
  const applied = [...launcher, ...fromAmmo];
  const base = {
    item, action, actor: item.actor, rollData, target: getSingleTargetActor(),
    isConditionalEnabled: conditionalCheckerFor(action, options?.shared),
  };

  addEnhancement(action, changes, 'attack', { own, ammo, launcher, fromAmmo, ctx: base });

  for (const { key, params } of applied) {
    const handler = getHandler(key);
    const ctx = { ...base, params };

    if (handler?.attack && Array.isArray(parts)) {
      for (const b of handler.attack(ctx) ?? []) {
        if (!b?.value) continue;
        parts.push(`${b.value}[${b.flavor ?? key}]`);
      }
    }

    // Crit-range change (Keen): given the current low bound, return the new one.
    if (handler?.critRange && rollOptions && typeof rollOptions.critical === 'number') {
      const next = handler.critRange(rollOptions.critical, ctx);
      if (Number.isFinite(next)) rollOptions.critical = Math.max(2, Math.min(20, next));
    }
  }
}

/**
 * Add attack-dialog conditionals that a *granted* ability needs (e.g. Merciful's
 * "deal lethal" toggle). Applied abilities have this written to the action at Apply;
 * a grant has no such write, so we inject a live conditional onto the action's
 * collection before the dialog reads it. The injected entry is removed at clearGrants
 * (and would be dropped by the next data prep anyway, since it isn't in _source).
 * @param {object} action the in-flight ItemAction.
 */
function ensureDialogConditionals(action) {
  const conds = action?.conditionals;
  if (!conds) return;
  const Conditional = pf1.models.components.Conditional;
  for (const { key } of grantedAbilities(action)) {
    const name = getHandler(key)?.dialogConditional;
    if (!name) continue;
    // Skip if an equivalent conditional is already present (applied + granted).
    if (conds.find((c) => c.name === name)) continue;
    const cond = new Conditional(
      { _id: foundry.utils.randomID(8), name, default: false, modifiers: {} },
      { parent: action, strict: false },
    );
    conds.set(cond.id, cond);
    let ids = INJECTED_CONDITIONALS.get(action);
    if (!ids) INJECTED_CONDITIONALS.set(action, (ids = []));
    ids.push(cond.id);
  }
}

/**
 * `pf1.action.init(actionUse)`: runs before the attack dialog. Inject any
 * grant-only dialog conditionals, then set system use-options requested by active
 * abilities (e.g. Speed enables haste).
 */
export function onInitAction(actionUse) {
  const item = actionUse?.item;
  if (!isEngineItem(item)) return;
  const action = actionUse.action;

  ensureDialogConditionals(action);

  const useOptions = actionUse.shared?.useOptions;
  if (useOptions) {
    for (const { key } of activeAbilities(item, action)) {
      const opt = getHandler(key)?.useOption;
      if (opt) useOptions[opt] = true;
    }
  }
}

/**
 * Append a short placeholder footnote for each applied ability that has no
 * mechanical handler yet, so the card shows the weapon carries the ability even
 * before it's implemented.
 * @param {object} actionUse the in-flight ActionUse.
 */
function appendFootnotes(actionUse) {
  const item = actionUse.item;

  // The launcher's abilities, then each fired ammo's that the launcher doesn't have.
  const launcher = isEngineItem(item) ? activeAbilities(item, actionUse.action) : [];
  const applied = [...launcher];
  for (const ammo of ammoForUse(actionUse)) {
    for (const a of ammoAbilities(ammo, applied)) applied.push(a);
  }
  if (!applied.length) return;

  const footnotes = (actionUse.shared.templateData.footnotes ??= []);
  const base = {
    item, action: actionUse.action, actor: item.actor, target: getSingleTargetActor(),
    isConditionalEnabled: conditionalCheckerFor(actionUse.action, actionUse.shared),
  };
  const seen = new Set();
  for (const { key, params } of applied) {
    const handler = getHandler(key);
    if (handler?.footnote) {
      // Conditional ability: footnote only when it did not auto-apply. (Per instance,
      // since params may differ between two rows of the same ability.)
      const text = handler.footnote({ ...base, params });
      if (text) footnotes.push({ text });
    } else if (!handler && !seen.has(key)) {
      // Unimplemented ability: one placeholder so the card shows it's present.
      seen.add(key);
      const a = getAbility(key);
      if (a) footnotes.push({ text: a.summary || a.name });
    }
  }
}

/**
 * Append a footnote describing what this attack bypasses ("Counts as cold iron, good
 * for damage reduction"), so the players see the effect the GM's apply-damage dialog
 * will act on. Not weapon-gated, for the same reason `bypassForUse` isn't.
 * @param {object} actionUse the in-flight ActionUse.
 */
function appendBypassFootnotes(actionUse) {
  const footnotes = (actionUse.shared.templateData.footnotes ??= []);
  for (const text of bypassFootnotes(bypassForUse(actionUse.item, actionUse.action))) {
    footnotes.push({ text });
  }
}

/**
 * Add the effect-note enrichers (e.g. @Condition[…], @Bleed[…]) of *granted* abilities, and
 * of the fired ammo's, to the card's attacks. Applied abilities have these written to
 * the action at Apply (so PF1 already picks them up); these don't.
 * @param {object} actionUse the in-flight ActionUse.
 */
function appendEffectNotes(actionUse) {
  const { item, action } = actionUse;
  const own = isEngineItem(item);
  const launcher = own ? activeAbilities(item, action) : [];

  for (const chatAttack of actionUse.shared.chatAttacks) {
    // Applied launcher abilities already have their notes on the action, which is also why
    // the ammo skips those keys.
    const sources = own ? grantedAbilities(action) : [];
    const ammo = ammoForCard(actionUse, chatAttack);
    if (ammo) sources.push(...ammoAbilities(ammo, launcher));

    const extra = new Set();
    for (const { key } of sources) {
      const note = getHandler(key)?.effectNote;
      const text = typeof note === 'function' ? note() : note;
      if (text) extra.add(text);
    }
    if (extra.size) (chatAttack.effectNotes ??= []).push(...[...extra].map((text) => ({ text })));
  }
}

/**
 * `pf1.action.prepared(actionUse)`: every roll is made and PF1's own notes are gathered, but
 * neither they nor the footnotes are HTML yet.
 */
export function onPrepared(actionUse) {
  if (!actionUse?.item) return;
  try {
    appendFootnotes(actionUse);
    appendBypassFootnotes(actionUse);
    appendEffectNotes(actionUse);
  } catch (err) {
    console.error('pf1-magic-equipment | card notes failed', err);
  }
}

/**
 * The non-crit damage formulas our applied abilities contribute, for the
 * at-a-glance combat-tab column. Reuses the same handlers as the live roll (with
 * isCrit=false) so the column stays consistent with what actually rolls.
 *
 * The column has no specific target and no interactive conditional toggles, so each
 * handler self-reports what it would add "by default": always-on damage (energy,
 * Merciful's 1d6) shows; target-gated damage (Bane, Holy) returns nothing because
 * there is no target; a state-gated bonus (Furious's +2) shows only while the state
 * is currently satisfied. Crit-only riders (burst dice) are excluded from the base
 * column. Formulas are unlabelled — flavor brackets don't render in this column.
 * @param {object} action the action whose item we read.
 * @returns {string[]}
 */
function displayDamageFormulas(action) {
  const item = action?.item;
  if (!isEngineItem(item)) return [];
  const out = [];

  // The material's enhancement bonus, less whatever enhancement the column already has.
  const own = intrinsicEnh(action);
  if (own) {
    const enhSources = (action.damageSources ?? []).filter((c) => c.type === 'enh').map((c) => c.value || 0);
    const existing = Math.max(0, action.enhancementBonus || 0, ...enhSources);
    if (own > existing) out.push(String(own - existing));
  }

  const applied = isStaffSpell(action) ? [] : getAppliedAbilities(item);
  if (!applied.length) return out;

  const base = {
    item, action, actor: item.actor, rollData: {}, isCrit: false,
    target: null, isConditionalEnabled: () => false,
  };
  const raised = raisedBy(applied.filter((a) => (a.kind ?? 'weapon') === 'weapon'), base);
  if (raised.value) out.push(String(raised.value));
  for (const { key, params } of applied) {
    const handler = getHandler(key);
    if (!handler?.damage) continue;
    for (const c of handler.damage({ ...base, params }) ?? []) {
      if (c?.onCrit || !c?.formula) continue; // crit-only riders stay out of the base column
      out.push(c.formula);
    }
  }
  return out;
}

/**
 * Wrap `pf1.utils.formula.actionDamage` so injected damage shows in the combat-tab
 * damage column. Additive (appends to the string the original produced) — no
 * reimplementation of the formula builder. Call once at `setup`.
 */
export function patchDamageDisplay() {
  registerWrapper('pf1.utils.formula.actionDamage', function (wrapped, action, ...rest) {
    const base = wrapped(action, ...rest);
    try {
      const extra = displayDamageFormulas(action);
      if (extra.length && base && base !== 'NaN') return `${base} + ${extra.join(' + ')}`;
    } catch (err) {
      console.error('pf1-magic-equipment | combat-tab damage display failed', err);
    }
    return base;
  });
}

/**
 * Wrap `ActionUse#process`. Call once at `setup`.
 *
 * Grant teardown can't be a hook: `pf1.action.finished` fires only on the success path,
 * while `process` returns early whenever the attack dialog is cancelled, ammo or charges run
 * out, or a requirement check fails, leaving the grant and any injected dialog conditional
 * attached to the action. A `finally` covers every exit including a throw.
 */
export function patchActionUse() {
  registerWrapper('pf1.components.ActionUse.prototype.process', async function (wrapped, ...args) {
    try {
      // Staves: Recharge runs its own flow instead of PF1's use (§16.9); spells get
      // spell-list and hand checks, each with an override (§16.6).
      if (await staffRechargeUse(this)) return undefined;
      if (!(await staffCastGate(this))) return undefined;
      return await wrapped(...args);
    } finally {
      clearGrants(this.action);
    }
  });
}

/** Register an additive libWrapper WRAPPER, logging (not throwing) on failure. */
export function registerWrapper(path, fn) {
  const lw = globalThis.libWrapper;
  if (!lw?.register) {
    console.error(`pf1-magic-equipment | libWrapper not available; "${path}" wrapper not installed.`);
    return;
  }
  try {
    lw.register(MODULE_ID, path, fn, 'WRAPPER');
  } catch (err) {
    console.error(`pf1-magic-equipment | libWrapper registration failed for "${path}"`, err);
  }
}
