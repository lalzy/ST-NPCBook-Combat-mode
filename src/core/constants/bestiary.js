// Core Bestiary creatures, bosses, summons, and Neck appearance selector.

/**
 * Neck (Germanic shapeshifting water spirit) gender/appearance selector based on the user's NPC Book sexuality + gender:
 *   straight/heterosexual female -> 'male' (young boy)
 *   gay/lesbian/homosexual female -> 'female' (beautiful girl)
 *   straight/heterosexual male -> 'female'
 *   gay/homosexual male -> 'male'
 *   fallback: opposite of gender
 *   fall-fallback: 50/50 'male' or 'female'
 */
export function neckAppearance(userCard = {}, rng = Math.random) {
  const gender = String(userCard?.gender || userCard?.sex || '').trim().toLowerCase();
  const sex = String(userCard?.sexuality || userCard?.orientation || '').trim().toLowerCase();
  const isFemale = /\b(female|woman|girl|f)\b/.test(gender);
  const isMale = !isFemale && /\b(male|man|boy|m)\b/.test(gender);
  if (/\b(straight|hetero|heterosexual)\b/.test(sex)) {
    if (isFemale) return 'male';
    if (isMale) return 'female';
  }
  if (/\b(gay|lesbian|homo|homosexual)\b/.test(sex)) {
    if (isFemale) return 'female';
    if (isMale) return 'male';
  }
  if (/\b(bi|bisexual|pan|pansexual)\b/.test(sex)) {
    return rng() < 0.5 ? 'male' : 'female';
  }
  // Fallback: opposite of gender
  if (isFemale) return 'male';
  if (isMale) return 'female';
  // Fall-fallback: 50-50
  return rng() < 0.5 ? 'male' : 'female';
}

// their level (Progression's Core Threshold XP, counted with the creation exchanges); a boss (boss: true) may go past it.
const creature = (id, name, race, level, description, build, o = {}) => ({ id, name, race, level, description, build, ...o });
const boss = { boss: true };
const MAIL = ['Mail coif', 'Mail hauberk', 'Mail chausses', 'Reinforced boots'];
const PLATE = ['Great helm', 'Plate cuirass', 'Plate vambraces', 'Plate gauntlets', 'Plate greaves', 'Sabatons'];
// an older dragon's breath: the abilities library's Fire Breath of its age, in place of the Dragon race's Fire Breath
const breath = (age) => ({ name: `Fire Breath (${age})`, replaces: 'Fire Breath' });
// a raid boss: n more primary actions each turn (the Legendary trait, its count set here)
const legendary = (n) => ({ name: 'Legendary', effects: `legendary ${n}` });
const heads = (n) => [{ name: 'Many Heads', effects: `heads ${n}`, effect: `A hydra of ${n} heads: one bite per head each turn, and it dies only when every head is cut off.` }];

const CORE_CREATURES = [
  // ── outlaws and soldiers (Human and the other folk) ──
  creature('bandit_thug', 'Bandit Thug', 'Human', 1, 'A roadside robber with a club and a mean streak. Comes in gangs.',
    { attrs: { Vigor: 6 }, skills: { Maces: 25, Brawling: 15, Intimidation: 15 }, items: ['Club', 'Knife', 'Leather jerkin'], held: { primary: 'Club' } }),
  creature('bandit_archer', 'Bandit Archer', 'Human', 2, 'Shoots from the treeline while the thugs close in.',
    { attrs: { Vigor: 6 }, skills: { Bows: 35, Stealth: 20, Daggers: 15 }, items: ['Shortbow', { name: 'Arrows', qty: 20 }, 'Knife', 'Leather cap', 'Leather jerkin'], held: { primary: 'Shortbow' } }),
  creature('bandit_cutthroat', 'Bandit Cutthroat', 'Human', 3, 'A knife in the dark: quick, sneaky, and gone before the guards come.',
    { attrs: { Vigor: 7 }, skills: { Daggers: 35, Stealth: 50 }, traits: ['Sneakily'], items: [{ name: 'Dagger', qty: 2 }, 'Leather jerkin', 'Leather boots'], held: { primary: 'Dagger', off: 'Dagger' } }),
  creature('bandit_leader', 'Bandit Leader', 'Human', 5, 'Runs the gang by fear and the sword; rallies the others with a roar.',
    { attrs: { Vigor: 7, Guile: 7 }, skills: { 'One-Handed Swords': 55, Shield: 40, Intimidation: 40, Persuasion: 20 }, traits: ['Tough', 'Battle Cry'], items: ['Arming sword', 'Round shield', 'Brigandine', 'Kettle helm', 'Leather boots'], held: { primary: 'Arming sword', off: 'Round shield' } }),
  creature('bandit_captain', 'Bandit Captain', 'Human', 7, 'The outlaw lord of the region: a veteran swordsman in stolen mail, with a price on his head.',
    { attrs: { Vigor: 8, Guile: 7 }, skills: { 'One-Handed Swords': 70, Shield: 50, Intimidation: 45, Persuasion: 25, Perception: 20 }, traits: ['Tough', 'Duelist', 'Battle Cry'], items: ['Arming sword', 'Heater shield', ...MAIL, 'Minor healing potion'], held: { primary: 'Arming sword', off: 'Heater shield' } }),
  creature('human_assassin', 'Human Assassin', 'Human', 10, 'A master killer from the shadows: vanishes in plain sight and never misses an unseen strike.',
    { attrs: { Vigor: 10, Acuity: 8, Guile: 8 }, skills: { Daggers: 90, Stealth: 99, Perception: 50, Athletics: 40 }, traits: ['Sneakily', 'Assassin', 'Combat Reflexes', 'Quick Draw'], items: [{ name: 'Dagger', qty: 2 }, 'Leather jerkin', 'Leather boots'], held: { primary: 'Dagger', off: 'Dagger' } }),
  creature('hedge_mage', 'Hedge Mage', 'Human', 4, 'A renegade fire-mage who sells spells to whoever pays.',
    { attrs: { Acuity: 7 }, skills: { 'Fire Magic': 45, Lore: 20, Polearms: 10 }, traits: ['Magic Capacity'], abilities: ['Firebolt', 'Kindle'], items: ['Quarterstaff', 'Mage robes'], held: { primary: 'Quarterstaff' } }),
  creature('cultist', 'Cultist', 'Human', 2, 'A robed follower of a dark god: a dagger and a little death magic.',
    { attrs: { Guile: 6 }, skills: { 'Necrotic Magic': 30, Daggers: 15 }, traits: ['Magic Capacity'], abilities: ['Grave Touch'], items: ['Dagger', 'Mage robes'], held: { primary: 'Dagger' } }),
  creature('cult_priest', 'Cult Priest', 'Human', 6, 'Leads the dark rites; raises the fallen to fight again.',
    { attrs: { Acuity: 6, Guile: 8 }, skills: { 'Necrotic Magic': 60, Lore: 30, Intimidation: 25 }, traits: ['Magic Capacity', 'Focused Caster (Necrotic)'], abilities: ['Grave Touch', 'Wither', 'Dread', 'Raise Dead'], items: ['Dagger', 'Mage robes'], held: { primary: 'Dagger' } }),
  creature('town_guard', 'Town Guard', 'Human', 2, 'A spear, a shield and a long shift at the gate.',
    { attrs: { Vigor: 6 }, skills: { Polearms: 30, Shield: 20, Perception: 15 }, items: ['Spear', 'Round shield', 'Padded gambeson', 'Kettle helm'], held: { primary: 'Spear', off: 'Round shield' } }),
  creature('knight', 'Knight', 'Human', 6, 'A sworn knight in plate: hard to hurt and harder to move.',
    { attrs: { Vigor: 8 }, skills: { 'One-Handed Swords': 60, Shield: 50, Athletics: 25, Persuasion: 15 }, traits: ['Tough', 'Armored Veteran', 'Guardian'], items: ['Arming sword', 'Heater shield', ...PLATE], held: { primary: 'Arming sword', off: 'Heater shield' } }),
  creature('elf_ranger', 'Elf Ranger', 'Elf', 4, 'A forest warden who shoots twice before you see her.',
    { attrs: { Vigor: 6, Acuity: 6 }, skills: { Bows: 50, Stealth: 30, Survival: 25, Perception: 20 }, traits: ['Deadeye'], items: ['Longbow', { name: 'Arrows', qty: 20 }, 'Knife', 'Leather jerkin', 'Leather boots'], held: { primary: 'Longbow' } }),
  creature('dwarf_warrior', 'Dwarf Warrior', 'Dwarf', 4, 'Axe, mail and a grudge.',
    { attrs: { Vigor: 7 }, skills: { Axes: 45, Shield: 30, Athletics: 15 }, traits: ['Tough'], items: ['Battle axe', 'Round shield', 'Mail coif', 'Mail hauberk'], held: { primary: 'Battle axe', off: 'Round shield' } }),
  creature('orc_raider', 'Orc Raider', 'Orc', 2, 'A screaming raider with a hand axe and no fear.',
    { skills: { Axes: 30, Intimidation: 25, Athletics: 10 }, items: ['Hand axe', 'Leather jerkin'], held: { primary: 'Hand axe' } }),
  creature('orc_warchief', 'Orc Warchief', 'Orc', 7, 'Leads the warband from the front with a greataxe; every swing can take a limb.',
    { attrs: { Vigor: 8, Guile: 8 }, skills: { Axes: 70, Intimidation: 55, Athletics: 30 }, traits: ['Tough', 'Battle Cry', 'Hardy'], items: ['Greataxe', 'Brigandine', 'Kettle helm'], held: { primary: 'Greataxe' } }),
  creature('wolfkin_raider', 'Wolfkin Raider', 'Beastkin (Wolf)', 3, 'A beastkin hunter: spear in hand, fangs ready.',
    { attrs: { Vigor: 6 }, skills: { Polearms: 35, Brawling: 30, Survival: 20, Perception: 20 }, items: ['Spear', 'Leather jerkin'], held: { primary: 'Spear' } }),

  // ── goblins ──
  creature('goblin_sneak', 'Goblin Sneak', 'Goblin', 1, 'A small, nasty goblin with a knife and a sling. Never alone.',
    { skills: { Daggers: 20, Throwing: 15, Stealth: 20 }, items: ['Knife', 'Sling', { name: 'Sling stones', qty: 20 }], held: { primary: 'Knife' } }),
  creature('goblin_archer', 'Goblin Archer', 'Goblin', 1, 'Shoots from cover and runs when you get close.',
    { skills: { Bows: 25, Stealth: 20 }, items: ['Shortbow', { name: 'Arrows', qty: 15 }, 'Knife'], held: { primary: 'Shortbow' } }),
  creature('goblin_spearman', 'Goblin Spearman', 'Goblin', 2, 'A goblin in scraps of leather, hiding behind a spear.',
    { attrs: { Vigor: 6 }, skills: { Polearms: 30, Shield: 15, Stealth: 15 }, items: ['Spear', 'Buckler', 'Leather cap', 'Leather jerkin'], held: { primary: 'Spear', off: 'Buckler' } }),
  creature('goblin_shaman', 'Goblin Shaman', 'Goblin', 3, 'A bone-rattling witch doctor: poison darts and filthy remedies.',
    { attrs: { Acuity: 7 }, skills: { 'Primal Magic': 40, Lore: 15, Stealth: 15 }, traits: ['Magic Capacity'], abilities: ['Toxic Dart', 'Purge'], items: ['Quarterstaff'], held: { primary: 'Quarterstaff' } }),
  creature('goblin_trapper', 'Goblin Trapper', 'Goblin', 3, 'Nets, caltrops and bolas: it catches you, the others stab you.',
    { attrs: { Vigor: 6 }, skills: { Throwing: 40, Stealth: 35, Survival: 20 }, items: ['Net', 'Bola', 'Caltrops', 'Knife'], held: { primary: 'Net' } }),
  creature('goblin_assassin', 'Goblin Assassin', 'Goblin', 5, 'An ambushing specialist that strikes from the dark with twin daggers.',
    { attrs: { Vigor: 7, Acuity: 6 }, skills: { Daggers: 55, Stealth: 75, Perception: 25 }, traits: ['Sneakily', 'Quick Draw'], items: [{ name: 'Dagger', qty: 2 }, 'Leather jerkin'], held: { primary: 'Dagger', off: 'Dagger' } }),
  creature('goblin_boss', 'Goblin Boss', 'Goblin', 5, 'The biggest goblin in the warren, and the meanest.',
    { attrs: { Vigor: 8, Guile: 6 }, skills: { Maces: 50, Shield: 35, Intimidation: 35, Stealth: 20 }, traits: ['Tough'], items: ['Mace', 'Round shield', 'Leather cap', 'Brigandine'], held: { primary: 'Mace', off: 'Round shield' } }),
  creature('goblin_king', 'Goblin King', 'Goblin', 8, 'Crowned in scrap and bones; a cunning brute that fights dirty and never fights alone.',
    { attrs: { Vigor: 9, Acuity: 7, Guile: 7 }, skills: { Maces: 70, Shield: 50, Intimidation: 55, Deception: 40, Stealth: 30 }, traits: ['Tough', 'Battle Cry', 'Combat Reflexes'], items: ['Warhammer', 'Heater shield', 'Kettle helm', 'Brigandine', 'Healing potion'], held: { primary: 'Warhammer', off: 'Heater shield' } }),

  // ── beasts ──
  creature('dog', 'Dog', 'Dog', 1, 'A loyal hound with keen senses and a quick bite.', { skills: { Brawling: 20, Perception: 20, Survival: 20 } }),
  creature('cat', 'Cat', 'Cat', 1, 'A nimble, silent feline with sharp claws.', { skills: { Brawling: 15, Stealth: 20, Athletics: 15, Perception: 15 } }),
  creature('giant_rat', 'Giant Rat', 'Rat', 1, 'A dog-sized sewer rat with a filthy bite.', { skills: { Brawling: 25, Stealth: 25 } }),
  creature('viper', 'Viper', 'Snake', 1, 'A venomous snake in the grass.', { skills: { Brawling: 30, Stealth: 30 } }),
  creature('wild_boar', 'Wild Boar', 'Boar', 2, 'Charges, gores and charges again.', { attrs: { Vigor: 6 }, skills: { Brawling: 35, Survival: 20 } }),
  creature('dire_wolf', 'Dire Wolf', 'Wolf', 3, 'A wolf the size of a pony.', { attrs: { Vigor: 7 }, skills: { Brawling: 40, Survival: 25, Perception: 25 } }),
  creature('alpha_wolf', 'Alpha Wolf', 'Wolf', 5, 'Leads the pack; the others follow its howl.', { attrs: { Vigor: 8, Acuity: 6 }, skills: { Brawling: 55, Survival: 35, Perception: 35, Intimidation: 20 }, traits: ['Tough'] }),
  creature('cave_bear', 'Cave Bear', 'Bear', 5, 'A huge bear that doesn\'t like visitors.', { attrs: { Vigor: 7 }, skills: { Brawling: 55, Survival: 25 }, traits: ['Tough'] }, { size: 2 }),
  creature('spider_broodmother', 'Spider Broodmother', 'Spider', 6, 'A giant spider queen, bloated with venom; her webs fill the cave.', { attrs: { Vigor: 8 }, skills: { Brawling: 55, Athletics: 50, Stealth: 45 }, traits: ['Tough', 'Thick-skinned'] }, { size: 2 }),

  // ── monsters ──
  creature('ogre', 'Ogre', 'Ogre', 4, 'A hungry brute with a tree-trunk club.', { skills: { Maces: 40, Brawling: 35, Intimidation: 25 }, traits: ['Tough'], items: ['Club'], held: { primary: 'Club' } }, { size: 2 }),
  creature('troll', 'Troll', 'Troll', 6, 'It heals as fast as you cut it. Bring fire.', { attrs: { Vigor: 7 }, skills: { Brawling: 60, Intimidation: 40, Perception: 20 }, traits: ['Tough'] }, { size: 2 }),
  creature('hill_giant', 'Hill Giant', 'Giant', 8, 'As tall as a house; throws boulders and people.', { attrs: { Vigor: 8 }, skills: { Brawling: 65, Throwing: 50, Intimidation: 45 }, traits: ['Tough', 'Thick-skinned', 'Hardy'] }, { size: 3 }),
  creature('skeleton_warrior', 'Skeleton Warrior', 'Skeleton', 3, 'Old bones in old armor, still holding the line.', { attrs: { Vigor: 6 }, skills: { 'One-Handed Swords': 40, Shield: 30 }, items: ['Shortsword', 'Round shield', 'Mail coif', 'Mail hauberk'], held: { primary: 'Shortsword', off: 'Round shield' } }),
  creature('skeleton_archer', 'Skeleton Archer', 'Skeleton', 3, 'Rattling bones with a bow and a quiver of rusty arrows.', { attrs: { Vigor: 5, Acuity: 6 }, skills: { Bows: 45, Perception: 25 }, items: ['Shortbow', { name: 'Arrows', qty: 20 }, 'Knife'], held: { primary: 'Shortbow' } }),
  creature('skeletal_mage_fire', 'Skeletal Mage (Fire)', 'Skeleton', 5, 'An undead fire-caster stripped to the bone; burns foes with pure flame (no necrotic magic).',
    { attrs: { Acuity: 8 }, skills: { 'Fire Magic': 60, Lore: 30 }, traits: ['Magic Capacity'], abilities: ['Firebolt', 'Fireball', 'Fire Ward'], items: ['Quarterstaff'], held: { primary: 'Quarterstaff' } }),
  creature('skeletal_mage_cold', 'Skeletal Mage (Cold)', 'Skeleton', 5, 'An undead frost-caster of rimed bone; freezes foes solid (no necrotic magic).',
    { attrs: { Acuity: 8 }, skills: { 'Cold Magic': 60, Lore: 30 }, traits: ['Magic Capacity'], abilities: ['Frost Shard', 'Ice Lance', 'Ice Slick'], items: ['Quarterstaff'], held: { primary: 'Quarterstaff' } }),
  creature('skeletal_mage_shock', 'Skeletal Mage (Shock)', 'Skeleton', 5, 'An undead storm-caster crackling with arcs of lightning (no necrotic magic).',
    { attrs: { Acuity: 8 }, skills: { 'Shock Magic': 60, Lore: 30 }, traits: ['Magic Capacity'], abilities: ['Spark', 'Lightning Bolt', 'Thunderclap'], items: ['Quarterstaff'], held: { primary: 'Quarterstaff' } }),
  creature('ghoul', 'Ghoul', 'Zombie', 3, 'A hungry corpse that learned to run.', { attrs: { Vigor: 7 }, skills: { Brawling: 45, Stealth: 20 } }),
  creature('ghost', 'Ghost', 'Ghost', 3, 'A restless spirit: cold hands and a wail that freezes the heart.', { attrs: { Guile: 7 }, skills: { Brawling: 30, Intimidation: 40, Stealth: 30 } }),
  creature('wraith', 'Wraith', 'Wraith', 6, 'A shade of pure hate that drains the life from the land.', { attrs: { Guile: 8 }, skills: { Brawling: 45, Intimidation: 50, Stealth: 40, 'Necrotic Magic': 55 } }),
  creature('imp', 'Imp', 'Demon', 2, 'A small fiend that burns and lies.', { attrs: { Vigor: 4 }, skills: { Brawling: 30, Deception: 30, Stealth: 20 } }),
  creature('demon_brute', 'Demon Brute', 'Demon', 6, 'A horned fiend of the pit; its claws set you alight.', { attrs: { Vigor: 8 }, skills: { Brawling: 60, Intimidation: 50, Deception: 20 }, traits: ['Tough', 'Thick-skinned'] }),
  creature('harpy', 'Harpy', 'Harpy', 4, 'Shrieks from above, lulls prey with a haunting lullaby, then dives with her talons.', { skills: { Brawling: 40, Perception: 30, Intimidation: 30, 'Shock Magic': 25 }, abilities: ['Spark', 'Lullaby'] }),
  creature('lamia', 'Lamia', 'Lamia', 6, 'A snake-woman sorceress: she charms, she coils, she bites.', { attrs: { Acuity: 7 }, skills: { 'Arcane Magic': 50, Persuasion: 45, Deception: 40, Stealth: 30, Brawling: 30 }, abilities: ['Arcane Missile', 'Invisibility'] }),
  creature('fairy', 'Fairy', 'Fairy', 2, 'A small-bodied beautiful humanoid with insectoid wings: mushrooms, sleep and laughter.', { skills: { 'Primal Magic': 35, Perception: 15, Stealth: 20 } }),
  creature('shapeshifter', 'Shapeshifter', 'Shapeshifter', 6, 'A mimic that clones a target — adopting its weapons, traits, and stats while retaining its own racial traits.',
    { attrs: { Acuity: 7, Guile: 8 }, skills: { Deception: 65, Stealth: 50, Perception: 45 } }),
  creature('dryad', 'Dryad', 'Dryad', 5, 'Spirit of the ancient woods; binds intruders in roots and lulls them to sleep.',
    { attrs: { Acuity: 8, Guile: 7 }, skills: { 'Primal Magic': 60, Stealth: 45, Persuasion: 45 } }),
  creature('neck', 'Neck', 'Neck', 5, 'Germanic shapeshifting water spirit appearing as a young boy or beautiful girl matching its prey\'s attraction to lure them to a watery death.',
    { attrs: { Acuity: 6, Guile: 7 }, skills: { Persuasion: 55, Deception: 50, Instrument: 50, Stealth: 35 }, items: ['Flute'], held: { primary: 'Flute' } }),

  // ── vampires (2-form undead predators: Form 1 human-like with spells, Form 2 monstrous melee; can revert back) ──
  creature('vampire_spawn', 'Vampire Spawn', 'Vampire', 6, 'A newly turned vampire in human guise (Form 1). Immune to all magic except Fire, Holy, and Silver; drains life with its bite, turns into a bat, or shifts into its monstrous Form 2 (can revert back).',
    { attrs: { Vigor: 7, Acuity: 6, Guile: 7 }, skills: { 'One-Handed Swords': 55, Brawling: 55, Stealth: 50, Perception: 40 }, traits: ['Sneakily'], items: ['Shortsword', 'Leather jerkin'], held: { primary: 'Shortsword' } }),
  creature('vampire_noble', 'Vampire Noble', 'Vampire', 8, 'An aristocratic blood-drinker and dark spellcaster in human guise (Form 1). Shifting into monstrous Form 2 sacrifices its spells for brutal melee (can revert back). Immune to all magic except Fire, Holy, and Silver.',
    { attrs: { Vigor: 7, Acuity: 9, Guile: 10 }, skills: { 'One-Handed Swords': 65, Brawling: 60, 'Necrotic Magic': 70, 'Arcane Magic': 60, Persuasion: 65, Stealth: 60, Perception: 50 },
      traits: ['Magic Capacity', 'Duelist'], abilities: ['Dread', 'Hex', 'Life Drain', 'Invisibility', 'Arcane Missile'], items: ['Rapier', 'Leather jerkin'], held: { primary: 'Rapier' } }),
  creature('vampire_lord_lesser', 'Vampire Lord (Lesser)', 'Vampire', 10, 'Boss. A veteran vampire lord in human guise (Form 1) commanding dark magic and lethal bladework; shifting into monstrous Form 2 sacrifices its spells for terrifying melee power (can revert back). Immune to all magic except Fire, Holy, and Silver.',
    { attrs: { Vigor: 9, Acuity: 10, Guile: 11 }, sec: { Health: 45 }, skills: { 'One-Handed Swords': 80, Brawling: 75, 'Necrotic Magic': 85, 'Arcane Magic': 75, Persuasion: 75, Stealth: 70, Perception: 65 },
      traits: ['Magic Capacity', 'Duelist', 'Combat Reflexes'], abilities: ['Dread', 'Hex', 'Life Drain', 'Invisibility', 'Blink', 'Arcane Missile'], items: ['Rapier', 'Brigandine'], held: { primary: 'Rapier' } }, boss),
  creature('vampire_lord', 'Vampire Lord', 'Vampire (Monstrous)', 14, 'Boss. An apex monstrous Form 2 vampire (Lv14 raid threat): razor claws, deadlier life-draining bite, bat flight, and immunity to all magic except Fire, Holy, and Silver. Without a Vampire Slayer, a true raid encounter.',
    { attrs: { Vigor: 14, Acuity: 10, Guile: 12 }, sec: { Health: 95 }, skills: { Brawling: 95, Stealth: 80, Intimidation: 85, Perception: 75 }, traits: ['Combat Reflexes', 'Relentless', 'Hardy'] }, boss),

  // ── arachne: high-level, strong, deep reserves of magic ──
  creature('arachne_weaver', 'Arachne Weaver', 'Arachne', 10, 'A spider-bodied sorceress who weaves webs and spells alike; her reserves of magic run deep.',
    { attrs: { Vigor: 8, Acuity: 10 }, skills: { 'Arcane Magic': 99, 'Primal Magic': 60, Athletics: 45, Stealth: 45, Brawling: 35 }, traits: ['Signature School (Arcane)', 'Tireless', 'Double-spells'], abilities: ['Arcane Missile', 'Arcane Shield', 'Sleep Mist', 'Arcane Wave'] }),
  creature('arachne_sentinel', 'Arachne Sentinel', 'Arachne', 12, 'A temple guard of the spider-folk: halberd, lightning and eight legs that never tire.',
    { attrs: { Vigor: 11, Acuity: 10 }, skills: { Polearms: 80, 'Shock Magic': 80, Athletics: 55, Brawling: 45 }, traits: ['Tough', 'Tireless', 'Armored Caster', 'Combat Reflexes'], abilities: ['Lightning Bolt', 'Storm Shield', 'Haste', 'Chain Lightning'], items: ['Halberd', 'Brigandine', 'Kettle helm'], held: { primary: 'Halberd' } }),
  creature('arachne_matriarch', 'Arachne Matriarch', 'Arachne', 22, 'Boss. Queen of the spider-folk: a vast well of magic, venom and webs. A raid, not a fight.',
    { attrs: { Vigor: 13, Acuity: 17, Guile: 11 }, sec: { Health: 120 }, skills: { 'Arcane Magic': 99, 'Primal Magic': 99, 'Necrotic Magic': 80, Athletics: 70, Stealth: 60, Brawling: 70, Intimidation: 60 },
      traits: [legendary(2), 'Big brain', 'Tireless', 'Double-spells', 'Iron Will', 'Magic Synergy', 'Tough', 'Healthy boy', 'Combat Reflexes'],
      abilities: ['Arcane Missile', 'Arcane Shield', 'Counter-spell', 'Dispel Magic', 'Arcane Storm', 'Teleport', 'Sleep Mist', 'Venom Cloud', 'Paralyzing Toxin', 'Summon Spider', 'Hex', 'Blight'] }, { ...boss, size: 3 }),

  // ── hydras (bosses): 3, 6, and 8 heads; young 2 yd reach, adult/ancient 4 yd reach; severed heads regrow in 2 turns unless cauterized or frozen ──
  creature('hydra_youngling', 'Young Hydra', 'Hydra', 12, 'Boss. A young hydra of three heads; every head bites, and severed heads regrow in 2 turns unless cauterized or frozen. A party of four will bleed for it.',
    { attrs: { Vigor: 12 }, sec: { Health: 60 }, skills: { Brawling: 85, Perception: 45, Intimidation: 35 }, traits: ['Tough', 'Thick-skinned', 'Hardy', 'Relentless'] },
    { ...boss, size: 2, reactions: [{ trigger: 'if_attacked', action: 'ability', arg: 'Bite Off Head' }] }),
  creature('hydra_adult', 'Adult Hydra', 'Hydra', 20, 'Boss. A grown hydra of six heads, thick-scaled and regrowing every 2 turns unless cauterized or frozen. Bring a raid and fire.',
    { attrs: { Vigor: 14 }, sec: { Health: 30 }, skills: { Brawling: 90, Perception: 60, Intimidation: 55, Survival: 40 }, traits: [...heads(6), 'Tough', 'Thick-skinned', 'Hardy', 'Healthy boy'],
      abilities: [{ name: 'Bite (Adult Hydra)', replaces: 'Bite (Hydra)' }] },
    { ...boss, size: 3, reactions: [{ trigger: 'if_attacked', action: 'ability', arg: 'Bite Off Head' }] }),
  creature('hydra_ancient', 'Ancient Hydra', 'Hydra', 30, 'Boss. A swamp-titan of eight heads; each bite could fell an ox, and severed heads regrow in 2 turns unless cauterized or frozen. A raid of eight, and not all come home.',
    { attrs: { Vigor: 20 }, sec: { Health: 22 }, skills: { Brawling: 99, Perception: 75, Intimidation: 80, Survival: 60 }, traits: [...heads(8), 'Tough', 'Thick-skinned', 'Hardy', 'Combat Reflexes'],
      abilities: [{ name: 'Bite (Adult Hydra)', replaces: 'Bite (Hydra)' }] },
    { ...boss, size: 3, reactions: [{ trigger: 'if_attacked', action: 'ability', arg: 'Bite Off Head' }] }),

  // ── dragons (bosses): the race is the template; age is level, Health and a bigger breath ──
  creature('dragon_wyrmling', 'Dragon Wyrmling', 'Dragon', 12, 'Boss. A young dragon the size of a horse. A hard fight for a party of four.',
    { attrs: { Vigor: 8, Acuity: 7, Guile: 7 }, sec: { Health: 50 }, skills: { Brawling: 75, Intimidation: 55, Perception: 50, Lore: 30 }, traits: ['Tough', 'Combat Reflexes'] }, { ...boss, size: 2 }),
  creature('dragon_young', 'Young Dragon', 'Dragon', 18, 'Boss. A dragon in its first century: fast, proud and hungry. Too much for four.',
    { attrs: { Vigor: 12, Acuity: 9, Guile: 9 }, sec: { Health: 90 }, skills: { Brawling: 90, Intimidation: 70, Perception: 60, Lore: 45, 'Fire Magic': 60 },
      traits: [legendary(1), 'Tough', 'Combat Reflexes', 'Thick-skinned', 'Magic Capacity'], abilities: ['Firebolt', 'Fireball', breath('Young Dragon')] }, { ...boss, size: 3 }),
  creature('dragon_adult', 'Adult Dragon', 'Dragon', 25, 'Boss. A dragon in its prime, lord of a mountain and its hoard. A raid.',
    { attrs: { Vigor: 18, Acuity: 12, Guile: 12 }, sec: { Health: 150 }, skills: { Brawling: 99, Intimidation: 85, Perception: 70, Lore: 65, 'Fire Magic': 80 },
      traits: ['Tough', 'Combat Reflexes', 'Thick-skinned', 'Relentless', 'Iron Will', 'Healthy boy', 'Magic Capacity'],
      abilities: ['Fire Ward', 'Fireball', 'Inferno', breath('Adult Dragon'), { name: 'Bite (Elder Dragon)', replaces: 'Bite (Dragon)' }] }, { ...boss, size: 3 }),
  creature('dragon_ancient', 'Ancient Dragon', 'Dragon', 35, 'Boss. A dragon older than kingdoms: its breath melts castles, its will bends kings. A raid of eight at least, and expect to bury some.',
    { attrs: { Vigor: 24, Acuity: 16, Guile: 16 }, sec: { Health: 200 }, skills: { Brawling: 99, Intimidation: 99, Perception: 90, Lore: 99, 'Fire Magic': 99, Persuasion: 70 },
      traits: ['Tough', 'Combat Reflexes', 'Thick-skinned', 'Relentless', 'Iron Will', 'Healthy boy', 'Big brain', 'Magic Capacity', 'Focused Caster (Fire)', 'Spellwarded'],
      abilities: ['Fire Ward', 'Fireball', 'Inferno', 'Meteors', 'Wall of Fire', breath('Ancient Dragon'), { name: 'Bite (Elder Dragon)', replaces: 'Bite (Dragon)' }] }, { ...boss, size: 3 }),

  // ── lich, chimera, succubus/incubus, slimes, slime-girls, centaurs ──
  creature('lich', 'Lich', 'Lich', 18, 'Boss. An ancient undead arch-necromancer who cheated death: commands armies of the risen dead, freezes foes solid, and ends life with a word.',
    { attrs: { Vigor: 7, Acuity: 12, Guile: 10 }, sec: { Health: 80 }, skills: { 'Necrotic Magic': 99, 'Cold Magic': 99, 'Arcane Magic': 85, Lore: 99, Intimidation: 75, Perception: 65 },
      traits: [legendary(1), 'Big brain', 'Tireless', 'Double-spells', 'Iron Will', 'Focused Caster (Necrotic)', 'Spellwarded', 'Caretaker', 'Necromancer'],
      abilities: ['Wither', 'Hex', 'Blight', 'Rotting Flesh', 'All Life Must End', 'Ice Lance', 'Blizzard', 'Flash Freeze', 'Arcane Shield', 'Counter-spell', 'Dispel Magic', 'Teleport'],
      items: ['Arcane staff', 'Mage robes'], held: { primary: 'Arcane staff' } }, boss),
  creature('chimera', 'Chimera', 'Chimera', 10, 'Boss. A ferocious lion-bodied monster with a living venomous snake for a tail: the lion charges and mauls while the snake strikes independently out to 3 yards until severed.',
    { attrs: { Vigor: 10, Guile: 7 }, sec: { Health: 45 }, skills: { Brawling: 80, Athletics: 50, Perception: 55, Intimidation: 50 },
      traits: ['Tough', 'Combat Reflexes', 'Hardy'] }, { ...boss, size: 2 }),
  creature('succubus', 'Succubus', 'Succubus / Incubus', 7, 'A winged fiend of seduction and dark magic: charms foes, lulls them to sleep, drains life with a kiss, and strikes from the air.',
    { attrs: { Vigor: 7, Acuity: 6, Guile: 8 }, skills: { Persuasion: 75, Deception: 70, Stealth: 55, Brawling: 45, 'Arcane Magic': 55, 'Necrotic Magic': 55 },
      traits: ['Nimble', 'Iron Will'], abilities: ['Invisibility', 'Hex', 'Dread'] }),
  creature('incubus', 'Incubus', 'Succubus / Incubus', 7, 'A winged fiend of allure and ruin: beguiles prey with charm and lullaby, drains their vitality with a kiss, and hunts from the sky.',
    { attrs: { Vigor: 7, Acuity: 6, Guile: 8 }, skills: { Persuasion: 75, Deception: 70, Stealth: 55, Brawling: 45, 'Arcane Magic': 55, 'Necrotic Magic': 55 },
      traits: ['Nimble', 'Iron Will'], abilities: ['Invisibility', 'Hex', 'Dread'] }),
  creature('slime_poison', 'Poison Slime', 'Slime (Poison)', 3, 'A creeping mass of corrosive ooze: blades and arrows pass right through it (bring blunt weapons). Engulfs prey with Devour — 3 turns inside dissolves the body for good.',
    { attrs: { Vigor: 6 }, skills: { Brawling: 40 }, traits: ['Tough'] }),
  creature('slime_cold', 'Cold Slime', 'Slime (Cold)', 3, 'A creeping mass of freezing gel: blades and arrows pass right through it (weak to blunt and fire). Engulfs prey with Devour — 3 turns inside dissolves the body for good.',
    { attrs: { Vigor: 6 }, skills: { Brawling: 40 }, traits: ['Tough'] }),
  creature('slime_fire', 'Fire Slime', 'Slime (Fire)', 3, 'A creeping mass of molten ooze: blades and arrows pass right through it (weak to blunt and cold). Engulfs prey with Devour — 3 turns inside dissolves the body for good.',
    { attrs: { Vigor: 6 }, skills: { Brawling: 40 }, traits: ['Tough'] }),
  creature('slime_girl_poison', 'Slime-girl (Poison)', 'Slime-girl (Poison)', 6, 'A humanoid corrosive slime: immune to cut and pierce (weak to blunt), hurls innate toxic bolts and caustic bursts, and engulfs foes with Devour.',
    { attrs: { Vigor: 7, Guile: 7 }, skills: { Brawling: 60, Persuasion: 45, Stealth: 40 }, traits: ['Tough', 'Nimble'] }),
  creature('slime_girl_cold', 'Slime-girl (Cold)', 'Slime-girl (Cold)', 6, 'A humanoid freezing slime: immune to cut and pierce (weak to blunt and fire), hurls innate frost bolts and rime bursts, and engulfs foes with Devour.',
    { attrs: { Vigor: 7, Guile: 7 }, skills: { Brawling: 60, Persuasion: 45, Stealth: 40 }, traits: ['Tough', 'Nimble'] }),
  creature('slime_girl_fire', 'Slime-girl (Fire)', 'Slime-girl (Fire)', 6, 'A humanoid molten slime: immune to cut and pierce (weak to blunt and cold), hurls innate ember bolts and cinder bursts, and engulfs foes with Devour.',
    { attrs: { Vigor: 7, Guile: 7 }, skills: { Brawling: 60, Persuasion: 45, Stealth: 40 }, traits: ['Tough', 'Nimble'] }),
  creature('centaur_archer', 'Centaur Archer', 'Centaur', 4, 'A swift half-horse skirmisher who stays out of reach, looses arrows on the gallop, and kicks back anyone who gets close.',
    { attrs: { Vigor: 6, Acuity: 7 }, skills: { Bows: 55, Athletics: 40, Survival: 30, Brawling: 35 },
      traits: ['Fleet-footed', 'Deadeye'], items: ['Longbow', { name: 'Arrows', qty: 20 }, 'Knife', 'Leather jerkin'], held: { primary: 'Longbow' } }, { size: 2 }),
  creature('centaur_outrider', 'Centaur Outrider', 'Centaur', 8, 'A veteran centaur kiting master: reloads on the fly, leaps back 4 yards after every shot, and punishes pursuers with hoof kicks.',
    { attrs: { Vigor: 7, Acuity: 8 }, skills: { Bows: 99, Athletics: 60, Survival: 45, Perception: 40, Brawling: 50 },
      traits: ['Fleet-footed', 'Deadeye', 'Gangster', 'Fast Reload'], items: ['Longbow', { name: 'Arrows', qty: 25 }, 'Knife', 'Leather jerkin'], held: { primary: 'Longbow' } }, { size: 2 }),
];

/**
 * The Core Bestiary: the creatures the Core spells and effects bring in by name (summon, place, animate-corpse, a
 * condition's `rise`), then the Core creatures above. Each is a card of a race of the character sheet's Core races,
 * with a level and a build (window.NPCBookSheet.creatureSheet; the summoned ones are their bare race). They go in the
 * Core template's Bestiary once. A Patron is no creature here: each contract names its own.
 */
export const CORE_BESTIARY = [
  { id: 'zombie', name: 'Zombie', race: 'Zombie', description: 'A risen corpse: slow, tireless, feels no pain. Raise Dead raises a fresh body as one; All Life Must End makes them of the living.' },
  { id: 'skeleton', name: 'Skeleton', race: 'Skeleton', description: 'Animated bones. Raise Dead raises a decayed body as one; Rotting Flesh brings them in.' },
  { id: 'ice_wall', name: 'Ice Wall', race: 'Ice Wall', description: 'A wall of ice, 1 yard wide: nobody walks through it (the immaterial do), 15 Health. Wall of Ice puts it up.' },
  { id: 'living_tree', name: 'Living Tree', race: 'Living Tree', description: 'A tree come alive, rooted for good: 30 Health, weak to fire; binds with its roots out to 8 yards, slams with its branches twice a turn. Nature\'s Revenge grows it.' },
  { id: 'wolf', name: 'Wolf', race: 'Wolf', description: 'A fast pack hunter. Summon Wolf calls one.' },
  { id: 'giant_spider', name: 'Giant Spider', race: 'Spider', description: 'Venomous and web-spinning. Summon Spider calls one.' },
  { id: 'golem', name: 'Golem', race: 'Golem', description: 'Animated stone: slow, heavy, very hard to hurt. Summon Golem raises one.' },
  { id: 'lightning_elemental', name: 'Lightning Elemental', race: 'Lightning Elemental', description: 'A crackling spirit of the storm. Summon Lightning Elemental calls one.' },
  { id: 'fire_spirit', name: 'Fire Spirit', race: 'Fire Elemental', description: 'A spirit of flame. Summon Fire Spirit calls one.' },
  { id: 'ice_wraith', name: 'Ice Wraith', race: 'Ice Elemental', description: 'A spirit of frost. Summon Ice Wraith calls one.' },
  { id: 'guardian_spirit', name: 'Guardian Spirit', race: 'Celestial', description: 'A holy protector. Summon Guardian Spirit calls one.' },
  ...CORE_CREATURES,
];
