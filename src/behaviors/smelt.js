const { goals } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')
const { SMELTS, SECONDS_PER_ITEM, inputsFor, chooseFuel } = require('../smelting')
const { inventoryCounts } = require('../recipes')
const { polishName } = require('../itemNames')
const { Craft, tableSpot } = require('./craft')

const FURNACE_SEARCH = 32
const REACH = 2
const POLL_MS = 1000
const SPARE_SECONDS = 15
const MAX_BATCH = 64 // one stack in the input slot

// "Przetop żelazo", "upiecz mięso", "zrób węgiel drzewny": the nearest furnace within 32 blocks —
// or one it makes from cobblestone and puts down — fuel that isn't worth anything (coal, charcoal,
// planks, logs), then it waits by the furnace (10 s an item) and takes out what is done. One kind of
// input at a time, the one it has most of; leftover fuel stays in the furnace. Interrupted, it closes
// the furnace; what was smelted so far is in the furnace or the inventory.
class Smelt {
  constructor (ctx, params = {}) {
    this.ctx = ctx
    this.params = params
    this.done = false
    this.stopped = false
    this.window = null
  }

  start () {
    this.run()
      .catch(err => {
        console.log(`Smelt failed: ${err.message}`)
        if (!this.stopped) this.ctx.say('smeltFailed')
      })
      .finally(() => {
        this.close()
        this.done = true
      })
  }

  async run () {
    const { bot, say } = this.ctx
    const inputs = inputsFor(this.params)
    if (inputs.length === 0) return say('whatToSmelt')
    const have = inventoryCounts(bot.inventory.items())
    const name = inputs.filter(input => have.get(input)).sort((a, b) => have.get(b) - have.get(a))[0]
    if (!name) return say('nothingToSmelt', this.params.label)
    const count = Math.min(MAX_BATCH, this.params.count ?? MAX_BATCH, have.get(name))
    const fuel = chooseFuel(have, count, inputs)
    if (!fuel) return say('noFuel')

    const furnace = this.nearestFurnace() ?? await this.placeFurnace()
    if (!furnace || this.stopped) return
    const { x, y, z } = furnace.position
    await bot.pathfinder.goto(new goals.GoalNear(x, y, z, REACH))
    if (this.stopped) return

    const window = this.window = await bot.openFurnace(furnace)
    await window.putFuel(bot.registry.itemsByName[fuel.name].id, null, fuel.count)
    await window.putInput(bot.registry.itemsByName[name].id, null, count)
    const what = (polishName(SMELTS[name]) ?? SMELTS[name]).toLowerCase()
    say('smelting', what)

    let made = 0
    const until = Date.now() + (count * SECONDS_PER_ITEM + SPARE_SECONDS) * 1000
    while (!this.stopped && Date.now() < until) {
      await new Promise(resolve => setTimeout(resolve, POLL_MS))
      if (window.outputItem()) {
        made += window.outputItem().count
        await window.takeOutput()
      }
      if (!window.inputItem() && !window.outputItem()) break
    }
    this.close()
    if (!this.stopped) say('smelted', what, made)
  }

  nearestFurnace () {
    const { bot } = this.ctx
    return bot.findBlock({ matching: ['furnace', 'lit_furnace'].map(n => bot.registry.blocksByName[n]?.id).filter(Boolean), maxDistance: FURNACE_SEARCH })
  }

  // One from the inventory, or crafted (8 cobblestone, at a crafting table — Craft says what it lacks).
  async placeFurnace () {
    const { bot, say } = this.ctx
    const carried = () => bot.inventory.items().find(i => i.name === 'furnace')
    if (!carried()) await new Craft(this.ctx, { items: ['furnace'], label: 'piec', count: 1 }).run()
    if (!carried() || this.stopped) return null
    const spot = tableSpot(bot)
    if (!spot) {
      say('cantPlaceFurnace')
      return null
    }
    await bot.equip(carried(), 'hand')
    await bot.placeBlock(bot.blockAt(spot.offset(0, -1, 0)), new Vec3(0, 1, 0))
    return bot.blockAt(spot)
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

module.exports = { Smelt }
