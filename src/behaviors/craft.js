const { goals } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')
const { chooseCraft, mostCraftable, inventoryCounts } = require('../recipes')
const { polishName } = require('../itemNames')
const { nearestHome } = require('../homeContents')

const TABLE_SEARCH = 32
const REACH = 2
const BATCH = 8 // crafts in one go at the table: see craftStep
// Around the bot, nearest first: where a crafting table may go.
const TABLE_SPOTS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1], [2, 0], [-2, 0], [0, 2], [0, -2]]

// "Zrób pochodnie", "zrób kilof": crafts the item and everything on the way (src/recipes.js —
// logs → planks → sticks → pickaxe) from what the bot carries. What it lacks it names instead of
// starting. Recipes bigger than 2×2 need a crafting table: the nearest within 32 blocks, the one in
// the home it is near, or one it makes and puts down next to itself (and leaves there, as a player would).
// Interrupted (a fight), the task restarts later and plans again from the inventory then.
class Craft {
  constructor (ctx, params = {}) {
    this.ctx = ctx
    this.params = params
    this.done = false
    this.stopped = false
  }

  start () {
    this.run()
      .catch(err => {
        const made = this.madeSoFar()
        console.log(`Craft failed: ${err.message} (made ${made}; carrying ${JSON.stringify([...inventoryCounts(this.ctx.bot.inventory.items())])})`)
        if (this.stopped) return
        if (made > 0) this.ctx.say('craftedSome', this.what, made)
        else this.ctx.say('craftFailed')
      })
      .finally(() => { this.done = true })
  }

  async run () {
    const { bot, say } = this.ctx
    const { items, label, all } = this.params
    let { count } = this.params
    if (!items) return say('whatToCraft')

    let table = this.nearestTable()
    const homeTable = table ? null : nearestHome(this.ctx)?.contents.tables[0] ?? null
    // What it already carries of the item asked for doesn't count: "zrób żelazny kilof" with one in
    // the pack said "Gotowe" at once and made nothing, twice, "zrób jeszcze jeden" too (Nov 4).
    const have = inventoryCounts(bot.inventory.items())
    for (const name of items) have.delete(name)
    const options = { tableNearby: Boolean(table || homeTable) }
    if (all) count = mostCraftable(bot.registry, items, have, options) || count
    const choice = chooseCraft(bot.registry, items, count, have, options)
    if (!choice) return say('cantCraft', label)
    const what = this.what = (polishName(choice.name) ?? label).toLowerCase()
    this.product = choice.name
    this.before = inventoryCounts(bot.inventory.items()).get(choice.name) ?? 0
    const { plan } = choice
    if (plan.missing.length > 0) {
      // the task manager turns this into a plan that gets the materials first (needsPlan), with an LLM;
      // not for "ze swojej pszenicy": from what it has, and it has none
      if (!all) this.needsPlan = `zrób ${what}${count ? ` (${count} sztuk)` : ''}; brakuje: ${plan.missing.map(describeMissing).join(', ')}`
      return say('missingForCraft', what, plan.missing.map(describeMissing))
    }

    say('crafting', what)
    for (const step of plan.steps) {
      if (this.stopped) return
      if (step.table) {
        table = table ?? await this.tableAtHome(homeTable) ?? await this.placeTable()
        if (!table) return say('cantPlaceTable')
        await this.walkTo(table)
        if (this.stopped) return
      }
      await this.craftStep(step, step.table ? table : null)
    }
    say('crafted', what)
  }

  // How many of the item came out before it failed.
  madeSoFar () {
    if (!this.product) return 0
    return Math.max(0, (inventoryCounts(this.ctx.bot.inventory.items()).get(this.product) ?? 0) - this.before)
  }

  async craftStep (step, table) {
    await craftStep(this.ctx.bot, step, table)
  }

  nearestTable () {
    const { bot } = this.ctx
    return bot.findBlock({ matching: bot.registry.blocksByName.crafting_table.id, maxDistance: TABLE_SEARCH })
  }

  async tableAtHome (spot) {
    if (!spot) return null
    const { bot } = this.ctx
    await bot.pathfinder.goto(new goals.GoalNear(spot.x, spot.y, spot.z, REACH))
    const block = bot.blockAt(new Vec3(spot.x, spot.y, spot.z))
    return block?.name === 'crafting_table' ? block : null
  }

  async placeTable () {
    const { bot } = this.ctx
    const item = bot.inventory.items().find(i => i.name === 'crafting_table')
    const spot = item && tableSpot(bot)
    if (!spot) return null
    await bot.equip(item, 'hand')
    await bot.placeBlock(bot.blockAt(spot.offset(0, -1, 0)), new Vec3(0, 1, 0))
    return bot.blockAt(spot)
  }

  async walkTo (block) {
    const { x, y, z } = block.position
    await this.ctx.bot.pathfinder.goto(new goals.GoalNear(x, y, z, REACH))
  }

  stop () {
    this.stopped = true
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

// One step of a plan (src/recipes.js); table is null for 2×2 recipes. In batches: mineflayer's clicks
// aren't confirmed by the server and it re-reads the window only when a craft ends, so a long run
// works from a guess ("zrób chleby" from 165 wheat: "missing ingredient", Nov 9).
async function craftStep (bot, step, table) {
  const item = bot.registry.itemsByName[step.name]
  for (let left = step.times; left > 0;) {
    const times = Math.min(left, BATCH)
    // mineflayer picks the variant it has the ingredients for, as the plan did
    const [recipe] = bot.recipesFor(item.id, null, times * step.recipe.result.count, table)
    if (!recipe) throw new Error(`no ingredients for ${step.name} at this point`)
    await bot.craft(recipe, times, table)
    left -= times
  }
}

// Free air on solid ground next to the bot, not where someone stands.
function tableSpot (bot) {
  const feet = bot.entity.position.floored()
  const taken = Object.values(bot.entities).filter(e => e.type === 'player').map(e => e.position.floored().toString())
  for (const [dx, dz] of TABLE_SPOTS) {
    for (const dy of [0, -1, 1]) {
      const spot = feet.offset(dx, dy, dz)
      const ground = bot.blockAt(spot.offset(0, -1, 0))
      const air = bot.blockAt(spot)
      if (ground?.boundingBox === 'block' && (air?.name === 'air' || air?.name === 'cave_air') && !taken.includes(spot.toString())) return spot
    }
  }
  return null
}

// "dębowy pień (2)" — but any wood will do, so logs and planks are just "drewno" / "deski".
function describeMissing ({ name, count }) {
  if (name.endsWith('_log')) return `drewno (${count})`
  if (name.endsWith('_planks')) return `deski (${count})`
  return `${(polishName(name) ?? name.replace(/_/g, ' ')).toLowerCase()} (${count})`
}

module.exports = { Craft, craftStep, tableSpot, describeMissing }
