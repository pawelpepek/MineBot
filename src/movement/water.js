const path = require('path')

const { Vec3 } = require('vec3')
const { isNaturalTerrain } = require('../world/resources')
const { appendJson } = require('../logging/jsonLog')

const STUCK_MS = 2000 // in water this long without getting anywhere → swim to the shore ourselves
const ESCAPE_MS = 5000
const STEP_MS = 5000
const SHORE_RADIUS = 6
const PROGRESS_BLOCKS = 1
const LOW_AIR = 8 // of 20 (airLevel): from here on, surfacing beats whatever pathfinder wants
const AIR_OK = 18
const SURFACE_SEARCH = 16
const LOG_PATH = path.join(__dirname, '..', '..', 'logs', 'stuck.log')
const LOG_EVERY_MS = 4000
const SNAPSHOT_RADIUS = 3
const EYE_HEIGHT = 1.62
const AIR_SUPPLY_KEY = 1 // entity metadata index of air_supply (minecraft-data 1.21.11, every living entity)
const ROUTE_RADIUS = 16
const ROUTE_MAX_CELLS = 4000
const REPLAN_MS = 500
const SWIM_MS_PER_BLOCK = 600 // 2 blocks/s flat out; a route has corners
const NO_PROGRESS_MS = 2500
const REACHED = 0.5
const HORIZONTAL_REACHED = 0.25 // over the cell: only up or down from here
const LEVEL_SLACK = 0.1 // feet this far over the cell's floor count as at its level: sink, don't rise
const DIG_UP_MAX = 3
const MS_PER_AIR = 750 // air_supply / 15: a point lasts 15 ticks
const MS_PER_HEALTH = 500 // drowning takes 2 health a second

// Keeps the bot from drowning, burning or getting stuck in water. Pathfinder swims while it follows
// a path, but often can't plan a way out of water onto a bank one block higher; then the bot just sinks.
//  - in lava, or in water with the head under and running out of air: take over at once — straight
//    up when there is open air above; under a ceiling along a way through the water to where its head
//    is in the air, or, with none it can make in time, digging up through natural rock — until it is
//    out (or has its breath back). Nearest bank only as the last resort: on Nov 9 it pushed against a
//    wall for 18 s towards a ledge it couldn't reach, one block of stone below air, and drowned.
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
  let rescue = null // { cells, planned, spot, since, blocked }: the way out of the water under a ceiling
  let digging = false

  bot.on('physicsTick', () => {
    if (!bot.entity) return
    const position = bot.entity.position

    const inLava = Boolean(bot.entity.isInLava)
    if (inLava || (bot.entity.isInWater && headInWater(bot) && isOutOfAir(bot, emergency))) {
      // behaviors give up what took the bot there (Collect's block, RecoverItems' item), or it goes back
      if (!emergency) bot.emit('waterEmergency', inLava ? 'lava' : 'air')
      emergency = true
      logStuck(inLava ? 'in lava' : 'out of air')
      if (inLava) steer(nearestBank(bot))
      else if (openAbove(bot)) steer(null)
      else rescueFromUnderCeiling()
      return
    }
    if (emergency) {
      emergency = false
      rescue = null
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

  // Swims the way out while the air (and then its health) lasts; when there is none, or the bot
  // doesn't get anywhere along it, it digs up.
  function rescueFromUnderCeiling () {
    if (digging) return steer(null) // bobbing against the rock it is breaking
    const now = Date.now()
    const position = bot.entity.position
    if (!rescue || now - rescue.planned > REPLAN_MS) {
      rescue = { spot: position.clone(), since: now, blocked: false, ...rescue, cells: routeToAir(bot), planned: now }
    }
    if (position.distanceTo(rescue.spot) > REACHED) {
      rescue.spot = position.clone()
      rescue.since = now
      rescue.blocked = false
    } else if (now - rescue.since > NO_PROGRESS_MS) rescue.blocked = true

    const { cells } = rescue
    if (cells && !rescue.blocked && cells.length * SWIM_MS_PER_BLOCK <= breathLeftMs(bot)) {
      const next = cells.find(cell => cell.offset(0.5, 0, 0.5).distanceTo(position) > REACHED) ?? cells[cells.length - 1]
      return swimTo(next)
    }
    const block = rockAbove(bot)
    if (!block) return steer(nearestBank(bot))
    digUp(block)
    steer(null)
  }

  function digUp (block) {
    digging = true
    console.log(`Water: digging up through ${block.name} at ${block.position}`)
    const tool = bot.pathfinder?.bestHarvestTool?.(block)
    Promise.resolve(tool ? bot.equip(tool, 'hand') : undefined)
      .then(() => bot.dig(block, true))
      .catch(err => console.log(`Water: digging up failed: ${err.message}`))
      .finally(() => {
        digging = false
        rescue = null // there may be a way now
      })
  }

  function steer (target) {
    if (target) bot.lookAt(target, true)
    bot.setControlState('forward', Boolean(target))
    bot.setControlState('jump', true)
    bot.setControlState('sprint', false)
  }

  // Along a way through the water, which may first go down under a wall: rises only while below the
  // cell's level and lets itself sink above it. Holding jump all the way (steer) kept the bot pressed
  // against the ceiling over the first, lower cell; on Nov 20 it drowned there two blocks from air.
  function swimTo (cell) {
    const position = bot.entity.position
    const centre = cell.offset(0.5, 0, 0.5)
    bot.lookAt(centre.offset(0, 0.5, 0), true)
    bot.setControlState('forward', Math.hypot(centre.x - position.x, centre.z - position.z) > HORIZONTAL_REACHED)
    bot.setControlState('jump', position.y < cell.y + LEVEL_SLACK)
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
    controls: Object.fromEntries(heldControls(bot).map(name => [name, true])),
    pathing: Boolean(bot.pathfinder?.isMoving()),
    goal: bot.pathfinder?.goal?.constructor?.name ?? null,
    bank: target ? [target.x, target.y, target.z] : null,
    openAbove: openAbove(bot),
    blocks,
    layers
  }
  console.log(`Water: ${reason} at ${entry.bot}`)
  appendJson(logPath, entry)
}

const CONTROLS = ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak']

// The names of the controls held. Spreading bot.controlState gave {} every time: mineflayer defines
// its keys as non-enumerable getters, so stuck.log said the drowning bot pressed nothing when it did.
function heldControls (bot) {
  return CONTROLS.filter(name => bot.getControlState?.(name))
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

module.exports = { attachWaterHandler, nearestBank, airLevel, heldControls, isDeepWaterAt, isSubmerged, surroundings, routeToAir, airDistance, rockAbove, breathLeftMs, placeAgainst }
