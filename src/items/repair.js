// Mending a pickaxe on the anvil the player showed ("tu masz kowadło"), with ingots from the chest
// under the smelter (doc/command-tree.md#repairing-the-pickaxe). An anvil asks experience levels:
// one per ingot, plus the pickaxe's prior-work penalty (0, 1, 3, 7, 15, 31: it doubles and adds one
// with every repair), and refuses 40 or more in survival ("Too Expensive!") — some six repairs per
// pickaxe. So it mends seldom and fully: only once a pickaxe is half worn.
const ANVILS = ['anvil', 'chipped_anvil', 'damaged_anvil']
// What each pickaxe is mended with: only the smelter's metals. Diamonds stay for the player.
const REPAIR_MATERIALS = {
  iron_pickaxe: { name: 'iron_ingot', label: 'sztabek żelaza' },
  golden_pickaxe: { name: 'gold_ingot', label: 'sztabek złota' }
}
const MAX_UNITS = 4 // each ingot mends a quarter of the full durability
const TOO_EXPENSIVE = 40
const WORN_ENOUGH = 0.5 // of the full durability used: worth a trip to the anvil

const damage = item => item.durabilityUsed ?? 0

// Ingots that mend `item` fully (the last one may mend less than its quarter), at most 4.
function repairUnits (item) {
  const quarter = Math.floor(item.maxDurability / 4)
  return Math.min(MAX_UNITS, Math.ceil(damage(item) / quarter))
}

// Levels the anvil asks for `units` ingots.
function repairLevels (item, units = repairUnits(item)) {
  return units + (item.repairCost ?? 0)
}

// The pickaxe to mend: the most worn one there is a material for, at least `minWear` of it used
// (asked for "napraw kilof", any wear will do). → the item, or null.
function pickaxeToRepair (items, { minWear = WORN_ENOUGH } = {}) {
  const worn = item => damage(item) / item.maxDurability
  return items
    .filter(item => REPAIR_MATERIALS[item.name] && item.maxDurability && damage(item) > 0 && worn(item) >= minWear)
    .sort((a, b) => worn(b) - worn(a))[0] ?? null
}

module.exports = { ANVILS, REPAIR_MATERIALS, TOO_EXPENSIVE, repairUnits, repairLevels, pickaxeToRepair }
