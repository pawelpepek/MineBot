// Read-only queries about the game world used by the task manager and behaviors.

// Hostile by type, but only aggressive when provoked — never attacked unprompted.
const NEUTRAL = new Set(['enderman', 'zombified_piglin', 'piglin'])
// Too dangerous or pointless to fight: always flee.
const AVOID = new Set(['warden', 'creaking'])
// Blow up next to whoever hits them: never fought hand to hand, only run from (a bow is fine).
// In game the bot died three times attacking creepers.
const EXPLOSIVE = new Set(['creeper'])
// Hostile mobs that minecraft-data files under type 'mob' or 'animal'.
const EXTRA_HOSTILE = new Set(['slime', 'magma_cube', 'phantom', 'hoglin'])
// Hostiles that hurt from a distance, or blow up: getting away from them helps. Every other one
// fights hand to hand and follows the bot — turning its back on it only gets the bot hit from behind.
const KEEP_AWAY = new Set(['skeleton', 'stray', 'bogged', 'witch', 'pillager', 'evoker', 'blaze', 'ghast',
  'breeze', 'shulker', 'guardian', 'elder_guardian', 'creeper'])

const BAD_FOOD = new Set(['rotten_flesh', 'spider_eye', 'poisonous_potato', 'pufferfish', 'suspicious_stew', 'chorus_fruit'])

function isHostile (entity) {
  if (NEUTRAL.has(entity.name) || AVOID.has(entity.name) || EXPLOSIVE.has(entity.name)) return false
  return entity.type === 'hostile' || EXTRA_HOSTILE.has(entity.name)
}

function isAvoided (entity) {
  return AVOID.has(entity.name)
}

function isExplosive (entity) {
  return EXPLOSIVE.has(entity.name)
}

function isMelee (entity) {
  return !KEEP_AWAY.has(entity.name)
}

function isDroppedItem (entity) {
  return entity.name === 'item'
}

// A player-thrown item appears at the thrower's eye height, straight above their feet.
// Blocks they mine drop at the block's centre, at least ~1 block away sideways.
function isThrownBy (item, player) {
  const dx = item.position.x - player.position.x
  const dz = item.position.z - player.position.z
  const dy = item.position.y - player.position.y
  return Math.hypot(dx, dz) < 0.6 && dy > 1 && dy < 2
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

// Food the bot would eat itself (not rotten flesh and the like).
function isEdible (name, registry) {
  return Boolean(registry.foodsByName[name]) && !BAD_FOOD.has(name)
}

module.exports = { isHostile, isAvoided, isExplosive, isMelee, isDroppedItem, isThrownBy, ownerEntity, nearestEntity, distanceTo, bestFood, isEdible }
