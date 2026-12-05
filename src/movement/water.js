const { appendJson } = require('../logging/jsonLog')
const { surroundings, heldControls } = require('../logging/surroundings')
const { headInWater, openAbove, nearestBank, wallStep } = require('../world/waterBlocks')
const { airLevel, breathLeftMs, routeToAir, rockAbove } = require('./airRoute')
const { logPath } = require('../paths')

const STUCK_MS = 2000 // in water this long without getting anywhere → swim to the shore ourselves
const ESCAPE_MS = 5000
const PROGRESS_BLOCKS = 1
const LOW_AIR = 8 // of 20 (airLevel): from here on, surfacing beats whatever pathfinder wants
const AIR_OK = 18
const LOG_PATH = logPath('stuck.log')
const LOG_EVERY_MS = 4000
const REPLAN_MS = 500
const SWIM_MS_PER_BLOCK = 600 // 2 blocks/s flat out; a route has corners
const NO_PROGRESS_MS = 2500
const REACHED = 0.5
const HORIZONTAL_REACHED = 0.25 // over the cell: only up or down from here
const LEVEL_SLACK = 0.1 // feet this far over the cell's floor count as at its level: sink, don't rise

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
//    failed: dig a step into a natural wall at the surface (wallStep), and swim into it, as above.
//    Pathfinder can't do it: it never pillars from water and has no move for swimming up
// Out of the water means standing on dry ground: bobbing at the surface lifts the bot out of the water
// for a moment every jump, and once restarted the stuck clock that often, so it never ran out — in
// game the bot bobbed in a shaft for minutes without a single takeover.
// Each takeover is written to logs/stuck.log (blocks around the bot, controls, air) to see what traps it.
// Runs after pathfinder's physicsTick handler, so its controls win while escaping.
function attachWaterHandler (bot, { logPath = LOG_PATH } = {}) {
  let wetSince = null
  let wetFrom = null
  let escape = null // { target, until }
  let escapeFailed = false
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
      if (!bot.entity.onGround) return // in the air above the surface, mid-bob: still in the water
      escapeFailed = false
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

    if (now - wetSince > STUCK_MS && !digging) {
      const target = escapeFailed ? null : nearestBank(bot)
      const step = target ? null : wallStep(bot)
      logStuck(target ? 'stuck in water' : step?.length ? 'stuck in water, digging a step' : 'stuck in water, no bank')
      if (target) {
        escape = { target, until: now + ESCAPE_MS }
        return
      }
      if (step?.length) digStep(step)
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
    dig(block)
      .catch(err => console.log(`Water: digging up failed: ${err.message}`))
      .finally(() => {
        digging = false
        rescue = null // there may be a way now
      })
  }

  // The hole of a step out of a shaft (wallStep), one block after the other; meanwhile it floats.
  // Then the bank is there to swim to.
  function digStep (blocks) {
    digging = true
    console.log(`Water: digging a step out of the water at ${blocks[0].position}`)
    blocks.reduce((before, block) => before.then(() => dig(block)), Promise.resolve())
      .catch(err => console.log(`Water: digging a step failed: ${err.message}`))
      .finally(() => {
        digging = false
        escapeFailed = false
        wetSince = null
      })
  }

  async function dig (block) {
    const now = bot.blockAt(block.position)
    if (!now || now.boundingBox === 'empty') return
    const tool = bot.pathfinder?.bestHarvestTool?.(now)
    if (tool) await bot.equip(tool, 'hand')
    await bot.dig(now, true)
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

  function stopEscape () {
    escape = null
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

// Hysteresis: once surfacing, it keeps at it until the air is nearly full again.
function isOutOfAir (bot, surfacing) {
  return airLevel(bot) < (surfacing ? AIR_OK : LOW_AIR)
}

module.exports = { attachWaterHandler }
