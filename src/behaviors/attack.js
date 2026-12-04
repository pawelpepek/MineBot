const { goals } = require('mineflayer-pathfinder')
const world = require('../world/world')
const { equipBestWeapon } = require('../items/equipment')
const { rangedWeapon } = require('../items/archery')
const { RangedFallback } = require('./rangedFallback')
const { Behavior } = require('./behavior')

const MAX_CHASE_DISTANCE = 24
const PICKUP_MS = 3000 // walking onto the spot where a hunted animal fell, for what it dropped

// Fights one entity with mineflayer-pvp until it dies, escapes or the behavior is stopped.
// pickUpDrops (hunting): when the target dies, the bot walks onto the spot where it fell, so the
// meat it dropped ends up in its inventory instead of lying there.
// noTarget: why it counts as failed when there is nothing to fight (read by a plan's repair).
// A hostile mob the bot can't get to soon (on a ledge, across water, while pathfinder still
// thinks) is shot at instead, with a bow or crossbow it carries (src/behaviors/rangedFallback.js).
class Attack extends Behavior {
  constructor (ctx, target, { pickUpDrops = false, noTarget = null } = {}) {
    super(ctx)
    this.target = target
    this.pickUpDrops = pickUpDrops
    if (!target && noTarget) this.failed = noTarget
    this.lastPosition = target?.position.clone() ?? null
    this.pickingUntil = null
    this.onStopped = () => this.finish()
    // animals are hunted on foot: an arrow over a fence leaves the meat where the bot can't get it
    this.ranged = target && (world.isHostile(target) || world.isExplosive(target))
      ? new RangedFallback(ctx, target, {
        canShoot: () => this.canShoot(),
        inSight: () => world.inSight(ctx.bot, target),
        holdStill: () => this.holdStill(),
        toMelee: () => this.melee()
      })
      : null
  }

  // The mob it fights (null: nothing to fight). The task manager reads it: a behavior with an
  // opponent is a fight, and a commanded one keeps the reflexes from picking another (state.fighting).
  get opponent () {
    return this.target
  }

  start () {
    if (!this.target) {
      this.done = true
      return
    }
    this.melee()
  }

  // Chasing and hitting, with the best sword in hand; the chase starts meanwhile, the first swing
  // is a moment off anyway.
  melee () {
    const { bot } = this.ctx
    bot.removeListener('stoppedAttacking', this.onStopped)
    bot.on('stoppedAttacking', this.onStopped)
    equipBestWeapon(bot).catch(err => console.log(`Taking a weapon failed: ${err.message}`))
    bot.pvp.attack(this.target)
  }

  // The chase let go of, for shooting from where it stands.
  holdStill () {
    const { bot } = this.ctx
    bot.removeListener('stoppedAttacking', this.onStopped) // forceStop() says so too
    bot.pvp.forceStop()
    clearPendingStop(bot)
  }

  canShoot () {
    const { bot } = this.ctx
    return rangedWeapon(bot) !== null && world.inSight(bot, this.target)
  }

  update () {
    if (this.done) return
    if (this.pickingUntil) {
      if (Date.now() > this.pickingUntil) this.done = true
      return
    }
    if (!this.target.isValid) return this.finish()
    this.lastPosition = this.target.position.clone()
    const distance = world.distanceTo(this.ctx.bot, this.target)
    if (distance > MAX_CHASE_DISTANCE) {
      this.ranged?.stop()
      this.done = true
      return
    }
    this.ranged?.update(distance)
  }

  finish () {
    if (this.done || this.pickingUntil) return
    this.ranged?.stop()
    if (!this.pickUpDrops || this.target.isValid) {
      this.done = true
      return
    }
    const { x, y, z } = this.lastPosition
    this.pickingUntil = Date.now() + PICKUP_MS
    clearPendingStop(this.ctx.bot) // or the walk to the drops is cancelled the moment it is set
    this.ctx.bot.pathfinder.setGoal(new goals.GoalNear(x, y, z, 0))
  }

  stop () {
    super.stop()
    const { bot } = this.ctx
    this.ranged?.stop()
    bot.removeListener('stoppedAttacking', this.onStopped)
    bot.pvp.forceStop()
    clearPendingStop(bot) // also lets go of the walk to the drops
  }
}

// When its target dies or gets away, mineflayer-pvp calls pathfinder.stop(), which only raises a flag
// that the next node reached or the next setGoal() acts on; then pvp has no target, so forceStop()
// does nothing. Standing still after the kill, the flag stayed up and the next behavior's first goal
// was dropped: "Już idę!" and at once "Nie mogę do ciebie dojść." (Nov 20) — goto() rejects on the
// path_stop — and a Follow goal is quietly reset to none. A goal of none takes the flag down here.
function clearPendingStop (bot) {
  bot.pathfinder.setGoal(null)
}

module.exports = { Attack }
