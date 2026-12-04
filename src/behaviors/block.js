const { distanceTo } = require('../world/world')
const { serialized, shieldOf } = require('../items/equipment')
const { Behavior } = require('./behavior')

const RELEASE_RADIUS = 10 // the creeper walked off past where it counts (8): the shield goes down
const MAX_BLOCK_MS = 15000 // one that won't come: back to work, round it (src/tasks/creeperAvoidance.js standoff)
const AIM_HEIGHT = 0.9 // the middle of a creeper, where its blast starts

// Stands facing a creeper behind a raised shield until it has blown up, walked off, or time is up.
// In Java Edition a shield takes the whole of an explosion in front of the player
// (doc/research.md#shields). The shield goes into the off-hand first if it is only carried.
class Block extends Behavior {
  constructor (ctx, threat) {
    super(ctx)
    this.threat = threat
    this.ready = false // the shield is in the off-hand
    this.timedOut = false
  }

  start () {
    const { bot } = this.ctx
    const shield = this.threat ? shieldOf(bot) : null
    if (!shield) {
      this.done = true
      return
    }
    this.startedAt = Date.now()
    bot.pathfinder.setGoal(null)
    this.face()
    if (bot.inventory.slots[bot.getEquipmentDestSlot('off-hand')] === shield) return this.raise()
    serialized(bot, () => bot.equip(shield, 'off-hand'))
      .then(() => { if (!this.stopped) this.raise() })
      .catch(err => {
        console.log(`Taking the shield failed: ${err.message}`)
        this.done = true // the selector decides again
      })
  }

  update () {
    if (this.done) return
    const { bot } = this.ctx
    if (!this.threat.isValid || distanceTo(bot, this.threat) > RELEASE_RADIUS) {
      this.done = true
      return
    }
    if (Date.now() - this.startedAt > MAX_BLOCK_MS) {
      this.done = true
      this.timedOut = true
      return
    }
    this.face()
    // Changing what the main hand holds lowers the shield (mineflayer and the server both drop the use).
    if (this.ready && !bot.usingHeldItem) this.raise()
  }

  face () {
    const { bot } = this.ctx
    bot.lookAt(this.threat.position.offset(0, AIM_HEIGHT, 0), true)?.catch?.(() => {})
  }

  raise () {
    this.ready = true
    this.ctx.bot.activateItem(true)
  }

  stop () {
    super.stop()
    if (this.ready) this.ctx.bot.deactivateItem()
  }
}

module.exports = { Block, RELEASE_RADIUS, MAX_BLOCK_MS }
