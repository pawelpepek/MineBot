const world = require('../world/world')
const { pickThreat, THREAT_RADIUS_BOT, GUARD_RADIUS } = require('./selector')
const { SAFE_DISTANCE } = require('../behaviors/flee')
const { CREEPER_RADIUS } = require('./creeperAvoidance')
const { combatGear, shieldOf } = require('../items/equipment')

const THREAT_RADIUS_OWNER = 10
const THREAT_CLOSE = 4
const UNSEEN_RADIUS = 4 // behind blocks, a mob counts only this close (src/world/world.js inSight)

// What the rules see of the world: the bot's health and gear, and the mobs that count — near enough,
// in sight, not shut out by a closed house — as the parts of selectBehavior's state that come from
// the world (src/tasks/selector.js). What the bot is doing (the task, the base mode, a fight in
// progress) is the task manager's; sense() is told what the running reflex is about.
// creepers: the creeper avoidance (src/tasks/creeperAvoidance.js) — each creeper's radius;
// attackers: mobs that hurt the bot lately from further off (src/tasks/attackers.js);
// shelter: a closed home the bot or the owner is shut in (src/world/shelter.js).
class Perception {
  constructor (ctx, { creepers, attackers, shelter }) {
    this.ctx = ctx
    this.creepers = creepers
    this.attackers = attackers
    this.shelter = shelter
  }

  // A mob within the radius counts if the bot can see it (or it is right next to it) and no closed
  // house is between them. Distance first: the sight check casts rays, and nearestEntity asks about
  // every entity. Shut in a closed home, mobs outside it can't get to the bot — checked last, as it
  // looks round the house.
  reaches (e, radius) {
    const distance = world.distanceTo(this.ctx.bot, e)
    return distance <= radius && (distance <= UNSEEN_RADIUS || world.inSight(this.ctx.bot, e)) && !this.shelter.shutOut(e)
  }

  // Where the rules count a dangerous mob, as sense() does: 'bot' — a danger or threat to the bot
  // itself; 'owner' — a hostile only near an owner the bot is close enough to help; null — too far,
  // out of sight or shut out, so the rules ignore it. The shadow Basal gets the same list: given every
  // mob within 16 blocks, it fled or fought in 774 situations where the rules carried on
  // (doc/basal-experiments.md#situations).
  whereMob (e) {
    const { bot, owner } = this.ctx
    if (world.isAvoided(e)) return world.distanceTo(bot, e) <= SAFE_DISTANCE && !this.shelter.shutOut(e) ? 'bot' : null
    if (world.isExplosive(e) && this.reaches(e, this.creepers.radiusFor(e))) return 'bot'
    if (!world.isHostile(e)) return null
    if (this.reaches(e, THREAT_RADIUS_BOT) || this.attackers.counts(bot, e)) return 'bot'
    const ownerEntity = world.ownerEntity(bot, owner)
    if (!ownerEntity || world.distanceTo(bot, ownerEntity) > GUARD_RADIUS) return null
    if (e.position.distanceTo(ownerEntity.position) > THREAT_RADIUS_OWNER) return null
    return this.shelter.shutOut(e) && this.shelter.inside(ownerEntity) ? null : 'owner'
  }

  // defending: the mob the bot is fighting off on its own, if it is; escaping: the danger it is
  // running from or blocking. Both stay in the picture while that goes on, wherever the mob is.
  sense ({ defending = null, escaping = null } = {}) {
    const { bot, owner } = this.ctx
    const ownerEntity = world.ownerEntity(bot, owner)
    const shutOut = e => this.shelter.shutOut(e)
    // …or one that hurt the bot lately from further off, or out of sight
    const nearBot = world.nearestEntity(bot, e => world.isHostile(e) && this.reaches(e, THREAT_RADIUS_BOT), THREAT_RADIUS_BOT) ??
      this.attackers.nearest(bot)
    // The owner in the house with the bot: mobs outside can't get to them either.
    const nearOwner = ownerEntity
      ? world.nearestEntity(bot, e => world.isHostile(e) && !(shutOut(e) && this.shelter.inside(ownerEntity)),
        THREAT_RADIUS_OWNER, ownerEntity.position)
      : null
    const ownerDistance = ownerEntity ? world.distanceTo(bot, ownerEntity) : null
    const threat = pickThreat({ nearBot, nearOwner, ownerDistance })
    const enemy = defending ?? threat
    // Once running from a creeper or blocking it, it keeps on until Flee or Block is done (far
    // enough, gone, or time up), not just until the creeper is out of its radius.
    const creeper = world.nearestEntity(bot, e => world.isExplosive(e) && this.reaches(e, this.creepers.radiusFor(e)), CREEPER_RADIUS)
    const danger = world.nearestEntity(bot, e => world.isAvoided(e) && !shutOut(e), SAFE_DISTANCE) ??
      creeper ?? (escaping && world.isExplosive(escaping) && !shutOut(escaping) ? escaping : null)
    const gear = combatGear(bot)
    return {
      health: bot.health,
      food: bot.food,
      hasFood: world.bestFood(bot) !== null,
      armed: gear.weapon !== null,
      armor: gear.armor,
      danger,
      canBlock: danger !== null && world.isExplosive(danger) && shieldOf(bot) !== null,
      threat,
      threatNearBot: threat !== null && threat === nearBot,
      threatClose: threat !== null && world.distanceTo(bot, threat) < THREAT_CLOSE,
      enemyDistance: enemy ? world.distanceTo(bot, enemy) : null,
      enemyMelee: enemy ? world.isMelee(enemy) : false
    }
  }
}

module.exports = { Perception }
