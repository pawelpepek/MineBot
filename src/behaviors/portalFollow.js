const { goals } = require('mineflayer-pathfinder')
const { botDimension } = require('../movement/ownerLocator')
const { choosePortal } = require('../movement/portals')
const { NO_PROGRESS_MS } = require('./comeHere')
const { walkFar } = require('../movement/longWalk')

const PROGRESS_BLOCKS = 1 // walking to a portal: this much closer counts as getting there
const IN_PORTAL = 1.5 // this close to the portal block it stands in it, waiting to be moved

// Follow's way after an owner who went through a nether portal: the bot walks into the portal by
// where it last saw them (or the nearest one in sight; else the nearest one it crossed before,
// src/memory/portalMemory.js, however far) and stands there until the server moves it. Before, it stopped
// with "tam nie dojdę" and the owner had to come back and lead it into the portal by hand (Nov 2).
// A portal it gets no closer to is planned again once, then given up until the owner comes (reset()).
// report(key, ...args): Follow's, which says a thing once; stopped(): Follow was stopped.
class PortalFollow {
  constructor (ctx, { report, stopped }) {
    this.ctx = ctx
    this.report = report
    this.stopped = stopped
    this.portal = null // the portal block it is walking into, or standing in
    this.best = Infinity // closest it got to that portal, and when
    this.bestAt = 0
    this.replanned = false
    this.walk = 0 // which walk to the portal is the current one: an older one stops on its own
    this.planning = false // finding the way to the portal, standing still
    this.unreachable = null // gave up on it: no portal tried until the owner is seen again
    this.pathLog = { updates: {}, resets: {}, last: null } // what pathfinder did on the way to the portal, for the log
    this.onPathUpdate = r => {
      this.pathLog.updates[r.status] = (this.pathLog.updates[r.status] ?? 0) + 1
      if (r.status !== 'partial') this.pathLog.last = `${r.status} ${Math.round(r.time)} ms ${r.visitedNodes} nodes, path ${r.path.length}`
    }
    this.onPathReset = reason => { this.pathLog.resets[reason] = (this.pathLog.resets[reason] ?? 0) + 1 }
  }

  // The owner is in `dimension`; lastSeen: where they last stood in sight here (a portal there is
  // the one they took). Called on every locate: on its way already, it checks how that goes.
  follow (dimension, lastSeen) {
    const { bot, portals } = this.ctx
    if (this.unreachable) return // gave up: waits for the owner to come for it
    if (this.portal && !this.gone()) return this.checkProgress() // on its way in, or standing in it until the server moves it
    const portal = choosePortal(bot, portals, dimension, { inSight: true, lastSeen })
    if (!portal) {
      bot.pathfinder.setGoal(null)
      this.report('otherDimension')
      return
    }
    this.use(portal.position)
    this.replanned = false
    this.walkTo(portal.position)
    if (portal.seen) this.report('throughPortal')
    else this.report('toRememberedPortal', portal.position)
  }

  // The owner is in sight again, or the bot crossed: no portal now, and one given up may be tried again.
  reset () {
    this.unreachable = null
    this.use(null)
  }

  // No portal walk: the owner is in this world, or Follow stops.
  end () {
    this.use(null)
  }

  // The whole way found first, then walked in legs (src/movement/longWalk.js): pathfinder alone restarted
  // its search every few seconds and never found the way up from under a portal (Nov 20). A way
  // that fails — none found, or a leg it can't walk — is tried once more, then given up.
  walkTo (portal) {
    const { bot } = this.ctx
    const walk = ++this.walk
    const dimension = bot.game?.dimension // moved through: the walk is over
    const current = () => walk === this.walk && this.portal === portal && !this.stopped() && bot.game?.dimension === dimension
    this.best = bot.entity.position.distanceTo(portal)
    this.bestAt = Date.now()
    this.planning = true
    walkFar(bot, new goals.GoalBlock(portal.x, portal.y, portal.z), {
      stopped: () => !current(),
      onPlanned: () => { if (current()) this.planning = false },
      label: 'Follow to the portal'
    }).then(reached => {
      if (!current()) return
      this.planning = false
      if (!reached) this.failed(portal, 'no way found or a leg failed')
    }).catch(err => console.log(`Follow: walking to the portal: ${err.message}`))
  }

  // Not a block closer to the portal for NO_PROGRESS_MS (finding the way doesn't count): it plans
  // the path again from where it got to, and if that gets it nowhere either, gives up and says so.
  // It used to wait for good: on Nov 20 it stood for minutes in its own tunnel 30 blocks under the
  // portal, answering "Idę za tobą".
  checkProgress () {
    const { bot } = this.ctx
    const now = Date.now()
    const distance = bot.entity.position.distanceTo(this.portal)
    if (this.planning || distance <= IN_PORTAL || distance <= this.best - PROGRESS_BLOCKS) {
      this.best = distance // in the portal it waits for the server, however long
      this.bestAt = now
      return
    }
    if (now - this.bestAt < NO_PROGRESS_MS) return
    this.failed(this.portal, `no progress for ${NO_PROGRESS_MS / 1000} s`)
  }

  failed (portal, why) {
    const { bot } = this.ctx
    const from = bot.entity.position.floored()
    if (!this.replanned) {
      this.replanned = true
      console.log(`Follow: ${why} towards the portal at ${portal} from ${from}, planning again (${this.describePathing()})`)
      bot.pathfinder.setGoal(null)
      this.walkTo(portal)
      return
    }
    console.log(`Follow: ${why} towards the portal at ${portal} from ${from}, giving up (${this.describePathing()})`)
    this.unreachable = portal
    this.use(null)
    bot.pathfinder.setGoal(null)
    this.report('cantReachPortalToYou', portal)
  }

  // Pathfinder's answers since the walk to the portal began: the last finished search (status, time,
  // nodes, path length), how many of each status, and why paths were reset.
  describePathing () {
    const { updates, resets, last } = this.pathLog
    return `last search: ${last ?? 'none finished'}; updates ${JSON.stringify(updates)}; resets ${JSON.stringify(resets)}`
  }

  // A remembered portal that isn't there any more (broken since): forgotten, so another is tried.
  // Its block unknown — not loaded yet, far away — it is still on its way.
  gone () {
    const { bot, portals } = this.ctx
    const block = bot.blockAt?.(this.portal)
    if (!block || block.name === 'nether_portal') return false
    portals?.forget(botDimension(bot), this.portal)
    this.use(null)
    return true
  }

  // Paths go round portals except while it heads into one (src/movement/movements.js).
  use (position) {
    const bot = this.ctx.bot
    if (position && !this.portal && bot.on) {
      this.pathLog = { updates: {}, resets: {}, last: null }
      bot.on('path_update', this.onPathUpdate)
      bot.on('path_reset', this.onPathReset)
    } else if (!position && this.portal && bot.removeListener) {
      bot.removeListener('path_update', this.onPathUpdate)
      bot.removeListener('path_reset', this.onPathReset)
    }
    this.portal = position
    const movements = this.ctx.movements?.companion
    if (movements) movements.enterPortals = Boolean(position)
  }
}

module.exports = { PortalFollow }
