const { goals } = require('mineflayer-pathfinder')
const { ownerEntity } = require('../world')
const { locateOwner, botDimension } = require('../ownerLocator')
const { portalJoins, findPortal } = require('../portals')
const { NO_PROGRESS_MS } = require('./comeHere')

const FOLLOW_DISTANCE = 2
const LOCATE_EVERY_MS = 5000
const PROGRESS_BLOCKS = 1 // walking to a portal: this much closer counts as getting there
const IN_PORTAL = 1.5 // this close to the portal block it stands in it, waiting to be moved

// Walks after the owner. When the owner is out of sight, it asks the server where they are
// and walks there — however far — until it can see them again. An owner who went through a nether
// portal is followed through it: the bot walks into the portal by where it last saw them (or the
// nearest one) and stands there until the server moves it. Before, it stopped with "tam nie dojdę"
// and the owner had to come back and lead it into the portal by hand (Nov 2). With no portal in
// sight it walks to the nearest one it crossed before (src/portalMemory.js).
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
    this.portalBest = Infinity // closest it got to that portal, and when
    this.portalBestAt = 0
    this.portalReplanned = false
    this.unreachablePortal = null // gave up on it: no portal tried until the owner is seen again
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
    this.unreachablePortal = null // the owner came for it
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
    this.unreachablePortal = null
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

  // A portal in sight (by where the owner vanished, or the nearest one), else the nearest one it
  // went through before (src/portalMemory.js), however far.
  followThroughPortal (dimension) {
    const { bot, portals } = this.ctx
    if (this.unreachablePortal) return // gave up: waits for the owner to come for it
    if (this.portal && !this.portalGone()) return this.checkPortalProgress() // on its way in, or standing in it until the server moves it
    const here = botDimension(bot)
    const joins = portalJoins(here, dimension)
    const seen = joins ? findPortal(bot, this.lastSeen)?.position : null
    const known = joins && !seen ? portals?.nearest(here, bot.entity.position, dimension)?.position : null
    const portal = seen ?? known
    if (!portal) {
      bot.pathfinder.setGoal(null)
      this.report('otherDimension')
      return
    }
    this.usePortal(portal)
    this.portalBest = bot.entity.position.distanceTo(portal)
    this.portalBestAt = Date.now()
    this.portalReplanned = false
    bot.pathfinder.setGoal(new goals.GoalBlock(portal.x, portal.y, portal.z))
    if (seen) this.report('throughPortal')
    else this.report('toRememberedPortal', portal)
  }

  // Not a block closer to the portal for NO_PROGRESS_MS: it plans the path again from where it got
  // to, and if that gets it nowhere either, gives up and says so. It used to wait for good: on
  // Nov 20 it stood for minutes in its own tunnel 30 blocks under the portal, answering "Idę za tobą".
  checkPortalProgress () {
    const { bot } = this.ctx
    const now = Date.now()
    const distance = bot.entity.position.distanceTo(this.portal)
    if (distance <= IN_PORTAL || distance <= this.portalBest - PROGRESS_BLOCKS) {
      this.portalBest = distance // in the portal it waits for the server, however long
      this.portalBestAt = now
      return
    }
    if (now - this.portalBestAt < NO_PROGRESS_MS) return
    const portal = this.portal
    if (!this.portalReplanned) {
      this.portalReplanned = true
      this.portalBestAt = now
      console.log(`Follow: no progress towards the portal at ${portal} from ${bot.entity.position.floored()}, planning again`)
      bot.pathfinder.setGoal(null)
      bot.pathfinder.setGoal(new goals.GoalBlock(portal.x, portal.y, portal.z))
      return
    }
    console.log(`Follow: can't reach the portal at ${portal} from ${bot.entity.position.floored()}, giving up`)
    this.unreachablePortal = portal
    this.usePortal(null)
    bot.pathfinder.setGoal(null)
    this.report('cantReachPortalToYou', portal)
  }

  // A remembered portal that isn't there any more (broken since): forgotten, so another is tried.
  // Its block unknown — not loaded yet, far away — it is still on its way.
  portalGone () {
    const { bot, portals } = this.ctx
    const block = bot.blockAt?.(this.portal)
    if (!block || block.name === 'nether_portal') return false
    portals?.forget(botDimension(bot), this.portal)
    this.usePortal(null)
    return true
  }

  // Paths go round portals except while it heads into one (src/movements.js).
  usePortal (position) {
    this.portal = position
    const movements = this.ctx.movements?.companion
    if (movements) movements.enterPortals = Boolean(position)
  }

  // Says how the search goes only when that changes: an owner who logged off would otherwise
  // get "Nie widzę cię." in chat on every locate.
  report (key, ...args) {
    if (this.reported === key) return
    this.reported = key
    this.ctx.say(key, ...args)
  }

  stop () {
    this.stopped = true
    this.usePortal(null)
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

module.exports = { Follow }
