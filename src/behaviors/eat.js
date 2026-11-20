const { bestFood } = require('../world')

// Stops, eats the best food in the inventory once, then finishes.
class Eat {
  constructor (ctx) {
    this.ctx = ctx
    this.done = false
    this.stopped = false
  }

  start () {
    const { bot } = this.ctx
    const food = bestFood(bot)
    if (!food) {
      this.done = true
      return
    }
    bot.pathfinder.setGoal(null)
    bot.equip(food, 'hand')
      .then(() => { if (!this.stopped) return bot.consume() })
      // the selector decides again next tick. Interrupted is fine; anything else is logged: on Nov 20
      // the bot "ate" seven times on magma and its food bar never rose, with nothing in the logs.
      .catch(err => { if (!this.stopped) console.log(`Eating ${food.name} failed: ${err.message}`) })
      .finally(() => { this.done = true })
  }

  stop () {
    this.stopped = true
    this.ctx.bot.deactivateItem()
  }
}

module.exports = { Eat }
