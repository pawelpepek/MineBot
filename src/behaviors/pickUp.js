const { goals } = require('mineflayer-pathfinder')
const { Behavior } = require('./behavior')

const PICKUP_RANGE = 1
const GIVE_UP_MS = 15000

// Walks onto an item lying on the ground; the game picks it up on contact
// (player-thrown items only after a 2 s pickup delay, so the bot may wait on top of it).
class PickUp extends Behavior {
  constructor (ctx, item) {
    super(ctx)
    this.item = item
    this.onCollect = (collector, collected) => {
      if (collector !== ctx.bot.entity || collected !== this.item) return
      ctx.say('thanks')
      this.done = true
    }
  }

  start () {
    const { bot } = this.ctx
    if (!this.item) {
      this.done = true
      return
    }
    this.startedAt = Date.now()
    bot.on('playerCollect', this.onCollect)
    bot.pathfinder.setGoal(new goals.GoalFollow(this.item, PICKUP_RANGE), true)
  }

  update () {
    if (this.done) return
    // Gone without us collecting it: someone else took it, or it despawned.
    if (!this.item.isValid || Date.now() - this.startedAt > GIVE_UP_MS) this.done = true
  }

  stop () {
    super.stop()
    const { bot } = this.ctx
    bot.removeListener('playerCollect', this.onCollect)
    bot.pathfinder.setGoal(null)
  }
}

module.exports = { PickUp }
