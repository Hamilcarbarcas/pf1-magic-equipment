// Entry point: register the item-sheet injection and expose a small API.

import { MODULE_ID, itemKind, catalogKinds } from './config.mjs';
import { registerSections } from './sheet.mjs';
import { priceComponents, weightComponents } from './price.mjs';
import { MIGRATED_SETTING, migrate, migrateWorldOnce } from './migrate.mjs';
import {
  getConfig, setConfig, setBaseItem, clearBaseItem, resolveBase, applyToItem,
} from './item-config.mjs';
import {
  onConfigureDamage, onConfigureAttack, onKeepCritInputs, onInitAction, onPrepared, onConfigureMessage,
  patchActionUse, patchDamageDisplay, patchApplyDamage, registerWrapper,
} from './engine.mjs';
import { keepIds } from '../common/migration/keep-ids.mjs';
import { registerHandler, getHandler, hasHandler } from './ability-handlers.mjs';
// Side-effect import: registers the armor and shield ability handlers.
import './armor-handlers.mjs';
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
// Apply remembers its changes and actions by id: PF1 v12 must keep the ids when it converts v11 data.
Hooks.once('init', keepIds);

// Lighter armor categories and weight feed actor data prep, which runs before `setup`.
Hooks.once('init', () => {
  registerWrapper('pf1.models.item.EquipmentModel.prototype.applyEquippedEffects', lightenArmorCategory);
  registerWrapper('pf1.models.item.abstract.PhysicalItemModel.prototype.getWeightComponents', weightComponents);
  registerWrapper('pf1.models.item.abstract.PhysicalItemModel.prototype.getPriceComponents', priceComponents);
  game.settings.register(MODULE_ID, MIGRATED_SETTING, { scope: 'world', config: false, type: Boolean, default: false });
});

// UI
Hooks.once('init', registerSections);

// Use-time injection engine
Hooks.on('pf1.action.init', onInitAction);
Hooks.on('pf1.action.attack.configure', onConfigureAttack);
Hooks.on('pf1.action.damage.configure', onConfigureDamage);
Hooks.on('pf1CriticalEffects.keepCritInputs', onKeepCritInputs);
Hooks.on('pf1.action.prepared', onPrepared);
// Last hook before the card is created: snapshot the use's DR bypass onto it.
Hooks.on('pf1.action.message.configure', onConfigureMessage);
// Animated shields (§12.9): Animate is refused while animated or cooling down; using it starts
// the buff; the buff ending starts the cooldown.
Hooks.on('pf1.action.prepared', onPreAnimateUse);
Hooks.on('pf1.action.finished', onAnimateUse);
Hooks.on('updateItem', onAnimationEnded);
Hooks.on('deleteItem', onAnimationDeleted);
// Staves (§16.6): the wielder's caster level, spell level, and DC on the staff's spell actions.
Hooks.on('pf1.rollData', onStaffRollData);
// Transient roll-bonuses grants are released in a `finally` around ActionUse.process
// (see engine.patchActionUse) — not here, because pf1.action.finished never fires when
// the attack dialog is cancelled.
// Wrap PF1 methods: the end of a use, injected damage in the combat-tab damage column, and
// DR bypass at apply time.
Hooks.once('setup', () => {
  patchActionUse();
  patchDamageDisplay();
  patchApplyDamage();
  // Staves take a hand through pf1-equipment-profiles, whose api is set at its own init (§16.8).
  registerStaffHeld();
});

Hooks.once('ready', () => {
  migrateWorldOnce().catch((err) => console.error(`${MODULE_ID} | updating stored items failed`, err));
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
      // bring items stored by the Foundry v13 version up to date:
      //   await api.migrate();                                   // report only
      //   await api.migrate({ dryRun: false, packs: true });     // and unlocked compendiums
      migrate,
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
