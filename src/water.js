const fs = require('fs')
const path = require('path')

const { Vec3 } = require('vec3')

const STUCK_MS = 2000 // in water this long without getting anywhere → swim to the shore ourselves
const ESCAPE_MS = 5000
const STEP_MS = 5000
const SHORE_RADIUS = 6
const PROGRESS_BLOCKS = 1
const LOW_AIR = 8 // of 20 (airLevel): from here on, surfacing beats whatever pathfinder wants
const AIR_OK = 18
const SURFACE_SEARCH = 16
const LOG_PATH = path.join(__dirname, '..', 'logs', 'stuck.log')
const LOG_EVERY_MS = 4000
const SNAPSHOT_RADIUS = 3
const EYE_HEIGHT = 1.62
const AIR_SUPPLY_KEY = 1 // entity metadata index of air_supply (minecraft-data 1.21.11, every living entity)

// Keeps the bot from drowning, burning or getting stuck in water. Pathfinder swims while it follows
// a path, but often can't plan a way out of water onto a bank one block higher; then the bot just sinks.
//  - in lava, or in water with the head under and running out of air: take over at once — straight
//    up when there is open air above, else to the nearest bank — until it is out (or has its breath back)
//  - in water and not pathing: hold jump to stay at the surface
//  - in water for STUCK_MS without moving a block: steer to the nearest bank and jump out
//  - no bank within a jump (a flooded shaft, the ground 2+ blocks above the water) or the swim there
//    failed: put a scaffold block into the water under itself at the top of a bob, and stand on it.
//    Pathfinder can't do it: it never pillars from water and has no move for swimming up
// Out of the water means standing on dry ground: bobbing at the surface lifts the bot out of the water
// for a moment every jump, and once restarted the stuck clock that often, so it never ran out — in
// game the bot bobbed in a shaft for minutes without a single takeover.
// Each takeover is written to logs/stuck.log (blocks around the bot, controls, air) to see what traps it.
// Runs after pathfinder's physicsTick handler, so its controls win while escaping.
function attachWaterHandler (bot, { logPath = LOG_PATH, scaffold = [] } = {}) {
  let wetSince = null
  let wetFrom = null
  let escape = null // { target, until }
  let step = null // { cell, until }: the water block it is filling to stand on
  let escapeFailed = false
  let placing = false
  let holdingJump = false
  let emergency = false
  let lastLog = -Infinity

  bot.on('physicsTick', () => {
    if (!bot.entity) return
    const position = bot.entity.position

    const inLava = Boolean(bot.entity.isInLava)
    if (inLava || (bot.entity.isInWater && headInWater(bot) && isOutOfAir(bot, emergency))) {
      // behaviors give up what took the bot there (Collect's block, RecoverItems' item), or it goes back
      if (!emergency) bot.emit('waterEmergency', inLava ? 'lava' : 'air')
      emergency = true
      logStuck(inLava ? 'in lava' : 'out of air')
      steer(inLava || !openAbove(bot) ? nearestBank(bot) : null)
      return
    }
    if (emergency) {
      emergency = false
      stopEscape()
    }

    if (!bot.entity.isInWater) {
      if (!bot.entity.onGround) { // in the air above the surface, mid-bob: still in the water
        if (step) stepUp()
        return
      }
      escapeFailed = false
      if (escape || step) stopEscape()
      if (holdingJump) {
        bot.setControlState('jump', false)
        holdingJump = false
      }
      wetSince = null
      return
    }

    const now = Date.now()
    if (wetSince === null || position.distanceTo(wetFrom) > PROGRESS_BLOCKS) {
      if (wetSince !== null) escapeFailed = false // somewhere else now: the bank there may be in reach
      wetSince = now
      wetFrom = position.clone()
    }

    if (escape) {
      if (now > escape.until) {
        escapeFailed = true
        return stopEscape()
      }
      bot.lookAt(escape.target, true)
      bot.setControlState('forward', true)
      bot.setControlState('jump', true)
      bot.setControlState('sprint', false)
      return
    }

    if (step) return stepUp()

    if (now - wetSince > STUCK_MS) {
      const target = escapeFailed ? null : nearestBank(bot)
      const cell = target ? null : stepCell(bot)
      const canStep = Boolean(cell && scaffoldItem())
      logStuck(target ? 'stuck in water' : canStep ? 'stuck in water, stepping up' : 'stuck in water, no bank')
      if (target) {
        escape = { target, until: now + ESCAPE_MS }
        return
      }
      if (canStep) {
        step = { cell, until: now + STEP_MS }
        return
      }
    }

    if (!bot.pathfinder.isMoving()) {
      bot.setControlState('jump', true) // stay afloat
      holdingJump = true
    }
  })

  function logStuck (reason) {
    const now = Date.now()
    if (now - lastLog < LOG_EVERY_MS) return
    lastLog = now
    record(logPath, bot, reason)
  }

  function steer (target) {
    if (target) bot.lookAt(target, true)
    bot.setControlState('forward', Boolean(target))
    bot.setControlState('jump', true)
    bot.setControlState('sprint', false)
  }

  function scaffoldItem () {
    return bot.inventory.items().find(item => scaffold.includes(item.type)) ?? null
  }

  // Jumps in place and puts the block down at the top of a bob, when the bot's feet are above the
  // cell: the server refuses a block where the bot is.
  function stepUp () {
    if (Date.now() > step.until) return stopEscape()
    steer(null)
    if (!placing && bot.entity.position.y >= step.cell.y + 1) placeStep()
  }

  function placeStep () {
    const against = placeAgainst(bot, step.cell)
    const item = scaffoldItem()
    if (!against || !item || bot.blockAt(step.cell)?.name !== 'water') return
    placing = true
    bot.equip(item, 'hand')
      .then(() => bot.placeBlock(against.block, against.face))
      .catch(err => console.log(`Water: stepping up failed: ${err.message}`))
      .finally(() => { placing = false })
  }

  function stopEscape () {
    escape = null
    step = null
    wetSince = null
    bot.setControlState('forward', false)
    bot.setControlState('jump', false)
  }
}

// One line of JSON in logs/stuck.log: where the bot is, what it is doing and the blocks around it
// as text, one Y layer at a time from the bot's feet up (. empty, ~ water, L lava, # solid, o other
// shape, @ the bot), so a trap can be read without a screenshot.
function record (logPath, bot, reason) {
  const { blocks, layers } = surroundings(bot)
  const target = nearestBank(bot)
  const { x, y, z } = bot.entity.position
  const entry = {
    ts: new Date().toISOString(),
    kind: 'water',
    reason,
    bot: [x, y, z].map(n => Math.round(n * 100) / 100),
    inWater: Boolean(bot.entity.isInWater),
    air: airLevel(bot),
    controls: { ...bot.controlState },
    pathing: Boolean(bot.pathfinder?.isMoving()),
    goal: bot.pathfinder?.goal?.constructor?.name ?? null,
    bank: target ? [target.x, target.y, target.z] : null,
    openAbove: openAbove(bot),
    blocks,
    layers
  }
  console.log(`Water: ${reason} at ${entry.bot}`)
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true })
    fs.appendFileSync(logPath, JSON.stringify(entry) + '\n')
  } catch {}
}

// The blocks around the bot for a stuck.log entry: the names seen, and the layers as text.
function surroundings (bot) {
  const feet = bot.entity.position.floored()
  const names = new Set()
  const layers = []
  for (let dy = -1; dy <= 3; dy++) {
    const rows = []
    for (let dz = -SNAPSHOT_RADIUS; dz <= SNAPSHOT_RADIUS; dz++) {
      let row = ''
      for (let dx = -SNAPSHOT_RADIUS; dx <= SNAPSHOT_RADIUS; dx++) {
        const block = bot.blockAt(feet.offset(dx, dy, dz))
        if (block && block.name !== 'air') names.add(block.name)
        row += dx === 0 && dz === 0 && (dy === 0 || dy === 1) ? '@' : symbol(block)
      }
      rows.push(row)
    }
    layers.push({ dy, rows })
  }
  return { blocks: [...names], layers }
}

function symbol (block) {
  if (!block) return '?'
  if (block.name === 'lava') return 'L'
  if (WET.has(block.name)) return '~'
  if (block.boundingBox === 'empty') return '.'
  return block.boundingBox === 'block' ? '#' : 'o'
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

// Air only runs out while the head is under. With the head out, a low reading is stale (logs showed
// -1 for minutes while the bot floated at the surface of a pit) and taking over — jumping in place,
// never forward — fought pathfinder's way out of the pool the whole time.
function headInWater (bot) {
  const eyes = bot.entity.position.offset(0, EYE_HEIGHT, 0).floored()
  const block = bot.blockAt(eyes)
  return block !== null && WET.has(block.name)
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

// Water two blocks deep over the block itself or one beside it: to mine it, the bot would stand
// with its head under water. In game it drowned three times in a flooded corridor going for ore.
function isDeepWaterAt (bot, position) {
  const water = (dx, dy, dz) => bot.blockAt(position.offset(dx, dy, dz))?.name === 'water'
  return [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => water(dx, 1, dz) && water(dx, 2, dz))
}

// An item under water with no air above it (in a flooded cave): to fetch it the bot would dive and
// not come up. In open water items float to the surface, where it can reach them.
function isSubmerged (bot, position) {
  const at = position.floored()
  if (!WET.has(bot.blockAt(at)?.name)) return false
  for (let dy = 1; dy < SURFACE_SEARCH; dy++) {
    const block = bot.blockAt(at.offset(0, dy, 0))
    if (!block) return true
    if (WET.has(block.name)) continue
    return block.boundingBox !== 'empty'
  }
  return true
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

// The surface water block the bot floats in (or just above, mid-bob), if a block put there would be a
// step out: open air above it and something solid beside or below it to place the block against.
function stepCell (bot) {
  let cell = bot.entity.position.floored()
  if (bot.blockAt(cell)?.name !== 'water') cell = cell.offset(0, -1, 0)
  if (bot.blockAt(cell)?.name !== 'water') return null
  const room = [1, 2].map(dy => bot.blockAt(cell.offset(0, dy, 0)))
  if (!room.every(block => block && isFree(block))) return null
  return placeAgainst(bot, cell) ? cell : null
}

const SIDES = [new Vec3(0, -1, 0), new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)]

// A full block next to cell and the face of it that looks at cell (placeBlock's arguments).
function placeAgainst (bot, cell) {
  for (const side of SIDES) {
    const block = bot.blockAt(cell.plus(side))
    if (block && block.boundingBox === 'block') return { block, face: new Vec3(0, 0, 0).minus(side) } // not scaled(-1): no -0
  }
  return null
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

module.exports = { attachWaterHandler, nearestBank, airLevel, isDeepWaterAt, isSubmerged, surroundings }
