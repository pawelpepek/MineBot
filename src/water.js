const STUCK_MS = 2000 // in water this long without getting anywhere → swim to the shore ourselves
const ESCAPE_MS = 5000
const SHORE_RADIUS = 6
const PROGRESS_BLOCKS = 1

// Keeps the bot from drowning or getting stuck in water. Pathfinder swims while it follows a path,
// but often can't plan a way out of water onto a bank one block higher; then the bot just sinks.
//  - in water and not pathing: hold jump to stay at the surface
//  - in water for STUCK_MS without moving a block: steer to the nearest bank and jump out
// Runs after pathfinder's physicsTick handler, so its controls win while escaping.
function attachWaterHandler (bot) {
  let wetSince = null
  let wetFrom = null
  let escape = null // { target, until }
  let holdingJump = false

  bot.on('physicsTick', () => {
    if (!bot.entity) return
    const position = bot.entity.position

    if (!bot.entity.isInWater) {
      if (escape) stopEscape()
      if (holdingJump) {
        bot.setControlState('jump', false)
        holdingJump = false
      }
      wetSince = null
      return
    }

    const now = Date.now()
    if (wetSince === null || position.distanceTo(wetFrom) > PROGRESS_BLOCKS) {
      wetSince = now
      wetFrom = position.clone()
    }

    if (escape) {
      if (now > escape.until) return stopEscape()
      bot.lookAt(escape.target, true)
      bot.setControlState('forward', true)
      bot.setControlState('jump', true)
      bot.setControlState('sprint', false)
      return
    }

    if (now - wetSince > STUCK_MS) {
      const target = nearestBank(bot)
      if (target) {
        escape = { target, until: now + ESCAPE_MS }
        return
      }
    }

    if (!bot.pathfinder.isMoving()) {
      bot.setControlState('jump', true) // stay afloat
      holdingJump = true
    }
  })

  function stopEscape () {
    escape = null
    wetSince = null
    bot.setControlState('forward', false)
    bot.setControlState('jump', false)
  }
}

// The closest spot next to the water where the bot can stand: solid block, two free blocks above.
function nearestBank (bot) {
  const origin = bot.entity.position.floored()
  let best = null
  let bestDistance = Infinity
  for (let dx = -SHORE_RADIUS; dx <= SHORE_RADIUS; dx++) {
    for (let dz = -SHORE_RADIUS; dz <= SHORE_RADIUS; dz++) {
      for (let dy = -1; dy <= 1; dy++) {
        const ground = origin.offset(dx, dy, dz)
        if (!isStandable(bot, ground)) continue
        const distance = Math.hypot(dx, dz)
        if (distance < bestDistance) {
          best = ground.offset(0.5, 1, 0.5)
          bestDistance = distance
        }
      }
    }
  }
  return best
}

function isStandable (bot, ground) {
  const block = bot.blockAt(ground)
  const feet = bot.blockAt(ground.offset(0, 1, 0))
  const head = bot.blockAt(ground.offset(0, 2, 0))
  return block !== null && feet !== null && head !== null &&
    block.boundingBox === 'block' && isFree(feet) && isFree(head)
}

// Water plants have no collision box but stand in water, so they don't make a spot dry.
const WET = new Set(['water', 'lava', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant', 'bubble_column'])

function isFree (block) {
  return block.boundingBox === 'empty' && !WET.has(block.name)
}

module.exports = { attachWaterHandler, nearestBank }
