const { goals } = require('mineflayer-pathfinder')
const { distanceTo } = require('../world')

const SAFE_DISTANCE = 16
const MAX_FLEE_MS = 15000
const REPLAN_BLOCKS = 2 // the threat moved this far since the path was planned: plan again from where it is

// Away from an entity, wherever it is now. Flee used GoalInvert(GoalFollow(threat, 16)), but
// GoalFollow only notices its entity moved once it is 16 blocks from where it stood at the start:
// the bot ran to 16 blocks from where a creeper had been, stopped there, and the creeper walked up
// and blew it up (Oct 31). This one re-plans whenever the threat has moved REPLAN_BLOCKS.
class GoalAway extends goals.Goal {
  constructor (entity, distance) {
    super()
    this.entity = entity
    this.distanceSq = distance * distance
    this.mark()
  }

  mark () {
    const { x, y, z } = this.entity.position.floored()
    Object.assign(this, { x, y, z })
  }

  // Further from the threat is better (as GoalInvert of GoalFollow's heuristic).
  heuristic (node) {
    return -(Math.hypot(node.x - this.x, node.z - this.z) + Math.abs(node.y - this.y))
  }

  isEnd (node) {
    const dx = node.x - this.x
    const dy = node.y - this.y
    const dz = node.z - this.z
    return dx * dx + dy * dy + dz * dz > this.distanceSq
  }

  hasChanged () {
    if (this.entity.position.floored().distanceTo({ x: this.x, y: this.y, z: this.z }) < REPLAN_BLOCKS) return false
    this.mark()
    return true
  }

  isValid () {
    return this.entity != null
  }
}

// Runs away from one entity until it is far enough, gone, or time is up.
class Flee {
  constructor (ctx, threat) {
    this.ctx = ctx
    this.threat = threat
    this.done = false
  }

  start () {
    if (!this.threat) {
      this.done = true
      return
    }
    this.startedAt = Date.now()
    const { bot, movements } = this.ctx
    if (movements.flee) bot.pathfinder.setMovements(movements.flee)
    bot.pathfinder.setGoal(new GoalAway(this.threat, SAFE_DISTANCE), true)
  }

  update () {
    if (this.done) return
    if (!this.threat.isValid ||
        distanceTo(this.ctx.bot, this.threat) > SAFE_DISTANCE ||
        Date.now() - this.startedAt > MAX_FLEE_MS) {
      this.done = true
    }
  }

  stop () {
    const { bot, movements } = this.ctx
    bot.pathfinder.setGoal(null)
    if (this.startedAt && movements.companion) bot.pathfinder.setMovements(movements.companion)
  }
}

module.exports = { Flee, GoalAway, SAFE_DISTANCE }
