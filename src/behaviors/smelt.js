const { goals } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')
const { SMELTS, SECONDS_PER_ITEM, inputsFor, chooseFuel, smeltsPerUnit } = require('../smelting')
const { inventoryCounts } = require('../recipes')
const { polishName } = require('../itemNames')
const { Craft, tableSpot } = require('./craft')
const { nearestHome } = require('../homeContents')
const { FURNACES } = require('./surveyHome')

const FURNACE_SEARCH = 32
const REACH = 2
const POLL_MS = 1000
const SPARE_SECONDS = 15
const MAX_BATCH = 64 // one stack in the input slot

// "Przetop żelazo", "upiecz mięso", "zrób węgiel drzewny": the nearest furnace within 32 blocks, one
// of the home it is near (src/homeContents.js) — or one it makes from cobblestone and puts down.
// Fuel already in the furnace first, then what it carries that isn't worth anything (coal, charcoal,
// planks, logs); with none on it, a furnace at home that has some will do. Then it waits by the furnace (10 s an item) and takes out what is done. One kind of
// input at a time, the one it has most of; leftover fuel stays in the furnace. Interrupted, it closes
// the furnace; what was smelted so far is in the furnace or the inventory.
class Smelt {
  constructor (ctx, params = {}) {
    this.ctx = ctx
    this.params = params
    this.done = false
    this.stopped = false
    this.window = null
    this.crafting = null // the Craft making its furnace, while it runs: stop() must reach it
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

    const furnace = await this.findFurnace(fuel)
    if (!furnace || this.stopped) return
    const { x, y, z } = furnace.position
    await bot.pathfinder.goto(new goals.GoalNear(x, y, z, REACH))
    if (this.stopped) return

    const window = this.window = await bot.openFurnace(furnace)
    const batch = await this.loadFuel(window, fuel, count)
    if (batch === 0) return say('noFuel')
    await window.putInput(bot.registry.itemsByName[name].id, null, batch)
    const what = (polishName(SMELTS[name]) ?? SMELTS[name]).toLowerCase()
    say('smelting', what)

    let made = 0
    const until = Date.now() + (batch * SECONDS_PER_ITEM + SPARE_SECONDS) * 1000
    while (!this.stopped && Date.now() < until) {
      await new Promise(resolve => setTimeout(resolve, POLL_MS))
      if (window.outputItem()) {
        made += window.outputItem().count
        await window.takeOutput()
      }
      if (!window.inputItem() && !window.outputItem()) break
    }
    const left = window.fuelItem()
    this.ctx.homes?.noteFurnace(furnace.position, left ? { name: left.name, count: left.count } : null)
    this.close()
    if (!this.stopped) say('smelted', what, made)
  }

  // Close by, or the home's; with no fuel on the bot, only one that may have some.
  async findFurnace (fuel) {
    const { bot, say } = this.ctx
    const nearby = this.nearestFurnace()
    const atHome = nearestHome(this.ctx)?.contents.furnaces ?? []
    const stocked = atHome.filter(furnace => furnace.fuel && smeltsPerUnit(furnace.fuel.name) > 0)
      .sort((a, b) => b.fuel.count * smeltsPerUnit(b.fuel.name) - a.fuel.count * smeltsPerUnit(a.fuel.name))
    if (nearby && (fuel || stocked.length === 0)) return nearby
    const known = fuel ? atHome[0] : stocked[0]
    if (known) {
      await bot.pathfinder.goto(new goals.GoalNear(known.x, known.y, known.z, REACH))
      const block = bot.blockAt(new Vec3(known.x, known.y, known.z))
      if (this.stopped || (block && FURNACES.includes(block.name))) return block
    }
    if (fuel) return await this.placeFurnace()
    say('noFuel')
    return null
  }

  // What is already in stays; it tops up only with the same fuel (the slot holds one kind).
  // → how many items this furnace can smelt now.
  async loadFuel (window, fuel, count) {
    const { bot } = this.ctx
    const inside = window.fuelItem()
    const covers = inside ? Math.floor(inside.count * smeltsPerUnit(inside.name)) : 0
    if (covers >= count || !fuel) return Math.min(count, covers)
    if (inside && inside.name !== fuel.name) return covers
    const needed = inside ? Math.ceil((count - covers) / smeltsPerUnit(fuel.name)) : fuel.count
    await window.putFuel(bot.registry.itemsByName[fuel.name].id, null, needed)
    return count
  }

  nearestFurnace () {
    const { bot } = this.ctx
    return bot.findBlock({ matching: ['furnace', 'lit_furnace'].map(n => bot.registry.blocksByName[n]?.id).filter(Boolean), maxDistance: FURNACE_SEARCH })
  }

  // One from the inventory, or crafted (8 cobblestone, at a crafting table — Craft says what it lacks).
  async placeFurnace () {
    const { bot, say } = this.ctx
    const carried = () => bot.inventory.items().find(i => i.name === 'furnace')
    if (!carried()) await this.craftFurnace()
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

  async craftFurnace () {
    this.crafting = new Craft(this.ctx, { items: ['furnace'], label: 'piec', count: 1 })
    try {
      await this.crafting.run()
    } finally {
      this.crafting = null
    }
  }

  close () {
    this.window?.close()
    this.window = null
  }

  stop () {
    this.stopped = true
    this.crafting?.stop()
    this.close()
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

module.exports = { Smelt }
