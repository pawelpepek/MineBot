const { armorSlotOf, armorRank, weaponRank } = require('./equipment')
const { isValuable } = require('./itemCategories')

// What the bot takes from chests it finds out in the world ("poszukaj skrzyń"), and where it looks.
// Pure, for testing; the walking and the opening are in src/behaviors/lootChests.js.

// Worth carrying back whatever the bot has: the treasure of the game's loot tables. Besides these,
// everything "cenne rudy" means (ores, raw metal, ingots, nuggets, diamonds, coal… — src/items/itemCategories.js).
const TREASURE = new Set([
  'diamond_block', 'emerald_block', 'gold_block', 'iron_block', 'lapis_block',
  'golden_apple', 'enchanted_golden_apple', 'golden_carrot',
  'enchanted_book', 'name_tag', 'saddle', 'totem_of_undying', 'heart_of_the_sea', 'trident',
  'ender_pearl', 'experience_bottle', 'echo_shard', 'sniffer_egg', 'heavy_core', 'obsidian',
  'trial_key', 'ominous_trial_key', 'goat_horn'
])
const TREASURE_PATTERN = /^music_disc_|^disc_fragment_|_horse_armor$|_smithing_template$|^(diamond|netherite)_/

function isTreasure (name) {
  return TREASURE.has(name) || TREASURE_PATTERN.test(name) || isValuable(name)
}

// The stacks of one chest worth taking: [{ slot, name, count, forBot }]. forBot: an upgrade of the
// bot's own armor or weapon, a bow it lacks, arrows for its bow — it keeps those; the rest goes to the
// player. items: [{ slot, name, count, enchanted }]; gear: { worn: { head, torso, legs, feet } (items
// or null), weapon: rank of its best sword or axe, hasBow }. Within one chest only the best of each
// armor slot and the best weapon count as upgrades; worse enchanted ones still go to the player.
function pickLoot (items, gear = {}) {
  const picks = []
  const worn = { ...gear.worn }
  let weapon = gear.weapon ?? 0
  let hasBow = Boolean(gear.hasBow)
  const byValue = [...items].sort((a, b) => rankOf(b) - rankOf(a)) // the best piece first: it is the upgrade
  for (const item of byValue) {
    const { name } = item
    const slot = armorSlotOf(name)
    let forBot = false
    if (slot && armorRank(item) > armorRank(worn[slot])) {
      worn[slot] = item
      forBot = true
    } else if (weaponRank(item) > weapon) {
      weapon = weaponRank(item)
      forBot = true
    } else if (name === 'bow' && !hasBow) {
      hasBow = true
      forBot = true
    } else if (name === 'arrow' && hasBow) {
      forBot = true
    }
    if (forBot || item.enchanted || isTreasure(name)) picks.push({ slot: item.slot, name, count: item.count, forBot })
  }
  return picks.sort((a, b) => a.slot - b.slot)
}

function rankOf (item) {
  // a bow before arrows: arrows are taken for a bow, the one in the chest too
  return armorRank(item) * 10 + weaponRank(item) + (item.enchanted ? 1 : 0) + (item.name === 'bow' ? 0.5 : 0)
}

// A chest by one of the bot's homes, or its own chest, is the player's: within this many blocks
// of a remembered home or chest (doc/plan.md), in the same dimension, nothing is taken. The mine is
// no one's: chests found by it are a mineshaft's.
const PROTECTED_RADIUS = 64
const PROTECTED_PLACES = /^(home\d*|chest)$/

function isProtected (position, dimension, places) {
  return places.some(place => PROTECTED_PLACES.test(place.name) && place.dimension === dimension &&
    distance(place.position, position) <= PROTECTED_RADIUS)
}

function distance (a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

// Where a yaw faces on the ground (mineflayer: 0 faces north, −z, and grows to the west).
function facing (yaw) {
  return { x: -Math.sin(yaw), z: -Math.cos(yaw) }
}

// The eight ways to go, north first, clockwise.
const DIRECTIONS = [...Array(8).keys()].map(i => {
  const angle = i * Math.PI / 4
  return { x: Math.round(Math.sin(angle) * 1000) / 1000, z: Math.round(-Math.cos(angle) * 1000) / 1000 }
})
const COMPASS = ['północ', 'północny wschód', 'wschód', 'południowy wschód', 'południe', 'południowy zachód', 'zachód', 'północny zachód']

// "północny wschód" for a direction on the ground.
function compassName ({ x, z }) {
  const angle = Math.atan2(x, -z) // 0 north, east positive
  return COMPASS[((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8]
}

// Turned by a number of eighths of a circle, clockwise.
function turned ({ x, z }, eighths) {
  const angle = Math.atan2(x, -z) + eighths * Math.PI / 4
  return { x: Math.sin(angle), z: -Math.cos(angle) }
}

// Where leg `n` (from 1) of a trip ends: n legs of `length` blocks from where it set off.
function legTarget (origin, direction, n, length) {
  return { x: Math.round(origin.x + direction.x * n * length), y: Math.floor(origin.y), z: Math.round(origin.z + direction.z * n * length) }
}

// The way least looked through before, for a trip the player didn't point: the one whose legs end
// furthest from every place searched (areas: [{ x, z }]). With nothing searched, the first way.
function leastExplored (origin, areas, legs, length) {
  let best = null
  for (const direction of DIRECTIONS) {
    let score = 0
    for (let n = 1; n <= legs; n++) {
      const end = legTarget(origin, direction, n, length)
      score += Math.min(length, ...areas.map(area => Math.hypot(area.x - end.x, area.z - end.z)))
    }
    if (!best || score > best.score) best = { direction, score }
  }
  return best.direction
}

// "2× Diament, Zaklęta książka" for what was taken: { name: count }.
function describeLoot (taken, polishName = () => null) {
  return Object.entries(taken)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => {
      const label = polishName(name) ?? name.replace(/_/g, ' ')
      return count > 1 ? `${count}× ${label}` : label
    })
    .join(', ')
}

// The item has enchantments; false for one this version's reader doesn't know.
function hasEnchants (item) {
  try {
    return (item.enchants?.length ?? 0) > 0
  } catch {
    return false
  }
}

module.exports = { hasEnchants, pickLoot, isTreasure, isProtected, facing, compassName, turned, legTarget, leastExplored, describeLoot, DIRECTIONS, PROTECTED_RADIUS }
