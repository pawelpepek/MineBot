const { goals } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')
const { ownerEntity, distanceTo } = require('../world')
const { locateOwner, botDimension } = require('../ownerLocator')
const { reachableHome, homeKey, goalAt, ARRIVE_DISTANCE } = require('./goHome')

const WAIT_DISTANCE = 10 // the owner is further behind than this: stop and wait
const CATCH_UP_DISTANCE = 24 // …or further than this, or out of sight: walk back to them
const RESUME_DISTANCE = 6 // set off for home again once the owner is this close
const CATCH_UP_RANGE = 4 // how close it comes while catching up (less than RESUME_DISTANCE)
const LOCATE_EVERY_MS = 5000

const LEADING = 'leading'
const WAITING = 'waiting'
const CATCHING_UP = 'catchingUp'
const SEARCHING = 'searching' // owner out of sight: asking the server where they are

// "Prowadź do domu": walks to the home with the owner behind it. When they fall behind it stops
// and waits; when they are far off (or out of sight, then it asks the server where they are) it
// walks back to them, and only then goes on. Once at home it just finishes — the owner is
// arriving, and the base mode (following) goes on. params.home: the home's number; none is home 1.
class LeadHome {
  constructor (ctx, params = {}) {
    this.ctx = ctx
    this.number = params.home ?? 1
    this.homeKey = homeKey(this.number)
    this.done = false
    this.stopped = false
    this.mode = null
    this.home = null
    this.locating = false
    this.lastLocate = 0
    this.reported = null // last thing said about the search, so it isn't repeated every locate
    this.onPath = ({ status }) => {
      if (status === 'noPath' && this.mode === LEADING) this.fail()
    }
  }

  start () {
    const { bot, say } = this.ctx
    this.home = reachableHome(this.ctx, this.number)
    if (!this.home) {
      this.done = true
      return
    }
    bot.on('path_update', this.onPath)
    say('leadingHome', this.number)
    this.update()
  }

  update () {
    if (this.done) return
    const { bot, owner } = this.ctx
    const { x, y, z } = this.home.position
    if (bot.entity.position.distanceTo(new Vec3(x + 0.5, y, z + 0.5)) <= ARRIVE_DISTANCE + 1) {
      this.ctx.say('homeReached', this.number)
      this.arrivedHome = true // then it puts its things into the chest by the home
      this.done = true
      return
    }
    const entity = ownerEntity(bot, owner)
    if (!entity) return this.whileLost()
    this.setMode(this.modeFor(distanceTo(bot, entity)), entity)
  }

  // Hysteresis: it waits from WAIT_DISTANCE on but sets off only at RESUME_DISTANCE, so an owner
  // hovering around one distance doesn't make it stop and go every few ticks.
  modeFor (distance) {
    if (distance > CATCH_UP_DISTANCE) return CATCHING_UP
    if (this.mode === CATCHING_UP || this.mode === WAITING || this.mode === SEARCHING) {
      if (distance <= RESUME_DISTANCE) return LEADING
      return this.mode === SEARCHING ? CATCHING_UP : this.mode
    }
    return distance > WAIT_DISTANCE ? WAITING : LEADING
  }

  setMode (mode, entity) {
    if (mode === this.mode) return
    const { bot, say } = this.ctx
    this.mode = mode
    this.reported = null
    if (mode === LEADING) {
      bot.pathfinder.setGoal(goalAt(this.home.position))
    } else if (mode === WAITING) {
      bot.pathfinder.setGoal(null)
      say('waitingForYou')
    } else {
      bot.pathfinder.setGoal(new goals.GoalFollow(entity, CATCH_UP_RANGE), true)
      say('walkingToYou')
    }
  }

  whileLost () {
    const { bot, owner } = this.ctx
    if (this.mode !== SEARCHING) {
      this.mode = SEARCHING
      this.lastLocate = 0
      this.reported = null
      bot.pathfinder.setGoal(null)
    }
    if (this.locating || Date.now() - this.lastLocate < LOCATE_EVERY_MS) return
    this.locating = true
    this.lastLocate = Date.now()
    locateOwner(bot, owner)
      .then(location => { if (!this.stopped && !this.done && this.mode === SEARCHING) this.walkTowards(location) })
      .finally(() => { this.locating = false })
  }

  walkTowards (location) {
    const { bot } = this.ctx
    if (!location) {
      bot.pathfinder.setGoal(null)
      return this.report('cantSeeYou')
    }
    if (location.dimension !== botDimension(bot)) {
      bot.pathfinder.setGoal(null)
      return this.report('otherDimension')
    }
    const { x, y, z } = location.position
    bot.pathfinder.setGoal(new goals.GoalNear(x, y, z, CATCH_UP_RANGE))
    this.report('walkingToYou')
  }

  report (key) {
    if (this.reported === key) return
    this.reported = key
    this.ctx.say(key)
  }

  fail () {
    this.ctx.say('cantReachHome', this.number)
    this.done = true
  }

  stop () {
    this.stopped = true
    this.ctx.bot.removeListener('path_update', this.onPath)
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

module.exports = { LeadHome, WAIT_DISTANCE, CATCH_UP_DISTANCE, RESUME_DISTANCE }
