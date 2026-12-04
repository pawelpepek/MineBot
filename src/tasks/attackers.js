const world = require('../world/world')
const { SAFE_DISTANCE } = require('../behaviors/flee')

const MEMORY_MS = 10000 // a mob that hurt the bot this recently still counts
// Further away it isn't the bot's problem: a skeleton shoots from up to 15 blocks, and the bot
// runs from a mob until it is SAFE_DISTANCE away — a threat beyond that would be fled from again
// at once, every tick.
const RADIUS = SAFE_DISTANCE

// Hostile mobs that hurt the bot lately. A mob counts as a threat near the bot only within
// THREAT_RADIUS_BOT (8 blocks) and in sight; a skeleton shooting from 12 blocks, or from a ledge
// round a corner, hurt the bot while it did nothing (Nov 20). One that hit it counts anyway, out
// to RADIUS, for MEMORY_MS after its last hit. The rules then pick what to do about it as for any
// threat near the bot (src/tasks/selector.js): fight it — with a bow when it can't be reached —
// or run.
class Attackers {
  constructor (now = Date.now) {
    this.now = now
    this.hits = new Map() // entity id → when it last hurt the bot
  }

  // bot 'entityHurt' (entity, source): source is who caused it — for an arrow, the archer.
  noteHurt (bot, entity, source) {
    if (entity !== bot.entity || !source || !world.isHostile(source)) return
    this.hits.set(source.id, this.now())
  }

  // Whether this mob hurt the bot lately and is still within RADIUS.
  counts (bot, entity) {
    const at = this.hits.get(entity.id)
    return at !== undefined && this.now() - at <= MEMORY_MS && world.distanceTo(bot, entity) <= RADIUS
  }

  // The nearest mob that hurt the bot lately and is still within RADIUS, or null.
  nearest (bot) {
    const now = this.now()
    let best = null
    for (const [id, at] of this.hits) {
      const entity = bot.entities[id]
      if (now - at > MEMORY_MS || !entity || entity.isValid === false) {
        this.hits.delete(id)
        continue
      }
      const distance = world.distanceTo(bot, entity)
      if (distance <= RADIUS && (!best || distance < world.distanceTo(bot, best))) best = entity
    }
    return best
  }

  reset () {
    this.hits.clear()
  }
}

module.exports = { Attackers, MEMORY_MS, RADIUS }
