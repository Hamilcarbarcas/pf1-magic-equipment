// Entry point: register the item-sheet injection and expose a small API.

import { MODULE_ID, itemKind, catalogKinds } from './config.mjs';
import { injectSection } from './sheet.mjs';
import {
  getConfig, setConfig, setBaseItem, clearBaseItem, resolveBase, applyToItem, remapAppliedChangeIds,
} from './item-config.mjs';
import {
  onPreDamageRoll, onPreAttackRoll, onCreateActionUse, onPreDisplayActionUse,
  patchActionUse, patchDamageDisplay, patchApplyDamage, registerWrapper,
} from './engine.mjs';
import { registerHandler, getHandler, hasHandler } from './ability-handlers.mjs';
// Side-effect import: registers the armor and shield ability handlers.
import './armor-handlers.mjs';
import './action-flags.mjs';
import { onAnimateUse, onAnimationDeleted, onAnimationEnded, onPreAnimateUse } from './animated.mjs';
import { listAbilities, getAbility } from './data.mjs';
import { registerSettings } from './settings.mjs';
import { registerMaterials } from './materials.mjs';
import { lightenArmorCategory } from './armor-category.mjs';
import { bypassChoices } from './bypass.mjs';
import { isStaff, getStaffConfig, setStaffConfig, setStaffMark, addStaffSpell, applyStaff, staffCost } from './staff.mjs';
import { onStaffRollData, registerStaffHeld, staffBook, staffCastData } from './staff-cast.mjs';
import { rechargeStaff } from './staff-recharge.mjs';
// registers the ckl-roll-bonuses.ready hook (no-op if absent); also exports the
// script-facing roll-bonus helpers used by the API below.
import {
  getRollBonusAbilities, setRollBonusAbilities, getRollBonusBypass, setRollBonusBypass,
} from './roll-bonuses-bridge.mjs';

// Settings (GM-editable match lists) and homebrew materials. The material registry
// fires its registration hook during system setup, so the listener must exist first.
Hooks.once('init', registerSettings);
registerMaterials();

// Lighter armor categories feed actor data prep, which runs before `setup`, so this one
// wrapper goes in at `init`.
Hooks.once('init', () => {
  registerWrapper('pf1.documents.item.ItemEquipmentPF.prototype.applyEquippedEffects', lightenArmorCategory);
});

// UI
Hooks.on('renderItemSheet', injectSection);

// Use-time injection engine
Hooks.on('pf1PreDamageRoll', onPreDamageRoll);
Hooks.on('pf1PreAttackRoll', onPreAttackRoll);
Hooks.on('pf1CreateActionUse', onCreateActionUse);
// Last hook before the card is created: snapshot the use's DR bypass onto it.
Hooks.on('pf1PreDisplayActionUse', onPreDisplayActionUse);
// Animated shields (§12.9): Animate is refused while animated or cooling down; using it starts
// the buff; the buff ending starts the cooldown.
Hooks.on('pf1PreActionUse', onPreAnimateUse);
Hooks.on('pf1PostActionUse', onAnimateUse);
Hooks.on('updateItem', onAnimationEnded);
Hooks.on('deleteItem', onAnimationDeleted);
// Staves (§16.6): the wielder's caster level, spell level, and DC on the staff's spell actions.
Hooks.on('pf1GetRollData', onStaffRollData);
// Transient roll-bonuses grants are released in a `finally` around ActionUse.process
// (see engine.patchActionUse) — not here, because pf1PostActionUse never fires when
// the attack dialog is cancelled.
// Wrap PF1 methods once its namespace exists: placeholder footnotes on the attack
// card, injected damage in the combat-tab damage column, and DR bypass at apply time.
Hooks.once('setup', () => {
  patchActionUse();
  patchDamageDisplay();
  patchApplyDamage();
  // Keep the applied Change ids valid when a configured item is added to an actor.
  registerWrapper('pf1.documents.item.ItemPF.prototype._preCreate', remapAppliedChangeIds);
  // Staves take a hand through pf1-equipment-profiles, whose api is set at its own init (§16.8).
  registerStaffHeld();
});

Hooks.once('ready', () => {
  const mod = globalThis.game?.modules?.get(MODULE_ID);
  if (mod) {
    mod.api = {
      getConfig, setConfig, setBaseItem, clearBaseItem, resolveBase, applyToItem,
      // catalog access for scripts/macros building a selection UI. Ability keys are
      // unique only within a kind, so both take one:
      //   api.listAbilities('armor')            // omit the kind for every catalog
      //   api.getAbility('GhostTouch', 'shield')
      listAbilities, getAbility, itemKind, catalogKinds,
      // configure the roll-bonuses "Weapon Abilities (magic equipment)" bonus from a script:
      //   const api = game.modules.get('pf1-magic-equipment').api;
      //   await api.rollBonus.setAbilities(buff, ['Flaming']);            // by key
      //   await api.rollBonus.setAbilities(buff, [{ key: 'Bane', params: { creatureType: 'undead' } }]);
      //   await api.rollBonus.setAbilities(buff, [{ key: 'FlamingBurst', condition: 'gte(@item.level, 12)' }]);
      //   await api.rollBonus.setBypass(buff, { ignoreAll: true });          // Smite Evil
      //   await api.rollBonus.setBypass(buff, { types: ['coldIron', 'good'] });
      //   await api.rollBonus.setBypass(buff, { mode: 'hardnessBypass', max: '19' });
      rollBonus: {
        getAbilities: getRollBonusAbilities, setAbilities: setRollBonusAbilities,
        getBypass: getRollBonusBypass, setBypass: setRollBonusBypass,
      },
      // every id `setBypass` accepts, as { key, label, group }
      bypass: { choices: bypassChoices },
      // let other mods implement/override ability effects
      abilities: { registerHandler, getHandler, hasHandler },
      // staves (DESIGN.md §16):
      //   await api.staff.mark(item, true);              // make Other equipment a staff
      //   await api.staff.addSpell(item, spellUuid);
      //   api.staff.cost(item);                          // { price, cost, rows, warnings, ... }
      //   await api.staff.apply(item);
      //   api.staff.book(actor, spell.system.learnedAt.class);  // { id, book, level, cl } or null
      staff: {
        isStaff, getConfig: getStaffConfig, setConfig: setStaffConfig, mark: setStaffMark,
        addSpell: addStaffSpell, apply: applyStaff, cost: staffCost,
        // the wielder's book for a spell (by its learnedAt.class), and an action's cast numbers
        book: staffBook, castData: staffCastData,
        // open the Recharge dialog, as the staff's Recharge action does
        recharge: rechargeStaff,
      },
    };
  }
});
