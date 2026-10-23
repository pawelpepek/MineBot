// Read-only queries about the game world used by the task manager and behaviors.

// Hostile by type, but only aggressive when provoked — never attacked unprompted.
const NEUTRAL = new Set(['enderman', 'zombified_piglin', 'piglin'])
// Too dangerous or pointless to fight: always flee.
const AVOID = new Set(['warden', 'creaking'])
// Hostile mobs that minecraft-data files under type 'mob' or 'animal'.
const EXTRA_HOSTILE = new Set(['slime', 'magma_cube', 'phantom', 'hoglin'])

const BAD_FOOD = new Set(['rotten_flesh', 'spider_eye', 'poisonous_potato', 'pufferfish', 'suspicious_stew', 'chorus_fruit'])

function isHostile (entity) {
  if (NEUTRAL.has(entity.name) || AVOID.has(entity.name)) return false
  return entity.type === 'hostile' || EXTRA_HOSTILE.has(entity.name)
}

function isAvoided (entity) {
  return AVOID.has(entity.name)
}

function ownerEntity (bot, owner) {
  return bot.players[owner]?.entity ?? null
}

function nearestEntity (bot, filter, maxDistance, from = bot.entity.position) {
  let best = null
  let bestDistance = maxDistance
  for (const entity of Object.values(bot.entities)) {
    if (entity === bot.entity || !filter(entity)) continue
    const distance = entity.position.distanceTo(from)
    if (distance <= bestDistance) {
      best = entity
      bestDistance = distance
    }
  }
  return best
}

function distanceTo (bot, entity) {
  return entity.position.distanceTo(bot.entity.position)
}

// Best edible item in the inventory, or null.
function bestFood (bot) {
  const foods = bot.registry.foodsByName
  let best = null
  for (const item of bot.inventory.items()) {
    const food = foods[item.name]
    if (!food || BAD_FOOD.has(item.name)) continue
    if (!best || food.effectiveQuality > foods[best.name].effectiveQuality) best = item
  }
  return best
}

module.exports = { isHostile, isAvoided, ownerEntity, nearestEntity, distanceTo, bestFood }
