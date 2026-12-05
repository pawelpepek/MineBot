const { isNaturalTerrain } = require('./resources')
const { sleep } = require('../delay')

const CHEST_BLOCKS = ['chest', 'barrel'] // not trapped chests: a player's trap may hang on one
const LIDDED = ['chest'] // won't open under a solid block; a barrel opens whatever is on it
const FOUND = 64
const SPAWNER_RADIUS = 8
const LID_TRIES = 4 // sand and gravel fall back onto a buried chest
const LID_SETTLE_MS = 400
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]]

// Chests in the world the bot can look into (src/behaviors/lootChests.js): a chest or barrel block,
// or a minecart with a chest — each as { block | entity, position }.

// Chests and barrels within `radius` (the bot has every loaded block, underground ones too); of a
// double chest only one half: both open the same inventory.
function chestBlocks (bot, radius) {
  const matching = CHEST_BLOCKS.map(name => bot.registry.blocksByName[name]?.id).filter(id => id !== undefined)
  return bot.findBlocks({ matching, maxDistance: radius, count: FOUND })
    .map(position => bot.blockAt(position))
    .filter(block => block && block.getProperties?.().type !== 'right')
    .map(block => ({ block, position: block.position }))
}

// Minecarts with chests: a mineshaft's loot.
function chestCarts (bot, radius) {
  return Object.values(bot.entities)
    .filter(e => e.name === 'chest_minecart' && e.isValid !== false && e.position.distanceTo(bot.entity.position) <= radius)
    .map(entity => ({ entity, position: entity.position.floored() }))
}

// The chest is still there to open: the block a chest or barrel, the minecart not gone.
function isThere (bot, target) {
  return target.entity ? target.entity.isValid !== false : CHEST_BLOCKS.includes(bot.blockAt(target.position)?.name)
}

// A spawner next to it: a dungeon's chest, with its mobs.
function nearSpawner (bot, position) {
  const spawner = bot.registry.blocksByName.spawner?.id
  return spawner !== undefined && Boolean(bot.findBlock({ point: position, matching: spawner, maxDistance: SPAWNER_RADIUS }))
}

// The other half of a double chest, or null for a single one.
function otherHalf (bot, block) {
  const { type, facing } = block.getProperties?.() ?? {}
  if (type !== 'left' && type !== 'right') return null
  for (const [dx, dz] of SIDES) {
    const other = bot.blockAt(block.position.offset(dx, 0, dz))
    const props = other?.getProperties?.() ?? {}
    if (other?.name === block.name && props.facing === facing && props.type !== type && props.type !== 'single') return other
  }
  return null
}

// A chest won't open under a solid block: buried treasure lies under sand. Terrain on top is dug
// away, again while sand or gravel falls back onto it. stopped(): give up between digs.
async function clearLid (bot, block, { stopped = () => false } = {}) {
  if (!LIDDED.includes(block.name)) return
  for (let i = 0; i < LID_TRIES && !stopped(); i++) {
    const above = bot.blockAt(block.position.offset(0, 1, 0))
    if (!above || above.boundingBox !== 'block' || !isNaturalTerrain(above.name)) return
    try {
      await bot.tool?.equipForBlock(above, {})
      await bot.dig(above)
    } catch (err) {
      return console.log(`Loot: couldn't dig the ${above.name} off the chest: ${err.message}`)
    }
    await sleep(LID_SETTLE_MS)
  }
}

module.exports = { chestBlocks, chestCarts, isThere, nearSpawner, otherHalf, clearLid }
