const { goals } = require('mineflayer-pathfinder')
const { Job, WALK_ATTEMPTS } = require('./job')
const { reachableHome } = require('./goHome')
const { findHoles, worldReader, isHollow, EMPTY, FILL_RADIUS } = require('../holes')
const { placeAgainst } = require('../water')

const NEAR_HOME = FILL_RADIUS + 8 // further from home than this, it walks there first
const PLACE_REACH = 4 // from its eyes to the middle of the cell: the server allows a little more
const EYES = 1.62
// What it fills with: the rock it digs anyway, most of it first.
const FILLERS = ['cobblestone', 'cobbled_deepslate', 'dirt', 'coarse_dirt', 'andesite', 'diorite', 'granite',
  'tuff', 'calcite', 'netherrack']
const RESERVE = 4 // left for pillaring out of a pit (src/movements.js scaffolding)

// "Zasyp dziury pod domem": fills the holes under and round a home with cobblestone, dirt and the
// like — staircases it dug to ore, shafts, small caves open to them — so mobs don't spawn under the
// house (Nov 22, at the maintainer's request; src/holes.js says what counts as a hole). Lowest cell
// first, standing no lower than the cell, so it fills a staircase on its way up and never walls
// itself in below. Stopped, it looks again when it starts over: what it filled is filled.
// params.home: which home (none: home 1).
class FillHoles extends Job {
  async run () {
    const { bot, say } = this.ctx
    const number = this.params.home ?? 1
    const home = reachableHome(this.ctx, number)
    if (!home) return
    if (bot.entity.position.distanceTo(home.position) > NEAR_HOME &&
        !await this.walkTo(home.position, 3, { attempts: WALK_ATTEMPTS })) {
      if (!this.stopped) say('cantReachHome', number)
      return
    }
    const found = findHoles(worldReader(bot), home.position, { bottom: bot.game?.minY ?? -64 })
    console.log(`FillHoles: ${found.cells.length} cells to fill; left: ${found.caves} caves, ${found.cellars} cellars, ${found.sealed} sealed`)
    if (found.cells.length === 0) return say('noHoles', found.caves > 0)
    const have = fillerCount(bot)
    if (have === 0) return say('noFillBlocks', found.cells.length)
    say('fillingHoles', found.cells.length, have, { caves: found.caves > 0, cellars: found.cellars > 0 })

    let filled = 0
    let pending = found.cells.slice()
    for (let pass = 0; pass < 2 && pending.length > 0; pass++) {
      const missed = [] // couldn't get to it, or nothing to put it against yet: once more at the end
      while (pending.length > 0 && !this.stopped) {
        const cell = takeNext(pending, bot.entity.position)
        if (!isHollow(bot.blockAt(cell))) continue // filled meanwhile, or water ran in
        if (fillerCount(bot) === 0) return say('fillBlocksOut', filled, pending.length + missed.length + 1)
        if (await this.fill(cell)) filled++
        else missed.push(cell)
      }
      pending = missed
    }
    if (this.stopped) return
    console.log(`FillHoles: filled ${filled}, ${pending.length} left`)
    say('holesFilled', filled, pending.length)
  }

  // → true once a block is in the cell.
  async fill (cell) {
    const { bot } = this.ctx
    try {
      if (!canPlaceFrom(bot.entity.position.floored(), cell)) await bot.pathfinder.goto(new PlaceGoal(cell))
      if (this.stopped) return false
      const block = bot.blockAt(cell)
      if (!isHollow(block)) return false
      if (!EMPTY.has(block.name)) await bot.dig(block) // its own torch, a mushroom: a block can't go in with it
      const against = placeAgainst(bot, cell)
      if (!against || this.stopped) return false
      await bot.equip(filler(bot), 'hand')
      await bot.placeBlock(against.block, against.face)
      return true
    } catch (err) {
      if (!this.stopped) console.log(`FillHoles: ${cell}: ${err.message}`)
      return false
    }
  }
}

// Where the bot can put a block into `cell` from: within reach, not in the cell itself, and not
// below it — standing above, the hole it fills is behind and under it.
class PlaceGoal extends goals.Goal {
  constructor (cell) {
    super()
    this.cell = cell
  }

  heuristic (node) {
    return Math.hypot(node.x - this.cell.x, node.z - this.cell.z) + Math.abs(node.y - this.cell.y)
  }

  isEnd (node) {
    return canPlaceFrom(node, this.cell)
  }
}

function canPlaceFrom (feet, cell) {
  if (feet.y < cell.y) return false
  if (feet.x === cell.x && feet.z === cell.z && feet.y <= cell.y + 1) return false // in it, or its head is
  const dx = cell.x - feet.x
  const dz = cell.z - feet.z
  const dy = cell.y + 0.5 - (feet.y + EYES)
  return Math.hypot(dx, dy, dz) <= PLACE_REACH
}

// The lowest cell left, the nearest of those: taken out of `cells`.
function takeNext (cells, from) {
  let best = 0
  for (let i = 1; i < cells.length; i++) {
    const a = cells[i]
    const b = cells[best]
    if (a.y < b.y || (a.y === b.y && a.distanceTo(from) < b.distanceTo(from))) best = i
  }
  return cells.splice(best, 1)[0]
}

function fillerCount (bot) {
  const count = bot.inventory.items().filter(item => FILLERS.includes(item.name)).reduce((sum, item) => sum + item.count, 0)
  return Math.max(0, count - RESERVE)
}

// The filler it has most of.
function filler (bot) {
  const totals = new Map()
  for (const item of bot.inventory.items()) {
    if (FILLERS.includes(item.name)) totals.set(item.name, (totals.get(item.name) ?? 0) + item.count)
  }
  const [name] = [...totals].sort((a, b) => b[1] - a[1])[0]
  return bot.inventory.items().find(item => item.name === name)
}

module.exports = { FillHoles, PlaceGoal, canPlaceFrom, takeNext, fillerCount, FILLERS }
