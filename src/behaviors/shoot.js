const { distanceTo } = require('../world')

const MAX_RANGE = 40
const DRAW_MS = 1100 // a full draw: arrows fly fastest and straightest
const TIMEOUT_MS = 30000
const ARROW_SPEED = 3 // blocks per tick at full draw
const GRAVITY = 0.05 // blocks per tick², arrows
const TARGET_HEIGHT = 0.9 // aim at the middle of a mob, not its feet

// "Strzelaj z łuku": shoots arrows at a mob — the one named or the nearest hostile one (chosen by
// the task manager) — from where it stands, raising the bow for distance, until the mob is dead,
// out of range, or the arrows are gone. Needs a bow and arrows.
class Shoot {
  constructor (ctx, target) {
    this.ctx = ctx
    this.target = target
    this.done = false
    this.stopped = false
  }

  start () {
    this.run()
      .catch(err => console.log(`Shooting failed: ${err.message}`))
      .finally(() => {
        this.ctx.bot.deactivateItem?.()
        this.done = true
      })
  }

  async run () {
    const { bot, say } = this.ctx
    const bow = bot.inventory.items().find(item => item.name === 'bow' || item.name === 'crossbow')
    if (!bow) return say('noBow')
    if (!hasArrows(bot)) return say('noArrows')
    if (!this.target) return say('noEnemies')
    await bot.equip(bow, 'hand')
    const until = Date.now() + TIMEOUT_MS
    while (!this.stopped && this.target.isValid && Date.now() < until && distanceTo(bot, this.target) <= MAX_RANGE) {
      if (!hasArrows(bot)) return say('noArrows')
      bot.activateItem()
      await wait(DRAW_MS)
      if (this.stopped || !this.target.isValid) break
      await this.aim()
      bot.deactivateItem()
      await wait(100)
    }
  }

  async aim () {
    const { bot } = this.ctx
    const from = bot.entity.position.offset(0, bot.entity.height ?? 1.62, 0)
    const to = this.target.position.offset(0, TARGET_HEIGHT, 0)
    const dx = to.x - from.x
    const dz = to.z - from.z
    const yaw = Math.atan2(-dx, -dz)
    await bot.look(yaw, bowPitch(Math.hypot(dx, dz), to.y - from.y), true)
  }

  stop () {
    this.stopped = true
    this.ctx.bot.deactivateItem?.()
  }
}

// The pitch (radians, up positive) that drops an arrow onto a point `distance` away and `rise`
// higher: the flatter of the two ballistic solutions; straight at it when out of reach.
function bowPitch (distance, rise) {
  const v2 = ARROW_SPEED * ARROW_SPEED
  const root = v2 * v2 - GRAVITY * (GRAVITY * distance * distance + 2 * rise * v2)
  if (distance === 0) return rise >= 0 ? Math.PI / 2 : -Math.PI / 2
  if (root < 0) return Math.atan2(rise, distance)
  return Math.atan((v2 - Math.sqrt(root)) / (GRAVITY * distance))
}

function hasArrows (bot) {
  return bot.inventory.items().some(item => item.name.endsWith('arrow'))
}

function wait (ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

module.exports = { Shoot, bowPitch }
