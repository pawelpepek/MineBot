const { goals } = require('mineflayer-pathfinder')
const { isDroppedItem } = require('../world')
const { botDimension } = require('../ownerLocator')
const { isSubmerged } = require('../water')

const ARRIVE_DISTANCE = 3
const WALK_ATTEMPTS = 3 // long walks can fail half-way; plan again from where it got to
const SEARCH_RADIUS = 24 // items drift: in water they float up and the current carries them away
const PICKUP_RANGE = 1
const ITEM_TIMEOUT_MS = 12000
const TOTAL_TIMEOUT_MS = 120000
const POLL_MS = 200

// "Wróć po rzeczy": walks back to where it last died and picks up the items lying around there,
// nearest first, following each one while it drifts (in water they float up to the surface and
// flow away). Picked-up armor goes back on by itself (the pickup hook in src/bot.js).
// Never into a flooded cave: items with no air above them are left, and an item it runs out of air
// going for is given up (in game it drowned again going back for what it lost when it drowned).
class RecoverItems {
  constructor (ctx) {
    this.ctx = ctx
    this.done = false
    this.stopped = false
    this.picked = 0
    this.onCollect = (collector) => { if (collector === ctx.bot.entity) this.picked++ }
    this.giveUpItem = false
    this.onWaterEmergency = () => { this.giveUpItem = true }
  }

  start () {
    this.ctx.bot.on('waterEmergency', this.onWaterEmergency)
    this.run()
      .catch(err => console.log(`Recovering items failed: ${err.message}`))
      .finally(() => {
        this.ctx.bot.removeListener('playerCollect', this.onCollect)
        this.ctx.bot.removeListener('waterEmergency', this.onWaterEmergency)
        this.done = true
      })
  }

  async run () {
    const { bot, say } = this.ctx
    const death = this.ctx.lastDeath
    if (!death) return say('noDeathSpot')
    if (death.lost) return say('itemsLost')
    if (death.dimension !== botDimension(bot)) return say('deathElsewhere')

    say('goingForItems')
    if (!await this.walkTo(death.position)) return say('cantReachDeathSpot')

    bot.on('playerCollect', this.onCollect)
    const until = Date.now() + TOTAL_TIMEOUT_MS
    const tried = new Set()
    while (!this.stopped && Date.now() < until) {
      const item = this.nearestItem(death.position, tried)
      if (!item) break
      tried.add(item.id)
      await this.fetch(item)
    }
    if (this.stopped) return
    bot.pathfinder.setGoal(null)
    this.ctx.lastDeath = null // what's left there now isn't worth another trip
    say(this.picked > 0 ? 'recovered' : 'recoveredNothing', this.picked)
  }

  async walkTo (position) {
    const { bot } = this.ctx
    const { x, y, z } = position
    for (let attempt = 0; attempt < WALK_ATTEMPTS && !this.stopped; attempt++) {
      try {
        await bot.pathfinder.goto(new goals.GoalNear(x, y, z, ARRIVE_DISTANCE))
        return true
      } catch (err) {
        console.log(`Walking back to the death spot: ${err.message}`)
      }
    }
    return false
  }

  // Items around the death spot (and not wildly far from the bot), nearest to the bot first.
  nearestItem (center, tried) {
    const { bot } = this.ctx
    let best = null
    for (const entity of Object.values(bot.entities)) {
      if (!isDroppedItem(entity) || !entity.isValid || tried.has(entity.id)) continue
      if (entity.position.distanceTo(center) > SEARCH_RADIUS) continue
      if (isSubmerged(bot, entity.position)) continue
      const distance = entity.position.distanceTo(bot.entity.position)
      if (!best || distance < best.distance) best = { entity, distance }
    }
    return best?.entity ?? null
  }

  // Follows one item (dynamically: it may be drifting) until it is picked up or gone.
  async fetch (item) {
    const { bot } = this.ctx
    this.giveUpItem = false
    bot.pathfinder.setGoal(new goals.GoalFollow(item, PICKUP_RANGE), true)
    const until = Date.now() + ITEM_TIMEOUT_MS
    while (!this.stopped && !this.giveUpItem && item.isValid && Date.now() < until) {
      await new Promise(resolve => setTimeout(resolve, POLL_MS))
    }
    if (this.giveUpItem) bot.pathfinder.setGoal(null) // the water handler gets it out; the next item is chosen after
  }

  stop () {
    this.stopped = true
    this.ctx.bot.removeListener('playerCollect', this.onCollect)
    this.ctx.bot.removeListener('waterEmergency', this.onWaterEmergency)
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

module.exports = { RecoverItems }
