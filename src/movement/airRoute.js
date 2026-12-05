const { Vec3 } = require('vec3')
const { isNaturalTerrain } = require('../world/resources')
const { isFree } = require('../world/waterBlocks')

const AIR_SUPPLY_KEY = 1 // entity metadata index of air_supply (minecraft-data 1.21.11, every living entity)
const ROUTE_RADIUS = 16
const ROUTE_MAX_CELLS = 4000
const DIG_UP_MAX = 3
const MS_PER_AIR = 750 // air_supply / 15: a point lasts 15 ticks
const MS_PER_HEALTH = 500 // drowning takes 2 health a second

// Breath under water: how much air the bot has and how long it lasts, the way through the water to
// where its head is in the air, and the rock to dig through when there is none. The water handler
// (src/movement/water.js) rescues the bot with it; pathfinder's paths keep within reach of air
// (src/movement/movements.js, airDistance).

// The bot's air, 0–20, like bot.oxygenLevel — which can't be trusted: mineflayer 4.39 sets it from
// any entity's air supply, and logs showed 400 (an axolotl's 6000 / 15). Read from its own metadata.
function airLevel (bot) {
  const air = bot.entity?.metadata?.[AIR_SUPPLY_KEY]
  return typeof air === 'number' ? Math.round(air / 15) : 20
}

// How long it can go on before it drowns, one health left for the last moment.
function breathLeftMs (bot) {
  return Math.max(0, airLevel(bot)) * MS_PER_AIR + Math.max(0, (bot.health ?? 20) - 1) * MS_PER_HEALTH
}

// Nothing in the way of the bot's body, two blocks high (it doesn't crawl); not through lava.
function bodyFits (bot, feet) {
  return [0, 1].every(dy => {
    const block = bot.blockAt(feet.offset(0, dy, 0))
    return block !== null && block.boundingBox === 'empty' && block.name !== 'lava'
  })
}

const AIR_ROUTE_STEPS = [new Vec3(0, 1, 0), new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1), new Vec3(0, -1, 0)]

// Breadth first through what the bot fits through, to the nearest place with its head in the air.
// → the feet positions to go through, or null.
function routeToAir (bot) {
  return searchAir(bot, bot.entity.position.floored(), { radius: ROUTE_RADIUS })
}

// How many blocks the bot would swim from feet at `start` to get its head into the air, counting
// only up to `max` (→ Infinity beyond it). 0 with the head out of the water already.
function airDistance (bot, start, max) {
  const head = bot.blockAt(start.offset(0, 1, 0))
  if (!head || isFree(head)) return 0
  return searchAir(bot, start, { steps: max })?.length ?? Infinity
}

// The breadth-first search of routeToAir and airDistance, within `radius` blocks of start as the
// crow flies or `steps` moves of it.
function searchAir (bot, start, { radius = Infinity, steps = Infinity }) {
  const cameFrom = new Map([[start.toString(), null]])
  const depth = new Map([[start.toString(), 0]])
  const queue = [start]
  for (let i = 0; i < queue.length && queue.length < ROUTE_MAX_CELLS; i++) {
    const cell = queue[i]
    const head = bot.blockAt(cell.offset(0, 1, 0))
    if (cell !== start && head && isFree(head)) {
      const cells = []
      for (let at = cell; at !== start; at = cameFrom.get(at.toString())) cells.unshift(at)
      return cells
    }
    const d = depth.get(cell.toString()) + 1
    if (d > steps) continue
    for (const step of AIR_ROUTE_STEPS) {
      const next = cell.plus(step)
      if (cameFrom.has(next.toString()) || next.distanceTo(start) > radius || !bodyFits(bot, next)) continue
      cameFrom.set(next.toString(), cell)
      depth.set(next.toString(), d)
      queue.push(next)
    }
  }
  return null
}

// The block to break to get its head into the air straight above: natural rock only, as with any
// digging, and only when air is a few blocks up. → a block, or null.
function rockAbove (bot) {
  const feet = bot.entity.position.floored()
  let lowest = null
  for (let dy = 2; dy < 2 + DIG_UP_MAX + 1; dy++) {
    const block = bot.blockAt(feet.offset(0, dy, 0))
    if (!block) return null
    if (block.boundingBox === 'empty') return lowest && isFree(block) ? lowest : null
    if (!isNaturalTerrain(block.name)) return null
    lowest = lowest ?? block
  }
  return null
}

module.exports = { airLevel, breathLeftMs, routeToAir, airDistance, rockAbove }
