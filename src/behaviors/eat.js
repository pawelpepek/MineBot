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
      .catch(() => {}) // interrupted, or the food was gone — the selector decides again next tick
      .finally(() => { this.done = true })
  }

  stop () {
    this.stopped = true
    this.ctx.bot.deactivateItem()
  }
}

module.exports = { Eat }
