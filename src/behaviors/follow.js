const { goals } = require('mineflayer-pathfinder')
const { ownerEntity } = require('../world')
const { locateOwner, botDimension } = require('../ownerLocator')
const { portalJoins, findPortal } = require('../portals')
const { NO_PROGRESS_MS } = require('./comeHere')
const { walkFar } = require('../longWalk')
const { shutInWithoutPickaxe } = require('../pickaxe')

const FOLLOW_DISTANCE = 2
const LOCATE_EVERY_MS = 5000
const PROGRESS_BLOCKS = 1 // walking to a portal: this much closer counts as getting there
const IN_PORTAL = 1.5 // this close to the portal block it stands in it, waiting to be moved
const REPLAN_DISTANCE = 32 // the owner out of sight moved this far from where it walks: walks to them anew
const OWNER_WALK_ATTEMPTS = 2 // walks to the owner that failed in a row before it says it can't get there
const FOLLOW_NEAR = 16 // the owner in sight this close: followed step by step (GoalFollow)
const FOLLOW_FAR = 24 // further than this: walked to where they stand, like an owner out of sight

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
    this.portalWalk = 0 // which walk to the portal is the current one: an older one stops on its own
    this.planning = false // finding the way to the portal, standing still
    this.unreachablePortal = null // gave up on it: no portal tried until the owner is seen again
    this.pathLog = { updates: {}, resets: {}, last: null } // what pathfinder did on the way to the portal, for the log
    this.onPathUpdate = r => {
      this.pathLog.updates[r.status] = (this.pathLog.updates[r.status] ?? 0) + 1
      if (r.status !== 'partial') this.pathLog.last = `${r.status} ${Math.round(r.time)} ms ${r.visitedNodes} nodes, path ${r.path.length}`
    }
    this.onPathReset = reason => { this.pathLog.resets[reason] = (this.pathLog.resets[reason] ?? 0) + 1 }
    this.dimension = null
    this.ownerWalk = null // { id, target }: walking to where the server last said the owner is
    this.ownerWalkId = 0
    this.ownerWalkFailures = 0
    this.unreachableOwner = null // no way there: not tried again until the owner moves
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
    const distance = bot.entity.position.distanceTo(target.position)
    const far = this.targetId === target.id ? distance > FOLLOW_FAR : distance > FOLLOW_NEAR
    if (far) {
      this.targetId = null
      this.walkToSpot(target.position)
      return
    }
    this.endOwnerWalk()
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
    this.endOwnerWalk()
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
      if (!this.ownerWalk) bot.pathfinder.setGoal(null) // a walk to the owner's spot goes on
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
      this.endOwnerWalk()
      this.usePortal(null)
      bot.pathfinder.setGoal(null)
      this.report('cantSeeYou')
      return
    }
    if (location.dimension !== botDimension(bot)) {
      this.endOwnerWalk()
      this.followThroughPortal(location.dimension)
      return
    }
    this.usePortal(null)
    this.walkToSpot(location.position)
    this.report('walkingToYou')
  }

  // The owner far away, in sight or not: a walk to where they stand, kept while they stay within
  // REPLAN_DISTANCE of that spot. Following a far owner in sight with GoalFollow made pathfinder throw
  // the path away (goal_moved) every time they stepped 2 blocks: 60 blocks down in its mine, 123
  // blocks from the owner, the bot stood digging the same deepslate and stopping (Dec 4).
  walkToSpot (position) {
    const { bot } = this.ctx
    if (this.ownerWalk?.goal && bot.pathfinder.goal !== this.ownerWalk.goal) this.ownerWalk = null // got there
    if (this.ownerWalk && this.ownerWalk.target.distanceTo(position) <= REPLAN_DISTANCE) return // on its way there
    if (this.unreachableOwner && this.unreachableOwner.distanceTo(position) <= REPLAN_DISTANCE) return // gave up on that spot
    this.unreachableOwner = null
    this.walkToOwner(position)
  }

  // Where the server says the owner is, in the same world. It used to set a new goal on every locate
  // (5 s), which threw the path away and aborted any dig: 60 blocks down in its own mine the way up
  // took longer than that to find, and the bot stood digging and stopping for minutes (Nov 22). Now a
  // walk is planned once — the whole way first (src/longWalk.js) when the spot is loaded, else
  // pathfinder walks the best it can see — and only replaced when the owner moves REPLAN_DISTANCE away.
  walkToOwner (position) {
    const { bot } = this.ctx
    const id = ++this.ownerWalkId
    this.ownerWalk = { id, target: position.clone() }
    const goal = new goals.GoalNear(position.x, position.y, position.z, FOLLOW_DISTANCE)
    const loaded = Boolean(bot.blockAt?.(position.floored()))
    console.log(`Follow: walking to the owner at ${position.floored()} from ${bot.entity.position.floored()} (${loaded ? 'whole way first' : 'not loaded, pathfinder as it goes'})`)
    if (!loaded) { // not loaded yet: no whole way to find
      this.ownerWalk.goal = goal // over once pathfinder drops it (there, or replaced)
      bot.pathfinder.setGoal(goal)
      return
    }
    const current = () => this.ownerWalk?.id === id && !this.stopped
    walkFar(bot, goal, { stopped: () => !current(), label: 'Follow to the owner' }).then(reached => {
      if (!current()) return
      this.ownerWalk = null // the next locate walks on from here, to wherever the owner is then
      if (reached) {
        this.ownerWalkFailures = 0
        return
      }
      if (++this.ownerWalkFailures < OWNER_WALK_ATTEMPTS) return
      this.ownerWalkFailures = 0
      this.unreachableOwner = position.clone()
      console.log(`Follow: no way to the owner at ${position.floored()} from ${bot.entity.position.floored()}, waiting for them to move`)
      this.report(shutInWithoutPickaxe(bot) ? 'shutInNoPickaxe' : 'cantReach')
      this.ctx.stuckWatch?.noWay() // standing with no goal, the watch sees no stall: the escape ladder climbs on
    }).catch(err => console.log(`Follow: walking to the owner: ${err.message}`))
  }

  // The walk to the owner's last known spot is over: they are in sight, in another world, or gone.
  endOwnerWalk () {
    this.ownerWalk = null
    this.unreachableOwner = null
    this.ownerWalkFailures = 0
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
    this.portalReplanned = false
    this.walkToPortal(portal)
    if (seen) this.report('throughPortal')
    else this.report('toRememberedPortal', portal)
  }

  // The whole way found first, then walked in legs (src/longWalk.js): pathfinder alone restarted
  // its search every few seconds and never found the way up from under a portal (Nov 20). A way
  // that fails — none found, or a leg it can't walk — is tried once more, then given up.
  walkToPortal (portal) {
    const { bot } = this.ctx
    const walk = ++this.portalWalk
    const dimension = bot.game?.dimension // moved through: the walk is over
    const current = () => walk === this.portalWalk && this.portal === portal && !this.stopped && bot.game?.dimension === dimension
    this.portalBest = bot.entity.position.distanceTo(portal)
    this.portalBestAt = Date.now()
    this.planning = true
    walkFar(bot, new goals.GoalBlock(portal.x, portal.y, portal.z), {
      stopped: () => !current(),
      onPlanned: () => { if (current()) this.planning = false },
      label: 'Follow to the portal'
    }).then(reached => {
      if (!current()) return
      this.planning = false
      if (!reached) this.portalFailed(portal, 'no way found or a leg failed')
    }).catch(err => console.log(`Follow: walking to the portal: ${err.message}`))
  }

  // Not a block closer to the portal for NO_PROGRESS_MS (finding the way doesn't count): it plans
  // the path again from where it got to, and if that gets it nowhere either, gives up and says so.
  // It used to wait for good: on Nov 20 it stood for minutes in its own tunnel 30 blocks under the
  // portal, answering "Idę za tobą".
  checkPortalProgress () {
    const { bot } = this.ctx
    const now = Date.now()
    const distance = bot.entity.position.distanceTo(this.portal)
    if (this.planning || distance <= IN_PORTAL || distance <= this.portalBest - PROGRESS_BLOCKS) {
      this.portalBest = distance // in the portal it waits for the server, however long
      this.portalBestAt = now
      return
    }
    if (now - this.portalBestAt < NO_PROGRESS_MS) return
    this.portalFailed(this.portal, `no progress for ${NO_PROGRESS_MS / 1000} s`)
  }

  portalFailed (portal, why) {
    const { bot } = this.ctx
    const from = bot.entity.position.floored()
    if (!this.portalReplanned) {
      this.portalReplanned = true
      console.log(`Follow: ${why} towards the portal at ${portal} from ${from}, planning again (${this.describePathing()})`)
      bot.pathfinder.setGoal(null)
      this.walkToPortal(portal)
      return
    }
    console.log(`Follow: ${why} towards the portal at ${portal} from ${from}, giving up (${this.describePathing()})`)
    this.unreachablePortal = portal
    this.usePortal(null)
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
