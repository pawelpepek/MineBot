const { goals } = require('mineflayer-pathfinder')
const { ownerEntity } = require('../world')
const { locateOwner, botDimension } = require('../ownerLocator')

const FOLLOW_DISTANCE = 2
const LOCATE_EVERY_MS = 5000

// Walks after the owner. When the owner is out of sight, it asks the server where they are
// and walks there — however far — until it can see them again.
class Follow {
  constructor (ctx) {
    this.ctx = ctx
    this.done = false
    this.stopped = false
    this.targetId = null
    this.lost = false
    this.locating = false
    this.lastLocate = 0
    this.reported = null // last thing said about the search, so it isn't repeated every locate
  }

  start () {
    this.update()
  }

  update () {
    const { bot, owner } = this.ctx
    const target = ownerEntity(bot, owner)
    if (!target) {
      this.whileLost()
      return
    }
    this.lost = false
    if (target.id === this.targetId) return
    this.targetId = target.id
    bot.pathfinder.setGoal(new goals.GoalFollow(target, FOLLOW_DISTANCE), true)
  }

  whileLost () {
    const { bot } = this.ctx
    if (!this.lost) {
      this.lost = true
      this.targetId = null
      this.lastLocate = 0
      this.reported = null
      bot.pathfinder.setGoal(null)
    }
    if (this.locating || Date.now() - this.lastLocate < LOCATE_EVERY_MS) return
    this.locating = true
    this.lastLocate = Date.now()
    locateOwner(bot, this.ctx.owner)
      .then(location => { if (!this.stopped && this.lost) this.walkTowards(location) })
      .finally(() => { this.locating = false })
  }

  walkTowards (location) {
    const { bot } = this.ctx
    if (!location) {
      bot.pathfinder.setGoal(null)
      this.report('cantSeeYou')
      return
    }
    if (location.dimension !== botDimension(bot)) {
      bot.pathfinder.setGoal(null)
      this.report('otherDimension')
      return
    }
    const { x, y, z } = location.position
    bot.pathfinder.setGoal(new goals.GoalNear(x, y, z, FOLLOW_DISTANCE))
    this.report('walkingToYou')
  }

  // Says how the search goes only when that changes: an owner who logged off would otherwise
  // get "Nie widzę cię." in chat on every locate.
  report (key) {
    if (this.reported === key) return
    this.reported = key
    this.ctx.say(key)
  }

  stop () {
    this.stopped = true
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

module.exports = { Follow }
