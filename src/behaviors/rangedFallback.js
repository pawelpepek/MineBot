const { rangedWeapon, shootOnce } = require('../items/archery')

const MELEE_REACH = 3.5 // mineflayer-pvp swings at a mob this close
const STUCK_MS = 3000 // this long without getting closer: the bot won't get to the mob soon
const PROGRESS = 1 // blocks closer than its closest yet that count as getting there
const LOST_SIGHT_MS = 2000 // a mob shot at that is out of sight this long is gone after on foot

// The part of a fight (src/behaviors/attack.js) that takes out a bow or crossbow when the bot
// can't get to the mob: it stands on a ledge, across water or a ravine, behind a fence, or
// pathfinder is still looking for a way (up to 20 s, thinkTimeout). After STUCK_MS without coming
// any closer, with arrows and the mob in sight, the chase is let go of and the bot shoots from
// where it stands. Back to the sword when the mob comes within reach, goes out of sight, or the
// arrows run out; getting stuck again (another STUCK_MS) brings the bow out again.
// hooks: canShoot() — a weapon with arrows and the mob in sight; inSight(); holdStill() — the chase
// stopped; toMelee() — chasing and hitting again. now: the clock, for tests.
class RangedFallback {
  constructor (ctx, target, hooks, now = Date.now) {
    this.ctx = ctx
    this.target = target
    this.hooks = hooks
    this.now = now
    this.shooting = false
    this.closest = Infinity
    this.closestAt = now()
    this.unseenSince = null
    this.announced = false
  }

  // Every tick of the fight, with how far the mob is.
  update (distance) {
    if (this.shooting) return this.whileShooting(distance)
    const now = this.now()
    if (distance <= MELEE_REACH || distance < this.closest - PROGRESS) {
      this.closest = distance
      this.closestAt = now
      return
    }
    if (now - this.closestAt >= STUCK_MS && this.hooks.canShoot()) this.startShooting()
  }

  whileShooting (distance) {
    if (distance <= MELEE_REACH) return this.toMelee() // it came down to the bot
    if (this.hooks.inSight()) {
      this.unseenSince = null
      return
    }
    this.unseenSince ??= this.now()
    if (this.now() - this.unseenSince >= LOST_SIGHT_MS) this.toMelee()
  }

  startShooting () {
    this.shooting = true
    this.unseenSince = null
    this.hooks.holdStill()
    if (!this.announced) {
      this.announced = true
      this.ctx.say('shootingInstead', rangedWeapon(this.ctx.bot)?.name === 'crossbow' ? 'kuszy' : 'łuku')
    }
    this.volley()
  }

  async volley () {
    const { bot } = this.ctx
    const stopped = () => !this.shooting || !this.target.isValid
    try {
      while (!stopped()) {
        const weapon = rangedWeapon(bot)
        if (!weapon) break
        await shootOnce(bot, this.target, weapon, stopped)
      }
    } catch (err) {
      console.log(`Shooting in a fight failed: ${err.message}`)
    }
    if (!stopped()) this.toMelee() // out of arrows: on foot again
  }

  toMelee () {
    this.letGo()
    this.closest = Infinity
    this.closestAt = this.now()
    this.hooks.toMelee()
  }

  // The bow let go of now, not at the end of a draw the next behavior may be eating by then.
  letGo () {
    if (!this.shooting) return
    this.shooting = false
    this.ctx.bot.deactivateItem()
  }

  stop () {
    this.letGo()
  }
}

module.exports = { RangedFallback, MELEE_REACH, STUCK_MS, LOST_SIGHT_MS }
