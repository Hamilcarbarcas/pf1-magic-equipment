# PF1 Magic Equipment

A backbone for turning a plain Pathfinder 1e weapon into a magic one — and later,
armor — from directly inside the item sheet.

> **Status:** early development.
> See [DESIGN.md](DESIGN.md) for the full architecture.

## Requirements

- Foundry VTT v14 and the Pathfinder 1e system v12.0 or later
- **[libWrapper](https://github.com/ruipin/fvtt-lib-wrapper)** (required) — used to
  augment PF1's attack pipeline safely alongside other modules.

## What it does

On the sheet of a **weapon, suit of armor, shield or ammunition** you get an embedded **Magic
Equipment** section (right where the enhancement bonus lives, or under the ammunition settings) that lets you:

- **Link a base item** — drag an unmodified version of the item from a compendium
  onto the section. This is the pristine baseline everything is recomputed from, so
  applying repeatedly never compounds prices or weights.
  A plain item imported from a compendium (no enhancement bonus, caster level,
  masterwork or special material) links the compendium item it came from
  automatically; drop another item to replace it, or clear it.
- **Set the enhancement bonus** (+1 … +5).
- **Add special abilities** — a `+` button adds a row; each row narrows by category
  (+1…+5, Fixed cost, or All) and then picks the ability. Add as many as you like.
- **Choose a special material** (and an add-on material such as alchemical silver).
- **Toggle masterwork** (force-checked when an enhancement, ability, or a
  masterwork-requiring material is present).
- See the running **cost**: the fully-inclusive total, the delta vs. what the item
  currently costs, and an itemized breakdown — plus the caster level and aura the
  item will end up with.

Hitting **Apply** recomputes and writes the item's real numbers — value,
unidentified price, weight, hit points, hardness, masterwork, material, and base
enhancement bonus, plus, on armor and shields, the AC bonus, maximum Dex bonus,
armor check penalty and arcane spell failure with the material's adjustments folded
in.

### Price and weight

The item's own price and weight fields keep the mundane numbers, as PF1 expects. Its value is worked
out from them: masterwork, the material, and the enchantments are added each time PF1 asks what the
item is worth. PF1 adds these for a plain +1 or adamantine item too, but doesn't know about special
abilities and leaves out most weapon materials, so on an item that went through Apply this module's
amounts replace PF1's. A material changes the weight the same way.

Magic qualities added in PF1's own **Modifications** list count toward the total enhancement bonus
the item is priced at.

### Caster level and aura

Two checkboxes at the top of the section control the optional writes, both on by
default:

- **Rename** — name the item for its magic properties ("+2 Flaming Dagger") and give
  the unidentified item the base item's name.
- **Set aura** — recompute the caster level and school.

The caster level is the highest single contributor: three times the enhancement bonus,
or any special ability's own caster level, whichever is greater. Abilities aren't
summed — each carries its own prerequisite — so a *+1 flaming* longsword is caster
level 10, not 3. The school follows whichever contributor set the level, with a plain
enhancement bonus reading as transmutation; if several tie with different schools, the
aura lists them all. Aura strength and the identify DC follow from the caster level on
their own.

Both are recomputed from scratch, so removing the last magic property returns the item
to mundane. Untick them if you'd rather set the name or aura by hand.

### Weapons vs. armor

The two work differently, because the items do:

- **Weapon** abilities mostly fire when you attack, so they're injected at use-time
  and never touch the action's editable fields.
- **Armor and shield** abilities are passive bonuses while the item is worn, so
  they're written to the item as native changes and context notes and picked up by
  the system the moment it's equipped.

A **shield** is both. Its ability picker offers shield abilities *and* weapon
abilities, and any weapon ability you add applies to its shield bash. The shield's
enhancement bonus is an AC bonus and does not carry into the bash — that needs its
own enchantment, which isn't modelled.

An **animated** shield gets an **Animate** action (a move action) when you Apply.
Using it puts an **Animated** buff on the wielder for 4 rounds, with the boolean flag
`animatedShield`. Turning the buff off (grasping the shield), or letting it run out,
removes it, and the shield can't be animated again for 4 rounds. Animate also refuses
while the shield is already animated or isn't equipped. With PF1 Equipment Profiles, the shield needs no hand
while the buff lasts, and you're asked to re-grab or drop it when it ends.

Abilities that don't have an implementation yet still price, name and catalogue
correctly; on weapons they add a short footnote to the attack card describing what
they do.

### Double weapons

Needs PF1 Equipment Profiles, which makes a double weapon two linked items, one per end. Each end
has its own Magic Equipment section, so each is enchanted separately.

- The other end has no price or weight of its own. Applying it adds its cost, and any change in
  weight from its material, to the weapon.
- The weapon's cost breakdown shows that amount as **Other end**.
- Masterwork costs 300 gp an end. A special material is priced on that end's half of the weapon.

### Ammunition

An **ammunition** item gets the section too, and it takes
effect on any attack that fires it:

- **Enhancement bonus** to attack and damage, counted only when it's higher than the
  launcher's (RAW, they don't stack). Masterwork ammo gives +1 to attack the same way.
- **Special abilities**, from the abilities usable on ammunition. They add to the
  launcher's; one the launcher already has doesn't count twice.
- **Material.** Cold iron, silver, adamantine and the rest count against DR for that
  attack in the apply-damage dialog, as does what the enhancement bonus penetrates
  (+3 cold iron and silver, and so on) and an aligned ability (holy, …).
- **Per attack.** In a full attack each attack uses the ammo picked for it.
- **Priced per piece.** RAW magic ammunition is priced per 50, so the enchanting cost
  is divided by 50; masterwork is +6 gp a piece.

Apply fills in the item's own enhancement bonus, masterwork, and material, and this module puts
them into effect when the ammo is fired. PF1 itself only stores them. Merciful ammo
always deals nonlethal damage: its "deal lethal" toggle only appears when the launcher is
merciful too. The combat tab's damage column shows the launcher only.

### Staves

Equipment of type **Other** gets a **Staff** checkbox. Ticking it makes the item a slotless
staff with 10 charges (and a staff's weight, hardness, and hit points if it has none), and opens
the **Staff** section:

- **Caster level**, one for the whole staff. It warns under 8, the RAW minimum, and under any
  spell's own minimum.
- **Priced on**: the class list each spell's level is read from (Wizard by default). A spell
  that isn't on that list uses its lowest level; a level typed on a row overrides both.
- **Charges** (10; the Staff of the Magi has 50) and **Can't be recharged**.
- **Spells**: drag a spell onto the drop zone or type its name. Each row has its level, the
  charges one use spends, its share of the cost, and a note shown on its action.
- **Constant abilities**: the cost to create of each, entered by hand. Their effects go in the
  item's Changes, which apply while the staff is equipped.
- **Price**, with the cost to create itemized, the caster level and school, and the slot level
  that recharges it.

Pricing follows the book's staves: the highest-level spell costs 400 gp x level x caster level,
the next 300, every other 200, each divided by the charges it spends; a 0-level spell counts as
level 1/2. Two spells of the same level price the one that spends more charges first. The price
is twice that plus the abilities, with costly material components (enough for 50 uses, divided by
charges) added once. That reproduces most core staves' book prices.

**Apply** writes the price (on a quarterstaff, next to the weapon's own), caster level, aura (the school of the highest-level spell), and the
charges, and adds one action per spell action, named with its charge cost ("Fireball (2
charges)"). Each is a copy of the spell's own action: applying again rebuilds the copies from the
spells, so edit the spell, not the action. Actions you added yourself are left alone.

**Casting** from a staff uses the wielder's spellbook that has the spell on its list (the one
with the highest caster level, if several do): the caster level is the staff's or the wielder's,
whichever is higher, and the save DC uses the spell's level on that list, the wielder's casting
ability, and their school DC bonuses. Sheet previews show the same numbers. If none of the
wielder's books has the spell, using it asks first, since that takes Use Magic Device; it then
casts at the staff's own caster level and the minimum DC. A staff that isn't in hand asks too
(with **PF1 Equipment Profiles**, its unequipped prompt does this, and a staff takes a hand like
a weapon).

**Recharging**: Apply adds a **Recharge** action (not to a staff that can't be recharged). Using
it asks who recharges the staff (its owner, or another character you own whose spellbook has one
of its spells) and how:

- **Spend a spell slot** for one charge. The slot picker shows the books that have one of the
  staff's spells, and the staff's highest spell level as a hint; any slot is accepted.
- **Days of rest**: one charge per day, no slots spent and no time passed, for downtime.

It asks first if none of the caster's books has any of the staff's spells, or, for a slot, if the
staff or the caster already recharged one today. Holding the staff isn't needed. A chat message
records the recharge.

A **quarterstaff** can be a staff too: its weapon sheet gets the same **Staff** checkbox, after
Subtype, and the Staff section below the weapon section. It stays a weapon, with its enchantment
and attacks; attacking spends no charge. Its price is the weapon's plus the staff's, whichever
Apply runs, and the staff's readout shows the weapon part.

### Special materials

Beyond the price, weight, hardness and armor numbers Apply writes, a few materials
carry rules of their own:

- **Mithral armor** counts as one category lighter (heavy as medium, medium as light)
  for speed and other limits. Proficiency still uses the real category. This applies
  whether or not the armor went through Apply.
- **Adamantine armor** grants DR 1/– (light), 2/– (medium) or 3/– (heavy). Apply adds
  it to the armor's own Damage Reduction. Shields don't get DR.

**Kanthaal Steel** (homebrew, shown when *Include homebrew content* is on) combines
mithral, adamantine and cold iron:

- Hardness 20, 40 hit points per inch, half weight, always masterwork.
- Armor and shields: mithral's adjustments (armor check penalty −3, maximum Dex +2,
  spell failure −10%, but not below 5%). Armor also counts one category lighter and
  gets adamantine's DR, by its real category. Shields get no DR.
- Weapons: a +1 enhancement bonus to attack and damage that doesn't stack with any
  other enhancement bonus and doesn't make the weapon magic. They count as adamantine
  (ignoring hardness below 20), cold iron and mithral against damage reduction.
- Price: it has none, so the item is worth 0. The cost readout still
  shows what the enchantments would cost: +2,000 gp per point on armor and +4,000 gp
  per point on weapons, and fixed-cost abilities cost 50% more.
- Not yet modelled: the +50% hit points, crafting and rarity.

## Settings

All of these are comma-separated lists in the module settings, editable by the GM,
so table rulings and homebrew don't need a code change:

- **Rage buff names** / **Rage buff flags** — what counts as "raging" for
  rage-gated abilities such as Furious.
- **Extra bane creature types** — creature-type keys offered as Bane targets on top
  of the system's built-in list.
- **Bane humanoid subtypes** / **Bane outsider subtypes** — the subtype choices
  shown when Bane's designated foe is Humanoid or Outsider (those two types can't be
  designated on their own).
- **Always-masterwork materials** — materials that force the masterwork toggle. This
  is *in addition to* the materials the system already flags as always-masterwork, so
  a homebrew material registered with that flag is picked up without being listed.

And one checkbox:

- **Include homebrew content** (off by default) — offer non-RAW abilities and
  materials in the pickers. Turning it off only hides them from the pickers; anything
  already applied to an item keeps working, and is marked so you can find it.

## Optional: roll-bonuses integration

If [ckl-roll-bonuses](https://github.com/dmrickey/ckl-roll-bonuses) is installed,
you can also grant these abilities to a targeted weapon through its targeting
system — e.g. a buff that makes a weapon *axiomatic* while active. The mod is fully
functional without it.

The bonus is **Weapon Abilities (magic equipment)**. Each ability on it has an
optional **Only if** formula, resolved against the bonus's own item (so `@item.level`
and the actor's `@classes`, `@attributes` and so on are available) each time the weapon
is used. The ability is granted only when the formula is nonzero; leave it blank to
always grant it. A formula that fails to resolve withholds the ability and warns. This
lets one buff change what it grants as its owner levels, e.g. a class feature that
gives *flaming* at 5th level and *flaming burst* at 12th:

| Ability | Only if |
| --- | --- |
| Flaming | `lt(@classes.immolator.level, 12)` |
| Flaming Burst | `gte(@classes.immolator.level, 12)` |

(*Flaming burst* already includes *flaming*'s +1d6, so the two are made exclusive.)

Granted abilities reproduce the mod's *use-time* effects — bonus damage, attack/crit
bonuses, haste, damage-type changes, Merciful's "deal lethal" toggle, condition-on-hit
enrichers, and alignment-based **DR bypass** (a granted *holy* weapon counts as good
against DR, just like an applied one). The **actor-facing "while equipped" bonuses**
(Brawling, Courageous, …) still only exist when the ability is applied to the weapon,
because they're written to the item.

### Defense Bypass bonus

A second bonus type, **Defense Bypass (magic equipment)**, is for effects that weaken
the defenses an attack meets *without* being a weapon property: Smite Evil, Align
Weapon, Ki Strike, a bard's *bane of the fey*, a spell that pierces energy
resistance, and so on. Choose what it does from the **Mode** list at the top:

| Mode | Effect |
| --- | --- |
| **Bypass DR as** | Tick the properties the attack counts as (magic, epic, cold iron, silver, adamantine, or an alignment), or **Bypass ALL damage reduction** for Smite Evil, or **Bypass DR/—** for the rare effect that defeats untyped DR only |
| **DR Bypass** | The attack gets past DR of the chosen type |
| **DR Reduction** | DR of the chosen type is lower by the **Amount** |
| **ER Bypass** | Resistance to the chosen energy type is ignored |
| **ER Reduction** | Resistance to the chosen energy type is lower by the **Amount** |
| **Hardness Bypass** | Hardness is ignored |
| **Hardness Reduction** | Hardness is lower by the **Amount** |

- **Type:** a DR type, an energy type, or **Any**. DR also offers **DR/— only**.
  Hardness has no type.
- **Maximum** (bypasses only): only defenses this high or lower are ignored. A
  Hardness Bypass with a maximum of 19 gets through hardness 19 but not hardness 20,
  like adamantine. Blank means no limit.
- **Amount** (reductions only): an ER Reduction of 10 against Fire Resistance 15 leaves
  5. A defense can't go below 0.
- Maximum and Amount accept formulas, worked out from the bonus's item when the
  attack is made.

A DR Bypass treats the attack as having that type: DR 10/magic and good still needs
magic, but DR 10/good or silver is gone entirely. Bypasses apply first, then
reductions. If two bonuses give the same reduction, the higher one applies; they
don't add up. These rules match **Defense Override** in
[PF1 Defense Manager](https://github.com/Hamilcarbarcas/pf1-defense-manager), which
does the same thing from the defender's side ("attacks against this creature …").

An item holds one Defense Bypass, so one mode. Existing **DR Bypass** bonuses carry
over as **Bypass DR as**.

It is not weapon-specific: because it's a roll-bonus, it works on unarmed strikes and
natural attacks too, and roll-bonuses' own targeting decides which attacks it applies
to (use a *conditional* target — e.g. the target's alignment — to restrict Smite to
the creature you smote).

The bypass is recorded on the attack card as a footnote ("Bypasses all damage
reduction (Smite Evil)", "Ignores hardness of 19 or less (Sunder)") and stamped onto
the chat message, then read back when damage is applied — so it still works if the
buff has ended, or been switched off, between the roll and the GM clicking *apply
damage*.

> Damage reduction is only calculated in the **apply-damage dialog**. If damage is
> applied without it (shift-click, or an automation module that skips it), PF1
> applies no DR at all and there is nothing to bypass.

## Items from Foundry v13

The first time a GM opens the world, items that went through Apply on Foundry v13 are brought up to
date, after PF1's own migration. Their finished price goes back to the mundane one, and what was
stored with the module (an ammo item's bonus and material, adamantine armor's DR) moves to the item's
own fields. Leave the module on when you first open the world: PF1 gives actions and changes new ids
as it converts them, and this module makes it keep the old ones.

Compendiums are not included. To check them, and then update the unlocked ones:

```js
const api = game.modules.get("pf1-magic-equipment").api;
await api.migrate({ packs: true });                  // report only, in the console
await api.migrate({ dryRun: false, packs: true });
```

An item with no linked base is listed as a problem and left alone. Link one and Apply.

## Scripting API

The module exposes a small API at
`game.modules.get("pf1-magic-equipment").api` for macros and script calls.

Enumerate abilities (for a selection dialog):

```js
const api = game.modules.get("pf1-magic-equipment").api;
api.listAbilities();                    // every catalog -> [{ key, name, kind, category, homebrew }]
api.listAbilities("armor");             // just one catalog (category: '1'…'5' | 'fixed')
api.getAbility("Flaming");              // weapon catalog by default
api.getAbility("GhostTouch", "shield"); // keys are only unique within a kind
api.itemKind(item);                     // 'weapon' | 'armor' | 'shield' | 'ammo' | 'staff' | null
```

> Ability keys repeat across catalogs — *Ghost Touch*, *Defiant* and *Impervious*
> exist as weapon, armor and shield abilities with different prices and effects — so
> anything beyond the weapon catalog needs the kind.

Configure the roll-bonuses **Weapon Abilities (magic equipment)** bonus on an item
from a script — e.g. an "on create/use" script on a buff that lets the player pick an
ability and configures the bonus to it:

```js
const api = game.modules.get("pf1-magic-equipment").api;

// by ability key(s):
await api.rollBonus.setAbilities(item, ["Flaming"]);

// with parameters (e.g. Bane's designated foe):
await api.rollBonus.setAbilities(item, [{ key: "Bane", params: { creatureType: "undead" } }]);

// with an "Only if" formula per ability:
await api.rollBonus.setAbilities(item, [
  { key: "Flaming", condition: "lt(@classes.immolator.level, 12)" },
  { key: "FlamingBurst", condition: "gte(@classes.immolator.level, 12)" },
]);

// read back what's configured:
api.rollBonus.getAbilities(item);   // -> [{ category, key, params, condition? }]
```

`setAbilities` also ensures the item is flagged as a bonus source, so a plain buff
can be configured entirely from script. (The bonus still needs a roll-bonuses
*target* to decide which weapon/action it applies to — configure that on the buff.)

Configure the **Defense Bypass** bonus the same way:

```js
const api = game.modules.get("pf1-magic-equipment").api;

// Smite Evil – ignore damage reduction entirely:
await api.rollBonus.setBypass(item, { ignoreAll: true });

// Align Weapon / Ki Strike – count as specific properties:
await api.rollBonus.setBypass(item, { types: ["good"] });
await api.rollBonus.setBypass(item, { types: ["magic", "coldIron"] });

// The other modes: drBypass | drReduce | erBypass | erReduce | hardnessBypass | hardnessReduce
await api.rollBonus.setBypass(item, { mode: "hardnessBypass", max: "19" });
await api.rollBonus.setBypass(item, { mode: "erReduce", type: "fire", amount: "@cl" });

api.rollBonus.getBypass(item);   // -> { mode, types, ignoreAll, ignoreGeneric, type, amount, max }
api.bypass.choices();            // -> [{ key, label, group }] every id `types` accepts
```

For the other modes, `type` is a DR or energy type id, `"*"` for any, or `"-"` for
DR/— only; hardness takes none.

Build a staff from a script:

```js
await api.staff.mark(item, true);          // make Other equipment a staff
await api.staff.addSpell(item, spellUuid);  // a spell row, 1 charge
await api.staff.setConfig(item, { cl: 10, spellList: "cleric" });
api.staff.cost(item);                      // -> { price, cost, rows, rechargeLevel, warnings, ... }
await api.staff.apply(item);
```

## Credits

This mod is self-contained but builds on the work of others:

- **[pf1-auto-forge](https://github.com/mkahvi/fvtt-micro-modules)** — enhancement
  pricing/masterwork logic that inspired the recompute flow.
- **[pf1-magic-item-gen](https://github.com/Krisdyer/pf1-magic-item-gen)** — the
  weapon ability, special material, and cost data.

Their data has been adapted and bundled here with thanks.
