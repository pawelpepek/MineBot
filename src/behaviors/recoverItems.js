const { goals } = require('mineflayer-pathfinder')
const { isDroppedItem } = require('../world')
const { botDimension } = require('../ownerLocator')
const { portalJoins, findPortal } = require('../portals')
const { isSubmerged } = require('../water')
const { Job, WALK_ATTEMPTS } = require('./job')
const { sleep } = require('../delay')

const ARRIVE_DISTANCE = 3
const SEARCH_RADIUS = 24 // items drift: in water they float up and the current carries them away
const PICKUP_RANGE = 1
const ITEM_TIMEOUT_MS = 12000
const TOTAL_TIMEOUT_MS = 120000
const POLL_MS = 200

// "Wróć po rzeczy": walks back to where it died (every spot it remembers, newest first,
// src/deathSpot.js) and picks up the items lying around there, nearest first, following each one
// while it drifts (in water they float up to the surface and flow away). Picked-up armor goes back
// on by itself (the pickup hook in src/bot.js).
// Never into a flooded cave: items with no air above them are left, and an item it runs out of air
// going for is given up (in game it drowned again going back for what it lost when it drowned).
// Fleeing or eating on the way stops it and the task manager starts it again later: that is a
// pause, not a failure. In game every flee made it say "Nie mogę dojść…", then "Idę po swoje
// rzeczy" again, a dozen times in two minutes (Oct 31). Spots done and items picked live on the task.
// A death in the other dimension (overworld ↔ Nether) is reached through a nether portal: the
// remembered one with the shortest walk in all (src/portalMemory.js), else one in sight. On Nov 20
// it died in the Nether right after crossing a portal it remembered, and said "tam nie dojdę".
class RecoverItems extends Job {
  constructor (ctx) {
    super(ctx)
    this.task = null // set by the task manager before start()
    this.picked = 0
    this.onCollect = (collector) => {
      if (collector !== ctx.bot.entity) return
      this.picked++
      if (this.task) this.task.picked = this.picked
    }
    this.giveUpItem = false
    this.onWaterEmergency = () => { this.giveUpItem = true }
  }

  start () {
    this.ctx.bot.on('waterEmergency', this.onWaterEmergency)
    super.start()
  }

  async run () {
    const { bot, say, deaths } = this.ctx
    const spots = deaths?.all() ?? []
    if (spots.length === 0) return say(this.ctx.lastDeath?.lost ? 'itemsLost' : 'noDeathSpot')
    const task = this.task ?? {}
    const inThisDimension = () => spots.filter(spot => spot.dimension === botDimension(bot))
    if (inThisDimension().length === 0 && !await this.crossToDeaths(spots, task)) return
    const here = inThisDimension()

    this.picked = task.picked ?? 0
    if (!task.announced) say('goingForItems')
    task.announced = true
    bot.on('playerCollect', this.onCollect)
    for (const spot of here) {
      if (!await this.walkTo(spot.position, ARRIVE_DISTANCE, { attempts: WALK_ATTEMPTS })) {
        if (this.stopped) return
        say('cantReachDeathSpot', spot.position) // kept: it may be reachable another time
        continue
      }
      await this.sweep(spot.position)
      if (this.stopped) return
      deaths.remove(spot) // what's left there now isn't worth another trip
    }
    bot.pathfinder.setGoal(null)
    say(this.picked > 0 ? 'recovered' : 'recoveredNothing', this.picked)
  }

  // Through a portal to the dimension of the newest death a nether portal leads to. → true there.
  async crossToDeaths (spots, task) {
    const { bot, portals, say } = this.ctx
    const here = botDimension(bot)
    const spot = spots.find(s => portalJoins(here, s.dimension))
    const remembered = spot ? portals?.nearest(here, bot.entity.position, spot.dimension, spot.position)?.position : null
    const portal = remembered ?? (spot ? findPortal(bot)?.position : null)
    if (!portal) {
      say('deathElsewhere')
      return false
    }
    if (!task.announced) say('itemsThroughPortal', portal)
    task.announced = true
    if (await this.throughPortal(portal, spot.dimension)) return true
    if (!this.stopped) say('cantReachPortal', portal) // the spot is kept: another portal may do later
    return false
  }

  async sweep (center) {
    const until = Date.now() + TOTAL_TIMEOUT_MS
    const tried = new Set()
    while (!this.stopped && Date.now() < until) {
      const item = this.nearestItem(center, tried)
      if (!item) break
      tried.add(item.id)
      await this.fetch(item)
    }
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
      await sleep(POLL_MS)
    }
    if (this.giveUpItem && !this.stopped) bot.pathfinder.setGoal(null) // the water handler gets it out; the next item is chosen after
  }

  cleanUp () {
    this.ctx.bot.removeListener('playerCollect', this.onCollect)
    this.ctx.bot.removeListener('waterEmergency', this.onWaterEmergency)
  }
}

module.exports = { RecoverItems }
