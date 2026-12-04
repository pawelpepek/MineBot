const world = require('../world/world')
const { LOW_HEALTH } = require('./selector')

const CREEPER_RADIUS = 8 // a creeper this close sends the bot away; it blows up at 3 and hurts up to ~6
const FLEE_AGAIN_MS = 30000 // running from the same mob again this soon: no new shout; from a creeper, it waits
const BLOCKED_RADIUS = 24 // a creeper in the way stops blocking once this far (Flee stops at 16)
const BLOCKED_MAX_MS = 90000 // then it tries once more: a creeper may stand there for good
const MAX_DETOURS = 2 // ways round one creeper before it gives up and waits for it to go
const DETOUR_RADIUS = 48 // the creeper is left behind
const DETOUR_MAX_MS = 90000
const DETOUR_MOVED = 3 // the creeper walked this far: the path round it is planned again
const DETOUR_REPLAN_MS = 3000
const BRAVE_MS = 60000 // after "chodź za mną" / "do mnie" it goes past creepers this long…
const BRAVE_CREEPER_RADIUS = 4 // …running only from one this close (it lights up at 3)
const STANDOFF_MS = 90000 // a creeper it held its shield up at for nothing counts only this close for so long

// What the bot does about a mob it keeps running from (doc/architecture.md#priorities): one shout per
// flight, paths that keep clear of a creeper, waiting for one that keeps catching up, and going past
// creepers when the player calls it. With a shield it blocks a creeper's blast instead of running.
// The task manager tells it what happens and asks what to do.
class CreeperAvoidance {
  constructor (ctx) {
    this.ctx = ctx
    this.lastFlee = null // { id, at }: the mob it last started running from
    this.lastBlock = null // { id, at }: the creeper it last raised its shield at
    this.blocked = null // { entity, until }: a creeper in the way of the task or of following
    this.detour = null // { entity, tries, until, from, planned }: the creeper paths are keeping clear of
    this.standoff = null // { entity, until }: a creeper that wouldn't come while it blocked
    this.braveUntil = 0 // the player called it past creepers: their order beats its fear of them
  }

  // A new order is worth another try; running from that creeper again blocks it at once.
  newOrder () {
    this.blocked = null
    this.standoff = null
    this.endDetour()
    this.braveUntil = 0
  }

  // "chodź za mną" with a creeper in the way: the player wants it there anyway (Nov 1).
  calledPast () {
    this.braveUntil = Date.now() + BRAVE_MS
  }

  // Called on death.
  reset () {
    this.lastFlee = null
    this.lastBlock = null
    this.blocked = null
    this.standoff = null
  }

  // Going past creepers because the player called it — not when hurt: at 1.6 hearts and starving
  // it came at "przyjdź do mnie" and a creeper's blast from 4 blocks killed it (Nov 1).
  brave () {
    return Date.now() < this.braveUntil && this.ctx.bot.health > LOW_HEALTH
  }

  // How close this creeper must be to send the bot running or behind its shield.
  radiusFor (creeper) {
    return this.brave() || this.standsOff(creeper) ? BRAVE_CREEPER_RADIUS : CREEPER_RADIUS
  }

  standsOff (creeper) {
    if (!this.standoff) return false
    if (Date.now() > this.standoff.until) this.standoff = null
    return this.standoff?.entity === creeper
  }

  // The creeper it should wait for, or null: none when it was called past them.
  blockedBy () {
    return this.brave() ? null : this.blockingCreeper()
  }

  // The creeper it waits for, while it is still there and close; null once it is not.
  blockingCreeper () {
    const { bot } = this.ctx
    const entity = this.blocked?.entity
    if (!entity) return null
    if (!entity.isValid || Date.now() > this.blocked.until || world.distanceTo(bot, entity) > BLOCKED_RADIUS) {
      this.blocked = null
      return null
    }
    return entity
  }

  // A flight from `target` is starting: says so once, and from a creeper decides between going
  // round it and waiting for it.
  noteFlight (target) {
    const { bot, say } = this.ctx
    const again = this.lastFlee?.id === target.id && Date.now() - this.lastFlee.at < FLEE_AGAIN_MS
    this.lastFlee = { id: target.id, at: Date.now() }
    const explosive = world.isExplosive(target)
    if (explosive) logCreeper(bot, 'Running from', target)
    if (!again) say('fleeing')
    if (!explosive) return
    if (again && (this.blocked?.entity === target || (this.detour?.entity === target && this.detour.tries >= MAX_DETOURS))) {
      const announced = this.blocked?.entity === target && this.blocked.announced
      this.blocked = { entity: target, until: Date.now() + BLOCKED_MAX_MS, announced }
      this.endDetour()
    } else this.startDetour(target, again)
  }

  // It raises its shield at a creeper: says so once, and once the shield is down its paths keep
  // clear of the creeper, as after running from one. A shield never makes it wait.
  noteBlock (creeper) {
    const again = this.lastBlock?.id === creeper.id && Date.now() - this.lastBlock.at < FLEE_AGAIN_MS
    this.lastBlock = { id: creeper.id, at: Date.now() }
    logCreeper(this.ctx.bot, 'Shielding from', creeper)
    if (!again) this.ctx.say('shielding')
    if (this.detour?.entity !== creeper) this.startDetour(creeper, false)
  }

  // The shield was up the whole time and the creeper never came (across water, say): back to work,
  // raising it again only when that creeper is right there.
  noteStandoff (creeper) {
    this.standoff = { entity: creeper, until: Date.now() + STANDOFF_MS }
  }

  // It starts waiting for the creeper: said once per wait.
  announceWait () {
    if (!this.blocked.announced) this.ctx.say('creeperInTheWay')
    this.blocked.announced = true
  }

  // After running from a creeper the bot goes on, keeping clear of it (walking round or digging past,
  // whichever is shorter), instead of going back the same way. Tried again if the creeper catches
  // up; only when that keeps happening does it wait for it to go (Nov 9: it stood there waiting).
  startDetour (creeper, again) {
    const same = again && this.detour?.entity === creeper
    if (again && !this.detour?.announced) this.ctx.say('goingAround')
    this.detour = {
      entity: creeper,
      tries: same ? this.detour.tries + 1 : 0,
      until: Date.now() + DETOUR_MAX_MS,
      from: creeper.position.clone(),
      planned: Date.now(),
      announced: again || Boolean(this.detour?.announced)
    }
    this.avoid(creeper)
  }

  endDetour () {
    if (!this.detour) return
    this.detour = null
    this.avoid(null)
  }

  avoid (entity) {
    const { bot, movements } = this.ctx
    movements.companion?.avoid(entity)
    movements.mining?.avoid(entity)
    this.replan(bot)
  }

  // The same movements again: pathfinder drops its path and plans a new one for the same goal.
  replan (bot) {
    if (bot.pathfinder.movements) bot.pathfinder.setMovements(bot.pathfinder.movements)
  }

  // Every tick: the detour ends with the creeper gone or far off, and follows it as it walks.
  update () {
    const { detour } = this
    if (!detour) return
    const { bot } = this.ctx
    if (!detour.entity.isValid || Date.now() > detour.until || world.distanceTo(bot, detour.entity) > DETOUR_RADIUS) return this.endDetour()
    if (detour.entity.position.distanceTo(detour.from) < DETOUR_MOVED || Date.now() - detour.planned < DETOUR_REPLAN_MS) return
    detour.from = detour.entity.position.clone()
    detour.planned = Date.now()
    this.replan(bot)
  }
}

function logCreeper (bot, what, creeper) {
  const at = p => `${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)}`
  console.log(`${what} a creeper at ${at(creeper.position)} (bot at ${at(bot.entity.position)}, ` +
    `${world.inSight(bot, creeper) ? 'in sight' : 'behind blocks'})`)
}

module.exports = { CreeperAvoidance, CREEPER_RADIUS }
