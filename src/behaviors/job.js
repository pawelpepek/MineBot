const { goals } = require('mineflayer-pathfinder')

// The common shape of a behavior that does one piece of work and finishes: start() runs the async
// run() of the subclass, logs what went wrong, and sets `done`; stop() sets `stopped`, which run()
// checks between its steps, and lets go of the pathfinder goal.
class Job {
  constructor (ctx, params = {}) {
    this.ctx = ctx
    this.params = params
    this.done = false
    this.stopped = false
  }

  start () {
    this.run()
      .catch(err => {
        console.log(`${this.constructor.name} failed: ${err.message}`)
        if (!this.stopped && this.failedMessage) this.ctx.say(this.failedMessage)
      })
      .finally(() => {
        this.cleanUp()
        this.done = true
      })
  }

  async run () {}

  cleanUp () {}

  // Walks within `range` of a position; false (after saying so, when `cantReach` is given) if it can't.
  async walkTo (position, range = 2, cantReach = null) {
    try {
      await this.ctx.bot.pathfinder.goto(new goals.GoalNear(position.x, position.y, position.z, range))
      return !this.stopped
    } catch (err) {
      if (!this.stopped) {
        console.log(`${this.constructor.name}: walking: ${err.message}`)
        if (cantReach) this.ctx.say(cantReach)
      }
      return false
    }
  }

  stop () {
    this.stopped = true
    this.cleanUp()
    this.ctx.bot.pathfinder?.setGoal(null)
  }
}

module.exports = { Job }
