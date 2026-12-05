const { goals } = require('mineflayer-pathfinder')
const { ownerEntity } = require('../world/world')
const { locateOwner, botDimension } = require('../movement/ownerLocator')
const { PortalFollow } = require('./portalFollow')
const { walkFar, climbFirst } = require('../movement/longWalk')
const { shutInWithoutPickaxe } = require('../items/pickaxe')
const { Behavior } = require('./behavior')

const FOLLOW_DISTANCE = 2
const LOCATE_EVERY_MS = 5000
const REPLAN_DISTANCE = 32 // the owner out of sight moved this far from where it walks: walks to them anew
const OWNER_WALK_ATTEMPTS = 2 // walks to the owner that failed in a row before it says it can't get there
const FOLLOW_NEAR = 16 // the owner in sight this close: followed step by step (GoalFollow)
const FOLLOW_FAR = 24 // further than this: walked to where they stand, like an owner out of sight

// Walks after the owner. When the owner is out of sight, it asks the server where they are
// and walks there — however far — until it can see them again. An owner who went through a nether
// portal is followed through it (src/behaviors/portalFollow.js).
class Follow extends Behavior {
  constructor (ctx) {
    super(ctx)
    this.targetId = null
    this.lost = false
    this.locating = false
    this.lastLocate = 0
    this.reported = null // last thing said about the search, so it isn't repeated every locate
    this.lastSeen = null // where the owner last stood in sight: a portal there is the one they took
    this.portal = new PortalFollow(ctx, { report: (key, ...args) => this.report(key, ...args), stopped: () => this.stopped })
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
    this.portal.reset() // the owner came for a portal it gave up on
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
    this.portal.reset()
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
      this.portal.end()
      bot.pathfinder.setGoal(null)
      this.report('cantSeeYou')
      return
    }
    if (location.dimension !== botDimension(bot)) {
      this.endOwnerWalk()
      this.portal.follow(location.dimension, this.lastSeen)
      return
    }
    this.portal.end()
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
  // walk is planned once — the whole way first (src/movement/longWalk.js) when the spot is loaded, else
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
    const walk = { stopped: () => !current(), label: 'Follow to the owner' }
    // out of a deep mine: up to the owner's height first (longWalk.js climbFirst), then across
    climbFirst(bot, position.y, walk).then(up => up && walkFar(bot, goal, walk)).then(reached => {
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

  // Says how the search goes only when that changes: an owner who logged off would otherwise
  // get "Nie widzę cię." in chat on every locate.
  report (key, ...args) {
    if (this.reported === key) return
    this.reported = key
    this.ctx.say(key, ...args)
  }

  stop () {
    super.stop()
    this.portal.end()
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

module.exports = { Follow }
