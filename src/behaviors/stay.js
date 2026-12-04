const { Behavior } = require('./behavior')

// Stands still. Reflexes (eating, defending, fleeing) still apply.
class Stay extends Behavior {
  start () {
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

module.exports = { Stay }
