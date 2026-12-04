const { Vec3 } = require('vec3')
const { HOT_FLOORS } = require('./movements')

const FEET_DEPTH = 0.2 // the game takes the block this far under the feet as the one stood on
const HALF_WIDTH = 0.3 // half the bot's width: standing on the edge of a block counts too
const LOG_EVERY_MS = 10000

// Magma burns whatever stands on it, unless it sneaks ("steps carefully" in the game's code). On
// Nov 20 the bot mined down onto magma in the Nether, stopped there to eat because it was hurt — the
// magma kept it hurt — and burned from 20 health to 0 in 34 s. So whenever it stands still on a hot
// floor it sneaks, and stops sneaking once it moves on or steps off. Walking is left to pathfinder,
// which keeps off hot floors where it can (src/movement/movements.js); only a sneak this handler started
// is ever released, so a behavior that sneaks itself keeps its sneak.
function attachHotFloor (bot) {
  const hotFloors = new Set(HOT_FLOORS)
  let sneaking = false
  let lastLog = -Infinity

  bot.on('physicsTick', () => {
    const want = shouldSneak(bot, hotFloors)
    if (want && !bot.getControlState('sneak')) {
      bot.setControlState('sneak', true)
      sneaking = true
      const now = Date.now()
      if (now - lastLog >= LOG_EVERY_MS) {
        lastLog = now
        console.log(`Standing on a hot floor at ${bot.entity.position.floored()}: sneaking`)
      }
    } else if (!want && sneaking) {
      bot.setControlState('sneak', false)
      sneaking = false
    }
  })
}

function shouldSneak (bot, hotFloors) {
  if (!bot.entity?.onGround) return false
  if (bot.pathfinder?.isMoving()) return false // on its way somewhere: sneaking would only slow it down
  return onHotFloor(bot, hotFloors)
}

// Any corner of the bot over a hot floor: the game picks one block under an entity on an edge.
function onHotFloor (bot, hotFloors) {
  const { x, y, z } = bot.entity.position
  for (const dx of [-HALF_WIDTH, HALF_WIDTH]) {
    for (const dz of [-HALF_WIDTH, HALF_WIDTH]) {
      const block = bot.blockAt(new Vec3(Math.floor(x + dx), Math.floor(y - FEET_DEPTH), Math.floor(z + dz)))
      if (block && hotFloors.has(block.name)) return true
    }
  }
  return false
}

module.exports = { attachHotFloor }
