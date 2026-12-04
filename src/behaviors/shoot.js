const { distanceTo } = require('../world/world')
const { Job } = require('./job')
const { rangedWeapon, shootOnce } = require('../items/archery')

const MAX_RANGE = 40
const TIMEOUT_MS = 30000

// "Strzelaj z łuku": shoots arrows at a mob — the one named or the nearest hostile one (chosen by
// the task manager) — from where it stands, with a bow or a crossbow (src/items/archery.js), until the
// mob is dead, out of range, or the arrows are gone.
class Shoot extends Job {
  constructor (ctx, target) {
    super(ctx)
    this.target = target
  }

  async run () {
    const { bot, say } = this.ctx
    const has = name => bot.inventory.items().some(item => item.name === name)
    if (!has('bow') && !has('crossbow')) return say('noBow')
    if (!rangedWeapon(bot)) return say('noArrows')
    if (!this.target) return say('noEnemies')
    const until = Date.now() + TIMEOUT_MS
    const stopped = () => this.stopped || !this.target.isValid
    while (!stopped() && Date.now() < until && distanceTo(bot, this.target) <= MAX_RANGE) {
      const weapon = rangedWeapon(bot)
      if (!weapon) return say('noArrows')
      await shootOnce(bot, this.target, weapon, stopped)
    }
  }

  cleanUp () {
    this.ctx.bot.deactivateItem?.()
  }
}

module.exports = { Shoot }
