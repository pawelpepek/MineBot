const STUCK_MS = 2000 // in water this long without getting anywhere → swim to the shore ourselves
const ESCAPE_MS = 5000
const SHORE_RADIUS = 6
const PROGRESS_BLOCKS = 1
const LOW_AIR = 8 // of 20 (airLevel): from here on, surfacing beats whatever pathfinder wants
const AIR_OK = 18
const SURFACE_SEARCH = 16
const AIR_SUPPLY_KEY = 1 // entity metadata index of air_supply (minecraft-data 1.21.11, every living entity)

// Keeps the bot from drowning, burning or getting stuck in water. Pathfinder swims while it follows
// a path, but often can't plan a way out of water onto a bank one block higher; then the bot just sinks.
//  - in lava, or in water and running out of air: take over at once — straight up when there is
//    open air above, else to the nearest bank — until it is out (or has its breath back)
//  - in water and not pathing: hold jump to stay at the surface
//  - in water for STUCK_MS without moving a block: steer to the nearest bank and jump out
// Runs after pathfinder's physicsTick handler, so its controls win while escaping.
function attachWaterHandler (bot) {
  let wetSince = null
  let wetFrom = null
  let escape = null // { target, until }
  let holdingJump = false
  let emergency = false

  bot.on('physicsTick', () => {
    if (!bot.entity) return
    const position = bot.entity.position

    const inLava = Boolean(bot.entity.isInLava)
    if (inLava || (bot.entity.isInWater && isOutOfAir(bot, emergency))) {
      emergency = true
      steer(inLava || !openAbove(bot) ? nearestBank(bot) : null)
      return
    }
    if (emergency) {
      emergency = false
      stopEscape()
    }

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

  function steer (target) {
    if (target) bot.lookAt(target, true)
    bot.setControlState('forward', Boolean(target))
    bot.setControlState('jump', true)
    bot.setControlState('sprint', false)
  }

  function stopEscape () {
    escape = null
    wetSince = null
    bot.setControlState('forward', false)
    bot.setControlState('jump', false)
  }
}

// Hysteresis: once surfacing, it keeps at it until the air is nearly full again.
function isOutOfAir (bot, surfacing) {
  return airLevel(bot) < (surfacing ? AIR_OK : LOW_AIR)
}

// The bot's air, 0–20, like bot.oxygenLevel — which can't be trusted: mineflayer 4.39 sets it from
// any entity's air supply, and logs showed 400 (an axolotl's 6000 / 15). Read from its own metadata.
function airLevel (bot) {
  const air = bot.entity?.metadata?.[AIR_SUPPLY_KEY]
  return typeof air === 'number' ? Math.round(air / 15) : 20
}

// Only water between the bot's head and open air: swimming straight up is the quickest way out.
// Under ice or a cave ceiling it isn't.
function openAbove (bot) {
  const head = bot.entity.position.floored().offset(0, 1, 0)
  for (let dy = 0; dy < SURFACE_SEARCH; dy++) {
    const block = bot.blockAt(head.offset(0, dy, 0))
    if (!block) return false
    if (WET.has(block.name) && block.name !== 'lava') continue
    return block.boundingBox === 'empty'
  }
  return false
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

module.exports = { attachWaterHandler, nearestBank, airLevel }
