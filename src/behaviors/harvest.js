const { Vec3 } = require('vec3')
const { goals } = require('mineflayer-pathfinder')
const { FarmMovements } = require('../movements')
const { CROPS, PRODUCE, DROPS, isRipeBlock, seedFor, nextCrop, describeHarvest } = require('../farming')
const { equipBestWeapon, serialized } = require('../equipment')
const world = require('../world')

const RADIUS = 10 // crops this far from the bot, searched again after every crop
const WANDER = 32 // never further than this from where it was asked: not on to the next farm over
const REACH = 4 // close enough to plant without walking
const DROP_DELAY_MS = 600 // dropped items can't be picked up for the first 10 ticks
const WALK_MS = 15000 // a crop it can't reach in this time is given up
const SWEEP_MS = 5000
const SWEEP_TRIPS = 12

// "zbierz plony": breaks ripe crops on farmland — wheat, carrots, potatoes, beetroots
// (src/farming.js) — picks up what they drop and plants the same crop back from the inventory.
// It looks within RADIUS of itself after every crop, so it works its way along the field until
// nothing ripe is left around it — a field longer than the search reaches is done to its end.
// Young crops, farmland and everything else are left alone; FarmMovements keeps it from
// trampling the farmland. One crop at a time, so it can be interrupted between them; what it has
// done so far and the spots still to replant live on the task, so a resumed task carries on.
class Harvest {
  constructor (ctx, task, { dropDelayMs = DROP_DELAY_MS } = {}) {
    this.ctx = ctx
    this.dropDelayMs = dropDelayMs
    this.task = task
    this.done = false
    this.stopped = false
    this.state = task.harvest ?? (task.harvest = { start: null, harvested: 0, planted: 0, picked: {}, replant: [], failed: new Set() })
    this.onCollect = (collector, collected) => {
      if (collector !== ctx.bot.entity) return
      const item = collected.getDroppedItem?.()
      if (item && PRODUCE.has(item.name)) this.state.picked[item.name] = (this.state.picked[item.name] ?? 0) + item.count
    }
  }

  start () {
    this.ctx.bot.on('playerCollect', this.onCollect)
    this.run()
      .catch(err => console.log(`Harvest failed: ${err.message}`))
      .finally(() => {
        this.cleanUp()
        if (!this.stopped) equipBestWeapon(this.ctx.bot).catch(() => {}) // seeds were in its hand
        this.done = true
      })
  }

  async run () {
    const { bot, say, movements } = this.ctx
    const { state } = this
    if (!state.start) {
      state.start = (world.ownerEntity(bot, this.ctx.owner) ?? bot.entity).position.floored()
      if (this.ripeCrops().length === 0) return say(this.anyCrops() ? 'nothingRipe' : 'noCrops')
      say('harvesting')
    }
    movements.farm ??= new FarmMovements(bot)
    bot.pathfinder.setMovements(movements.farm)

    while (!this.stopped) {
      if (bot.inventory.emptySlotCount() === 0) {
        say('inventoryFull')
        break
      }
      const position = nextCrop(this.ripeCrops(), bot.entity.position, state.failed)
      if (!position) break
      await this.harvestAt(position)
      await nextTick() // never spin without letting physics, chat and timers run
    }
    if (this.stopped) return
    await this.sweep()
    const missing = await this.replantAll()
    if (this.stopped) return
    console.log(`Harvest: done, crops left around it by age: ${JSON.stringify(this.cropAges())}`)
    if (state.harvested === 0) return say('cantReachCrops')
    say('harvested', describeHarvest(state.picked, state.harvested), state.planted, missing)
  }

  // Ripe crops within RADIUS of the bot — or of where the player asked, when the bot stands away
  // from the field — but none further than WANDER from there.
  ripeCrops () {
    const { bot } = this.ctx
    const { start } = this.state
    for (const point of [bot.entity.position, start]) {
      const found = bot.findBlocks({ matching: isRipeBlock, point, maxDistance: RADIUS, count: 256 })
        .filter(position => position.distanceTo(start) <= WANDER)
      if (found.length > 0) return found
    }
    return []
  }

  anyCrops () {
    const { bot } = this.ctx
    return [bot.entity.position, this.state.start].some(point => bot.findBlock({ matching: this.cropIds(), point, maxDistance: RADIUS }) !== null)
  }

  cropIds () {
    return Object.keys(CROPS).map(name => this.ctx.bot.registry.blocksByName[name].id)
  }

  // For the log: how many crops of each growth stage are left around the bot ("wheat 7": ripe).
  cropAges () {
    const { bot } = this.ctx
    const ages = {}
    for (const position of bot.findBlocks({ matching: this.cropIds(), point: bot.entity.position, maxDistance: RADIUS, count: 512 })) {
      const block = bot.blockAt(position)
      const key = `${block.name} ${block.getProperties().age}`
      ages[key] = (ages[key] ?? 0) + 1
    }
    return ages
  }

  // Stands on the crop (it has no collision), so what it drops lands at the bot's feet; breaks it
  // and plants it again straight away when there's a seed for it.
  async harvestAt (position) {
    const { bot } = this.ctx
    const { state } = this
    // standing on it may be impossible (a mob in the way); within reach is enough to break it
    await this.walk(new goals.GoalBlock(position.x, position.y, position.z), WALK_MS)
      .catch(err => { if (!this.stopped) console.log(`Harvest: walking to the crop at ${position}: ${err.message}`) })
    if (this.stopped) return
    const block = bot.blockAt(position)
    if (!isRipeBlock(block)) return // someone else got it first
    if (!bot.canDigBlock(block)) {
      state.failed.add(position.toString())
      return console.log(`Harvest: the crop at ${position} is out of reach`)
    }
    try {
      await bot.dig(block)
    } catch (err) {
      if (this.stopped) return
      state.failed.add(position.toString())
      return console.log(`Harvest: breaking ${block.name} at ${position} failed (${err.message})`)
    }
    state.harvested++
    const spot = { x: position.x, y: position.y, z: position.z, seed: seedFor(block.name) }
    await sleep(this.dropDelayMs)
    if (this.stopped) return state.replant.push(spot)
    if (!await this.replant(spot)) state.replant.push(spot) // its seed may still be on the ground
  }

  // Plants the seed on the farmland at spot. True when that spot needs nothing more: planted, or
  // already planted or no farmland any more; false when there was no seed for it.
  async replant (spot) {
    const { bot } = this.ctx
    const position = new Vec3(spot.x, spot.y, spot.z)
    const soil = bot.blockAt(position.offset(0, -1, 0))
    if (soil?.name !== 'farmland' || bot.blockAt(position)?.name !== 'air') return true
    const seed = bot.inventory.items().find(item => item.name === spot.seed)
    if (!seed) return false
    try {
      if (bot.entity.position.distanceTo(position.offset(0.5, 0, 0.5)) > REACH) {
        await this.walk(new goals.GoalNear(position.x, position.y, position.z, 2), WALK_MS)
      }
      if (this.stopped) return false
      await serialized(bot, () => bot.equip(seed, 'hand'))
      await bot.placeBlock(soil, new Vec3(0, 1, 0))
      this.state.planted++
    } catch (err) {
      if (this.stopped) return false
      console.log(`Harvest: planting ${spot.seed} at ${position} failed (${err.message})`)
    }
    return true
  }

  // The spots left without a seed, once everything dropped has been picked up. Returns how many
  // are still empty: nothing to plant them with.
  async replantAll () {
    const { state } = this
    const pending = state.replant
    state.replant = []
    for (const [i, spot] of pending.entries()) {
      if (this.stopped) {
        state.replant.push(...pending.slice(i)) // for the resumed task
        return 0
      }
      if (!await this.replant(spot)) state.replant.push(spot)
    }
    const missing = state.replant.length
    if (!this.stopped) state.replant = []
    return missing
  }

  // Picks up crop drops it didn't catch standing on the crop: rolled off, or fell into a channel.
  async sweep () {
    const { bot } = this.ctx
    const skipped = new Set()
    for (let trip = 0; trip < SWEEP_TRIPS && !this.stopped; trip++) {
      const item = world.nearestEntity(bot, entity => world.isDroppedItem(entity) && !skipped.has(entity.id) &&
        DROPS.has(entity.getDroppedItem?.()?.name), RADIUS)
      if (!item) return
      skipped.add(item.id)
      const at = item.position.floored()
      await this.walk(new goals.GoalBlock(at.x, at.y, at.z), SWEEP_MS).catch(() => {})
      await sleep(200)
    }
  }

  // pathfinder.goto that gives up after timeoutMs.
  async walk (goal, timeoutMs) {
    const { bot } = this.ctx
    const going = bot.pathfinder.goto(goal)
    going.catch(() => {}) // when the timeout wins, its rejection comes later
    let timer
    const timeout = new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        bot.pathfinder.setGoal(null)
        reject(new Error('took too long'))
      }, timeoutMs)
    })
    try {
      await Promise.race([going, timeout])
    } finally {
      clearTimeout(timer)
    }
  }

  cleanUp () {
    const { bot, movements } = this.ctx
    bot.removeListener('playerCollect', this.onCollect)
    bot.pathfinder.setGoal(null)
    if (movements.companion) bot.pathfinder.setMovements(movements.companion)
  }

  stop () {
    this.stopped = true
    this.cleanUp()
  }
}

function sleep (ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function nextTick () {
  return new Promise(resolve => setImmediate(resolve))
}

module.exports = { Harvest }
