const { bestFood } = require('../world/world')
const { Job } = require('./job')

// Stops, eats the best food in the inventory once, then finishes.
class Eat extends Job {
  async run () {
    const { bot } = this.ctx
    const food = bestFood(bot)
    if (!food) return
    bot.pathfinder.setGoal(null)
    try {
      await bot.equip(food, 'hand')
      if (!this.stopped) await bot.consume()
    } catch (err) {
      // the selector decides again next tick. Interrupted is fine; anything else is logged: on Nov 20
      // the bot "ate" seven times on magma and its food bar never rose, with nothing in the logs.
      if (!this.stopped) console.log(`Eating ${food.name} failed: ${err.message}`)
    }
  }

  stop () {
    super.stop()
    this.ctx.bot.deactivateItem()
  }
}

module.exports = { Eat }
