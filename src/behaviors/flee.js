const { goals } = require('mineflayer-pathfinder')
const { distanceTo } = require('../world')

const SAFE_DISTANCE = 16
const MAX_FLEE_MS = 15000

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
    const away = new goals.GoalInvert(new goals.GoalFollow(this.threat, SAFE_DISTANCE))
    this.ctx.bot.pathfinder.setGoal(away, true)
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
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

module.exports = { Flee, SAFE_DISTANCE }
