const { goals } = require('mineflayer-pathfinder')
const { botDimension } = require('../ownerLocator')
const { describeContents } = require('../homeContents')

const HOME_RADIUS = 20
const SURVEY_FROM = 48 // told "tu jest dom" from further off, it looks when it first comes home
const MAX_CONTAINERS = 16
const MAX_BLOCKS = 64
const REACH = 3
const FURNACES = ['furnace', 'lit_furnace']
const CHESTS = ['chest', 'trapped_chest', 'barrel']

// Looks through a home ("tu jest dom", and every time it comes back): the furnaces and what burns in
// them, crafting tables, what lies in the chests. Plans made near the home count on it instead of
// building a second furnace or digging coal that is already there (src/plans/planner.js).
// params: key (of the home in places), quiet (coming home: no report). Interrupted, the last
// look stands: half a home would read as things having gone missing.
class SurveyHome {
  constructor (ctx, { key, quiet = false }) {
    this.ctx = ctx
    this.key = key
    this.quiet = quiet
    this.done = false
    this.stopped = false
    this.window = null
  }

  start () {
    this.run()
      .catch(err => console.log(`Looking through the home failed: ${err.message}`))
      .finally(() => {
        this.close()
        this.done = true
      })
  }

  async run () {
    const { bot, places, homes, say } = this.ctx
    const home = places.get(this.key)
    if (!homes || !home || home.dimension !== botDimension(bot) || bot.entity.position.distanceTo(home.position) > SURVEY_FROM) return
    const found = this.blocksAround(home.position)
    const tables = found.filter(block => block.name === 'crafting_table').map(block => spot(block))
    const furnaces = []
    const chests = []
    const containers = found.filter(block => block.name !== 'crafting_table').slice(0, MAX_CONTAINERS)
    for (const block of containers) {
      if (FURNACES.includes(block.name)) furnaces.push({ ...spot(block), fuel: await this.fuelIn(block) })
      else chests.push({ ...spot(block), items: await this.itemsIn(block) })
      if (this.stopped) return
    }
    const contents = { furnaces, tables, chests }
    homes.set(this.key, contents)
    const description = describeContents(contents)
    console.log(`Home ${this.key}: ${description || 'nothing'}`)
    if (!this.quiet && description) say('homeSurveyed', description)
  }

  // Nearest the bot first. The right half of a double chest is the same inventory as the left.
  blocksAround (point) {
    const { bot } = this.ctx
    const matching = [...FURNACES, ...CHESTS, 'crafting_table'].map(name => bot.registry.blocksByName[name]?.id).filter(Boolean)
    return bot.findBlocks({ point, matching, maxDistance: HOME_RADIUS, count: MAX_BLOCKS })
      .map(position => bot.blockAt(position))
      .filter(block => block && block.getProperties?.().type !== 'right')
      .sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position))
  }

  async fuelIn (block) {
    const fuel = await this.look(block, () => this.ctx.bot.openFurnace(block), window => window.fuelItem())
    return fuel ? { name: fuel.name, count: fuel.count } : null
  }

  async itemsIn (block) {
    const items = await this.look(block, () => this.ctx.bot.openContainer(block), window => window.containerItems())
    return stacksOf(items ?? [])
  }

  // One that can't be reached or opened (a block on top of a chest) counts as empty.
  async look (block, open, read) {
    const { x, y, z } = block.position
    try {
      await this.ctx.bot.pathfinder.goto(new goals.GoalNear(x, y, z, REACH))
      if (this.stopped) return null
      this.window = await open()
      return read(this.window)
    } catch (err) {
      console.log(`Couldn't look into the ${block.name} at ${block.position}: ${err.message}`)
      return null
    } finally {
      this.close()
    }
  }

  close () {
    this.window?.close()
    this.window = null
  }

  stop () {
    this.stopped = true
    this.close()
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

function spot ({ position: { x, y, z } }) {
  return { x, y, z }
}

// Items of a window as [{ name, count }], the same kind added up.
function stacksOf (items) {
  const totals = new Map()
  for (const { name, count } of items) totals.set(name, (totals.get(name) ?? 0) + count)
  return [...totals].map(([name, count]) => ({ name, count }))
}

module.exports = { SurveyHome, stacksOf, FURNACES, CHESTS }
