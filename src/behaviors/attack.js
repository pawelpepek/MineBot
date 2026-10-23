const { distanceTo } = require('../world')

const MAX_CHASE_DISTANCE = 24

// Fights one entity with mineflayer-pvp until it dies, escapes or the behavior is stopped.
class Attack {
  constructor (ctx, target) {
    this.ctx = ctx
    this.target = target
    this.done = false
    this.onStopped = () => { this.done = true }
  }

  start () {
    const { bot } = this.ctx
    if (!this.target) {
      this.done = true
      return
    }
    bot.on('stoppedAttacking', this.onStopped)
    bot.pvp.attack(this.target)
  }

  update () {
    if (this.done) return
    if (!this.target.isValid || distanceTo(this.ctx.bot, this.target) > MAX_CHASE_DISTANCE) this.done = true
  }

  stop () {
    const { bot } = this.ctx
    bot.removeListener('stoppedAttacking', this.onStopped)
    bot.pvp.forceStop()
  }
}

module.exports = { Attack }
