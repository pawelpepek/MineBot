const { Vec3 } = require('vec3')
const { walkFar, CLIMB_PULL } = require('../movement/longWalk')
const { hasPickaxe } = require('../items/pickaxe')
const { sleep } = require('../delay')
const { Behavior } = require('./behavior')

const BACK_OFF_MS = 1000 // backing off: this long walking back and jumping, away from where it was heading
const SAFE_MIN = 3 // a safe spot is at least this far from where it got stuck
const OPEN_SKY = 13 // sky light at the head this strong: out from under the rock
const CLEAR_ABOVE = 3 // …and no solid block this many blocks over the head
const SEA_LEVEL = 63 // where the surface is guessed to be, for the search's estimate
const HELD_REPEAT_MS = 120000 // after an escape, the behavior that starts again doesn't repeat itself

// One rung of the escape ladder (stuck recovery step 3, doc/plan.md), cheapest first; src/movement/stuckWatch.js
// picks the rung: each stall at the same spot climbs one higher. The behavior that stalled was
// stopped to make room for this one and starts again afterwards, planning anew from where the bot
// is then — so `replan` needs nothing more:
//   replan    the behavior starts again
//   backOff   a second of walking back and jumping, away from where it was heading
//   safeSpot  the nearest open spot SAFE_MIN or more away, digging or pillaring natural terrain only
//   digUp     up to where the head is under the open sky, digging stairs (needs a pickaxe)
// After the last rung the watch says where it is stuck and stops trying there.
class Escape extends Behavior {
  constructor (ctx, { rung = 'replan', cause = null, heading = null } = {}) {
    super(ctx)
    this.rung = rung
    this.cause = cause
    this.heading = heading // where the stalled behavior was going, if known
  }

  start () {
    const { bot } = this.ctx
    const from = bot.entity.position.floored()
    console.log(`Escape: ${this.rung} at ${from} (${this.cause ?? 'cause unknown'})`)
    this.run()
      .then(result => console.log(`Escape: ${this.rung} ${result ?? 'done'}, now at ${bot.entity.position.floored()}`))
      .catch(err => console.log(`Escape: ${this.rung} failed: ${err.message}`))
      .finally(() => this.finish())
  }

  async run () {
    switch (this.rung) {
      case 'backOff': return this.backOff()
      case 'safeSpot': return this.walkOut(new GoalOpenSpot(this.ctx.bot, this.ctx.bot.entity.position.floored(), SAFE_MIN), 'companion', 'to a safe spot')
      case 'digUp':
        if (!hasPickaxe(this.ctx.bot)) return 'skipped: no pickaxe'
        return this.walkOut(new GoalOpenSky(this.ctx.bot), 'mining', 'up to the sky')
      default: return 'the behavior plans again'
    }
  }

  // Facing where it was heading, it walks back and jumps: off a ledge it caught, out of a corner.
  async backOff () {
    const { bot } = this.ctx
    if (this.heading) await bot.lookAt(this.heading.offset(0, 1.6, 0), true).catch(() => {})
    if (this.stopped) return 'stopped'
    bot.setControlState('back', true)
    bot.setControlState('jump', true)
    await sleep(BACK_OFF_MS)
    bot.clearControlStates()
    return 'backed off'
  }

  // kind: the movements it walks with (a key of ctx.movements), which may dig home ground meanwhile
  async walkOut (goal, kind, label) {
    const { bot } = this.ctx
    const movements = this.ctx.movements?.[kind]
    if (movements) movements.escaping = true // home ground may be dug to get out (src/movement/movements.js)
    try {
      const reached = await this.withMovements(kind, () => walkFar(bot, goal, { stopped: () => this.stopped, label: `Escape ${label}` }))
      return reached ? `got ${label}` : `no way ${label}`
    } finally {
      if (movements) movements.escaping = false
    }
  }

  finish () {
    if (this.done) return
    this.done = true
    this.ctx.say.holdRepeats?.(HELD_REPEAT_MS) // "Jesteś daleko, idę do ciebie." once is enough
    this.ctx.stuckWatch?.escaped()
  }

  stop () {
    super.stop()
    const { bot } = this.ctx
    bot.clearControlStates?.()
    bot.pathfinder.setGoal(null)
    this.finish()
  }
}

// Any spot pathfinder can stand on at least `min` blocks from `from`, head out of the water: the
// search ends at the nearest one.
class GoalOpenSpot {
  constructor (bot, from, min) {
    this.bot = bot
    this.from = from
    this.min = min
  }

  heuristic (node) { return Math.max(0, this.min - distance(node, this.from)) }
  isEnd (node) { return distance(node, this.from) >= this.min && !isWater(this.bot.blockAt(at(node, 1))) }
  hasChanged () { return false }
  isValid () { return true }
}

// Out from under the rock: the head where the sky light is strong and nothing solid right above it.
// Sky light spreads sideways too: on Dec 4 the bot dug up into a ditch beside the house, bright
// enough at the head, under a block of grass, and stood there unable to reach the owner above it.
class GoalOpenSky {
  constructor (bot) {
    this.bot = bot
  }

  // each block up weighed like a step dug up (longWalk.js CLIMB_PULL), or from deep down the search
  // spreads sideways through the rock and never ends
  heuristic (node) { return CLIMB_PULL * Math.max(0, SEA_LEVEL - node.y) }

  isEnd (node) {
    if ((this.bot.blockAt(at(node, 1))?.skyLight ?? 0) < OPEN_SKY) return false
    for (let dy = 2; dy <= 1 + CLEAR_ABOVE; dy++) {
      if (this.bot.blockAt(at(node, dy))?.boundingBox === 'block') return false
    }
    return true
  }

  hasChanged () { return false }
  isValid () { return true }
}

function at (node, dy) {
  return new Vec3(Math.floor(node.x), Math.floor(node.y) + dy, Math.floor(node.z))
}

function distance (a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

function isWater (block) {
  return block?.name === 'water' || block?.name === 'bubble_column'
}

module.exports = { Escape, GoalOpenSpot, GoalOpenSky, OPEN_SKY }
