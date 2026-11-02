const { goals } = require('mineflayer-pathfinder')
const { ownerEntity } = require('../world')
const { locateOwner, botDimension } = require('../ownerLocator')
const { portalJoins, findPortal } = require('../portals')

const FOLLOW_DISTANCE = 2
const LOCATE_EVERY_MS = 5000

// Walks after the owner. When the owner is out of sight, it asks the server where they are
// and walks there — however far — until it can see them again. An owner who went through a nether
// portal is followed through it: the bot walks into the portal by where it last saw them (or the
// nearest one) and stands there until the server moves it. Before, it stopped with "tam nie dojdę"
// and the owner had to come back and lead it into the portal by hand (Nov 2).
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
    this.lastSeen = null // where the owner last stood in sight: a portal there is the one they took
    this.portal = null // the portal block it is walking into, or standing in
    this.dimension = null
  }

  start () {
    this.dimension = this.ctx.bot.game?.dimension
    this.update()
  }

  update () {
    const { bot, owner } = this.ctx
    if (bot.game?.dimension !== this.dimension) this.changedDimension()
    const target = ownerEntity(bot, owner)
    if (!target) {
      this.whileLost()
      return
    }
    this.lastSeen = target.position.clone()
    this.lost = false
    this.usePortal(null)
    if (target.id === this.targetId) return
    this.targetId = target.id
    bot.pathfinder.setGoal(new goals.GoalFollow(target, FOLLOW_DISTANCE), true)
  }

  // Through the portal: the goal and the last sighting are coordinates in the world it left.
  changedDimension () {
    this.dimension = this.ctx.bot.game?.dimension
    this.lastSeen = null
    this.targetId = null
    this.lost = false
    this.usePortal(null)
    this.ctx.bot.pathfinder.setGoal(null)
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
      this.usePortal(null)
      bot.pathfinder.setGoal(null)
      this.report('cantSeeYou')
      return
    }
    if (location.dimension !== botDimension(bot)) {
      this.followThroughPortal(location.dimension)
      return
    }
    this.usePortal(null)
    const { x, y, z } = location.position
    bot.pathfinder.setGoal(new goals.GoalNear(x, y, z, FOLLOW_DISTANCE))
    this.report('walkingToYou')
  }

  followThroughPortal (dimension) {
    const { bot } = this.ctx
    if (this.portal) return // on its way in, or standing in it until the server moves it
    const portal = portalJoins(botDimension(bot), dimension) ? findPortal(bot, this.lastSeen) : null
    if (!portal) {
      bot.pathfinder.setGoal(null)
      this.report('otherDimension')
      return
    }
    this.usePortal(portal.position)
    const { x, y, z } = portal.position
    bot.pathfinder.setGoal(new goals.GoalBlock(x, y, z))
    this.report('throughPortal')
  }

  // Paths go round portals except while it heads into one (src/movements.js).
  usePortal (position) {
    this.portal = position
    const movements = this.ctx.movements?.companion
    if (movements) movements.enterPortals = Boolean(position)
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
    this.usePortal(null)
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

module.exports = { Follow }
