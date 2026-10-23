// Stands still. Reflexes (eating, defending, fleeing) still apply.
class Stay {
  constructor (ctx) {
    this.ctx = ctx
    this.done = false
  }

  start () {
    this.ctx.bot.pathfinder.setGoal(null)
  }

  stop () {}
}

module.exports = { Stay }
