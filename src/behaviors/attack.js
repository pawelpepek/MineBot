const { goals } = require('mineflayer-pathfinder')
const { distanceTo } = require('../world')
const { equipBestWeapon } = require('../equipment')

const MAX_CHASE_DISTANCE = 24
const PICKUP_MS = 3000 // walking onto the spot where a hunted animal fell, for what it dropped

// Fights one entity with mineflayer-pvp until it dies, escapes or the behavior is stopped.
// pickUpDrops (hunting): when the target dies, the bot walks onto the spot where it fell, so the
// meat it dropped ends up in its inventory instead of lying there.
// noTarget: why it counts as failed when there is nothing to fight (read by a plan's repair).
class Attack {
  constructor (ctx, target, { pickUpDrops = false, noTarget = null } = {}) {
    this.ctx = ctx
    this.target = target
    this.pickUpDrops = pickUpDrops
    if (!target && noTarget) this.failed = noTarget
    this.lastPosition = target?.position.clone() ?? null
    this.pickingUntil = null
    this.done = false
    this.onStopped = () => this.finish()
  }

  start () {
    const { bot } = this.ctx
    if (!this.target) {
      this.done = true
      return
    }
    bot.on('stoppedAttacking', this.onStopped)
    // The best sword into the hand first; the chase starts meanwhile, the first swing is a moment off anyway.
    equipBestWeapon(bot).catch(err => console.log(`Taking a weapon failed: ${err.message}`))
    bot.pvp.attack(this.target)
  }

  update () {
    if (this.done) return
    if (this.pickingUntil) {
      if (Date.now() > this.pickingUntil) this.done = true
      return
    }
    if (!this.target.isValid) return this.finish()
    this.lastPosition = this.target.position.clone()
    if (distanceTo(this.ctx.bot, this.target) > MAX_CHASE_DISTANCE) this.done = true
  }

  finish () {
    if (this.done || this.pickingUntil) return
    if (!this.pickUpDrops || this.target.isValid) {
      this.done = true
      return
    }
    const { x, y, z } = this.lastPosition
    this.pickingUntil = Date.now() + PICKUP_MS
    this.ctx.bot.pathfinder.setGoal(new goals.GoalNear(x, y, z, 0))
  }

  stop () {
    const { bot } = this.ctx
    bot.removeListener('stoppedAttacking', this.onStopped)
    bot.pvp.forceStop()
    if (this.pickingUntil) bot.pathfinder.setGoal(null)
  }
}

module.exports = { Attack }
