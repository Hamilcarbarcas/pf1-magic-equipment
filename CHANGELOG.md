# Changelog

## Unreleased

### Changed
- **Requires Foundry v14 and PF1 v12.** Use an earlier version on Foundry v13.
- **An item's price and weight fields keep the mundane numbers.** PF1 v12 works out what an item is
  worth from them; this module supplies the masterwork, material, and enchantment amounts, including
  special abilities and the weapon materials PF1 leaves out.
- **Items from Foundry v13 are updated the first time a GM opens the world,** after PF1's own
  migration. For compendiums, see the README.
- **Ammunition's enhancement bonus, masterwork, and material** are stored in PF1's own fields and
  show on its sheet.
- **Adamantine and Kanthaal armor's DR** is written to the armor's own Damage Reduction. PF1 Defense
  Manager is no longer needed for it.
- **Bane and Furious raise the enhancement bonus itself,** so the card shows one "+3" from Bane instead
  of +1 and +2.
- Notes about energy resistance and fortification show on AC, and notes about one skill show on that
  skill only.
- The cost of a double weapon's other end is counted as you change it, without applying the weapon again.
- The Magic Equipment and Staff sections follow the sheet's Play mode and the dark theme.

### Fixed
- **Mind Buttressing's +2 on Will saves and Amorphous's +5 Escape Artist** never applied; only their
  notes did. The update of Foundry v13 items adds them to armor that has these abilities.
- Mind Buttressing's bonus is a resistance bonus and Brawling's an enhancement bonus, so they no
  longer stack with others of the same type.
- A silvered weapon with no other special material gets past DR/silver. PF1 v12 misses it.
- Bucklers use a material's buckler price where it has one.

- Critical damage that PF1 Critical Effects rolls later from the card includes the fired ammunition's
  abilities and those lent to the weapon for that attack.

### Removed
- Notes that never appeared on any roll: Impervious, Cushioned, Restful, Comfort, Glamered,
  Burdenless, Heraldic, and Fitting.

### Added
- **Staves.** Equipment of type Other gets a **Staff** checkbox and a Staff section: caster
  level, the class list spells are priced on, charges, spells added by drag or by name, and
  hand-priced constant abilities. The price follows the book's staves (twice the spell formula,
  costly components added once). Apply writes the price, caster level, aura, and charges, and adds
  one action per spell that spends that spell's charges. Casting uses the wielder's caster level
  (if higher), spell level, casting ability, and school DC bonuses from the spellbook that has the
  spell; a spell on none of their lists, or a staff not in hand, asks first. With PF1 Equipment
  Profiles a staff takes a hand like a weapon. A Recharge action spends a spell slot for a charge
  (from the owner or another character you own), or adds a charge per day of rest without slots;
  a caster without the staff's spells, or a second recharge in a day, asks first. A quarterstaff
  can also be a staff, keeping its weapon enchantment and attacks, priced as both.
- **Double weapons, one end at a time.** With PF1 Equipment Profiles, each end of a double weapon
  has its own Magic Equipment section. Applying the other end adds its cost and any change in
  weight to the weapon, whose breakdown shows it as **Other end**.
- **Magic ammunition.** Ammunition items get the Magic Equipment section. When an attack fires
  the ammo, its enhancement bonus counts if it's higher than the launcher's (masterwork gives
  +1 to attack the same way), its abilities add to the launcher's, and its material, its
  enhancement bonus's penetration and aligned abilities count against DR for that attack.
  The picker offers only abilities usable on ammunition, and prices are per piece.
- **The base item fills itself in.** A weapon, armor or shield imported from a compendium, with no
  enhancement bonus, caster level, masterwork or special material, now links the compendium item it
  came from as its base when you open its sheet. Drop another item to replace it, or clear it.
- **Seeking weapons** set an `ignoreMissChance` boolean flag on Apply, which PF1 Cover and Sight reads to skip
  the concealment miss chance on ranged attacks. Re-apply existing seeking weapons to add it.
- **Wild armor and shields stay equipped through a shapechange.** Apply now sets the item's `wild` boolean flag,
  which astora-mod's polymorph forms leave on instead of melding. Re-apply existing wild armor and shields to add it.
- **Animated shields** get an **Animate** action (move action) on Apply. Using it puts
  a 4-round **Animated** buff on the wielder with the boolean flag `animatedShield`,
  which PF1 Equipment Profiles reads to free the shield's hand. When it ends, the shield
  can't be animated again for 4 rounds. Re-apply existing animated shields to add the
  action.
- **Kanthaal Steel** (homebrew) now has its full rules: hardness 20, half weight,
  mithral's armor adjustments (spell failure no lower than 5%), armor DR, a built-in
  +1 enhancement bonus on weapons, and counting as adamantine, cold iron, and mithral
  against DR and hardness. It has no set price, so it is worth 0 gp; the cost readout
  still shows what the enchantments cost, including Kanthaal's surcharge.
- **Mithral and Kanthaal armor counts as one category lighter** for speed and other
  limits, while proficiency still uses the real category.
- **Adamantine and Kanthaal armor grant DR** (1/– light, 2/– medium, 3/– heavy, by the
  armor's real category). Re-apply existing adamantine
  armor to add it.
- **Magic Equipment Abilities is now Weapon Abilities (magic equipment)**, and each
  ability on it has an optional **Only if** formula, resolved against the bonus's item at
  use time. The ability is granted only while the formula is nonzero, so one buff can
  grant *flaming* at 5th level and *flaming burst* at 12th. `rollBonus.setAbilities`
  accepts a `condition` per entry.
- Abilities granted through roll-bonuses now keep their parameters, so a granted
  **Bane** applies against its designated foe instead of only adding a footnote.
- **DR Bypass is now Defense Bypass (magic equipment)**, with a **Mode** list at the top.
  **Bypass DR as** is the original behavior, and existing bonuses keep it. Six new modes
  weaken other defenses the attack meets: DR, ER, or Hardness **Bypass** (ignore it,
  optionally only up to a maximum, so a Hardness Bypass up to 19 works like adamantine)
  and DR, ER, or Hardness **Reduction** (lower it by an amount). Maximum and Amount accept
  formulas. The same rules as PF1 Defense Manager's Defense Override, from the attacker's
  side.
- Initial scaffold of the Magic Equipment mod (weapons first; armor planned).
- Embedded **Magic Equipment** section on the weapon item sheet: set the base
  enhancement bonus, add special abilities (category-filtered picker), choose a
  special material, toggle masterwork, and link a base (unmodified) item.
- **Apply** recomputes the "easy" numbers from the linked base item — value,
  unidentified price, weight, hit points, hardness, masterwork, material, and base
  enhancement — and writes them to the weapon's native fields.
- **Optional renaming** (top-row checkbox, on by default): on Apply, rename the
  item to reflect its magic properties (e.g. "+2 Flaming Dagger") and set the
  unidentified name to the base item's name if it doesn't already have one.
- Live **cost readout**: fully-inclusive total, delta vs. the item's current cost,
  and an itemized breakdown.
- Self-contained catalog of weapon special abilities, special materials, and
  enhancement-value tables (see credits below).
- **Use-time effect engine (Phase 1):** applied abilities inject their effects
  when the weapon is used, without altering the action's editable fields.
  - Basic energy abilities — **Flaming, Frost, Shock, Corrosive** — add +1d6 of
    their type on a hit (rolled once, not multiplied on a critical).
  - Burst energy abilities — **Flaming Burst, Icy Burst, Shocking Burst,
    Corrosive Burst** — as above, plus extra energy on a confirmed critical scaled
    to the weapon's multiplier ((critMult − 1)d10).
  - **Thundering** — +1d8 sonic on a confirmed critical.
  - Alignment abilities — **Holy, Unholy, Anarchic, Axiomatic** — +2d6 against a
    single verified target of the opposed alignment; when there's no unambiguous
    qualifying target, nothing is added and a footnote notes the ability instead.
    On Apply they also mark the weapon as good/evil/chaotic/lawful (for DR bypass).
  - **Furious** — +2 effective enhancement (attack and damage) while the wielder is
    raging (detected via configurable buff names/flags).
  - **Bane** — pick a designated creature type; +2 enhancement and +2d6 against a
    verified target of that type. Humanoid/Outsider add a subtype selector; the
    subtype lists are GM-editable in settings.
  - **Keen** — doubles the weapon's threat range.
  - **Merciful** — all of the weapon's damage becomes nonlethal and it deals an
    extra 1d6, with a "deal lethal" toggle added to the attack dialog that suppresses
    both for that attack.
  - Injected damage that would be untyped now inherits the weapon's base damage
    type(s) (e.g. Holy on a longsword deals slashing).
  - Abilities can now carry **parameters** (e.g. Bane's foe), chosen via an extra
    control on the ability row.
- **Autocomplete** ability picker (type-ahead) in place of the dropdown.
- **Settings**: GM-editable lists for rage-buff names/flags (used by rage-gated
  abilities) and extra bane creature types.
- **Material add-ons** (e.g. alchemical silver): a second selector for add-on
  materials, filtered to those compatible with the chosen base material, with their
  cost and weight folded into the totals and written to the weapon's native
  `material.addon`.
  - Condition-on-hit abilities — **Ominous, Cruel, Bewildering, Wounding** — add a
    clickable condition enricher (`@Condition[…]`, or `@Bleed` via pf1-bleed-effects
    when installed) to the attack's effect notes.
  - **Speed** enables the system's haste attack option (an extra attack).
  - **Fortuitous** sets a `fortuitous` boolean item flag for personal automation use.
  - **Actor-facing abilities** — Brawling (a native +enh CMB change), and Courageous,
    Countering, Dueling, Repositioning, Leveraging, Jurist, Menacing, Benevolent,
    Valiant, Nimble Shot, Deceptive, Huntsman as targeted context notes on the wielder
    (written to the weapon, active while equipped).
  - **Condition-on-hit sweep** — Dazzling, Dazzling Radiance, Exhausting, Fervent,
    Heretical, Patriotic, Treasonous, Peaceful, Glitterwake, Pitfall, Anchoring,
    Debilitating, Distracting, Greater Distracting, Legbreaker, Limning, Phase Locking,
    Skewering, Plummeting, Silencing — clickable condition enrichers / reminders on the
    attack's effect notes.
  - Injected on-hit damage now also shows in the **combat-tab damage column**.
  - Any applied ability without an implementation yet adds a short **placeholder
    footnote** to the attack card describing that it's present.
  - Extensible handler registry exposed at
    `game.modules.get("pf1-magic-equipment").api.abilities` so effects can be
    added or overridden.
- **Optional ckl-roll-bonuses integration:** a "Magic Equipment Abilities" bonus
  type that grants weapon abilities to whatever roll-bonuses' targeting matches, for
  the duration of a use — e.g. a buff that makes a targeted weapon *axiomatic* while
  active. Uses the same autocomplete ability picker as the weapon sheet. Fed through
  the same engine; nothing is written to the weapon. Dormant if roll-bonuses isn't
  installed.
- Injected damage is now **labelled** with its source (e.g. `1d6[Flaming]`), and
  otherwise-untyped added damage (Merciful's 1d6, alignment dice) matches the
  weapon's own damage type.
- Same-type injected damage (Merciful, Holy/Unholy/Anarchic/Axiomatic, Bane) is now
  folded into the weapon's **base damage instance** as a modifier rather than shown as
  a separate same-type line — added only to the non-critical roll, so it still isn't
  multiplied on a crit.
- **libWrapper is now a required dependency.** The mod's hooks into PF1's attack
  pipeline are registered through libWrapper so it coexists with other modules that
  wrap the same methods. This fixes Merciful's "deal lethal" toggle having no effect
  when ckl-roll-bonuses was installed (roll-bonuses replaces the conditional-handling
  method, which bypassed the previous manual patch).
- Abilities granted through the **roll-bonuses** integration now also reproduce the
  use-time effects that on-item abilities get at Apply: **Merciful's "deal lethal"
  toggle** (injected onto the action for the use) and **condition-on-hit enrichers**
  (@Condition / @Bleed) on the attack's effect notes. (Actor-facing "while equipped"
  bonuses still require applying the ability to the item.)
- **Damage reduction bypass.** A new roll-bonuses bonus type, **DR Bypass**, lets a
  buff make attacks count as magic, epic, cold iron, silver, adamantine, or an
  alignment when the target's DR is checked — or ignore damage reduction outright
  (Smite Evil), or just DR/—. It isn't weapon-specific, so it covers unarmed strikes
  and natural attacks, and roll-bonuses' targeting decides which attacks it applies to.
  The bypass is snapshotted onto the attack's chat message, so it still applies if the
  granting buff ends before the GM applies damage, and it is summarised as a footnote
  on the card. Granted **Holy/Unholy/Anarchic/Axiomatic** now carry their alignment
  bypass too, closing the last gap between granted and applied alignment weapons.
  (DR is only calculated in the apply-damage dialog; damage applied without it has no
  DR to bypass.)
- **Caster level and aura are now set on Apply**, controlled by a new **Set aura**
  checkbox next to the renaming one (on by default). The caster level is the highest
  single contributor — three times the enhancement bonus, or any special ability's own
  caster level, whichever is greater — and the school follows whichever of those set
  it, with a plain enhancement bonus reading as transmutation. Where several abilities
  tie with different schools, the aura lists them all rather than picking one. Aura
  strength and the identify DC follow from the caster level automatically. The value
  is shown in the cost readout before you Apply.
- **Armor and shields are now supported** alongside weapons. The same embedded
  section appears on their sheets, with the full catalogs of armor (109) and shield
  (47) special abilities.
  - Apply writes the armor-specific native fields as well: AC bonus, enhancement
    bonus, maximum Dex bonus, armor check penalty and arcane spell failure, with the
    chosen material's adjustments folded in (mithral's −3 ACP, +2 max Dex, −10% ASF,
    half weight, and so on).
  - Armor and shield abilities are **passive bonuses while the item is worn**, so
    they're written to the item as native changes and context notes rather than
    injected into a roll. Implemented in this release: the Slick, Shadow and
    Aquadynamic lines, Corsair, Jousting, Amorphous, Mind Buttressing, Arrow
    Catching and Rebounding as real bonuses; Spell Resistance, Energy Resistance,
    Fortification, Ghost Touch, Poison Resistant, Defiant, Wild and around forty
    others as reminders on the relevant roll. Abilities without an implementation
    still price, name and catalogue correctly.
  - **Shields carry both catalogs.** A shield's ability picker offers shield
    abilities *and* weapon abilities, and weapon abilities apply to its shield bash
    through the same engine weapons use. The shield's enhancement bonus is an AC
    bonus and is deliberately not carried into the bash.
- **Homebrew content is now marked and gated.** An **Include homebrew content**
  setting (off by default) controls whether non-RAW abilities and materials appear
  in the pickers; anything already applied to an item keeps working regardless, and
  is flagged in the picker. Kanthaal Steel is included as a homebrew material.
- **Pricing fixes** (these affected weapons too):
  - Materials that list both a flat price and a per-pound price (mithral) no longer
    charge both. A mithral chain shirt priced at 16,650 gp instead of 4,000 gp.
  - Mixed enchantments are banded per pricing table and summed, rather than sharing
    a single band.
- **Fixed: roll-bonuses ability grants leaked when an attack was cancelled.**
  Cancelling the attack dialog (or running out of ammo or charges) left the granted
  abilities and any injected dialog toggle attached to the action, so the next attack
  could apply them again. Teardown now runs on every exit path.
- **Always-masterwork materials** are now a GM-editable setting, defaulting to
  Adamantine, Angelskin, Darkleaf, Darkwood, Dragonhide, Fire-Forged Steel,
  Frost-Forged Steel, Greenwood, Horacalcum, Kanthaal Steel, Mithral, Silversheen,
  Singing Steel, and Sunsilver. It's additive to the materials the system already
  flags, so homebrew materials registered with that flag still work unlisted.
- **Scripting API** at `game.modules.get("pf1-magic-equipment").api`:
  `listAbilities()`/`getAbility(key)` to enumerate the catalog,
  `rollBonus.setAbilities(item, keys)`/`rollBonus.getAbilities(item)` to configure the
  roll-bonuses "Magic Equipment Abilities" bonus from a macro or script call (e.g. a
  buff whose create/use script lets the player pick an ability), and
  `rollBonus.setBypass(item, config)`/`getBypass(item)` plus `bypass.choices()` for the
  DR Bypass bonus.

### Fixed
- **Animate works without Advanced Templates.** The Animate action is recognized by a flag on the action,
  and PF1's actions only kept flags while Advanced Templates (or astora-mod) added a field for them. The
  module now adds that field itself.
- Armor and shields now store their special material where PF1 keeps it, so the
  system's own material dropdown shows it. Re-apply existing armor to move it.
- An item configured in the sidebar or a compendium and then added to an actor no longer
  doubles its ability Changes when applied again. PF1 gives Changes new ids when an item
  lands on an actor, so the mod lost track of the ones it had added.

### Credits
- Enhancement/pricing logic adapted from **pf1-auto-forge**.
- Ability, material, and cost data adapted from **pf1-magic-item-gen**.
