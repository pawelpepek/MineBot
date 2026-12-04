const path = require('path')
const { Vec3 } = require('vec3')
const { surroundings } = require('./water')
const { appendJson } = require('./jsonLog')
const { shutInWithoutPickaxe, pickaxeUsesLeft } = require('./pickaxe')

const CHECK_MS = 1000
const STALLED_MS = 20000 // a goal, not reached, and not a block further for this long: stalled
const MOVED_BLOCKS = 1
const RUNGS = ['replan', 'backOff', 'safeSpot', 'digUp', 'giveUp'] // the escape ladder (src/behaviors/escape.js)
const LADDER_SPOT = 4 // stalls this close together climb the same ladder
const LADDER_FORGET_MS = 10 * 60000 // …unless the last was this long ago
const TOLD_SPOT = 4 // the owner is told once about a spot this size
const TOLD_FORGET_MS = 10 * 60000
const PENDING_MS = 30000 // an escape nobody took up in this long is dropped (the behavior moved on)
const RESETS_SEEN = 3 // this many path resets of one kind while stalled: that is the cause
const CONTROLS = ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak']
const LOG_PATH = path.join(__dirname, '..', 'logs', 'stuck.log')

// One stuck detector for every behavior (step 1 of stuck recovery, doc/plan.md). The door and water
// handlers catch their own cases within seconds; this catches the rest: pathfinder has a goal it
// hasn't reached, and the bot hasn't moved a block for STALLED_MS. Finding a whole way standing
// still (src/longWalk.js) sets no goal, so it doesn't count. Each stall goes to logs/stuck.log as
// `kind: "stalled"` with a guess at the cause, and the next rung of the escape ladder waits for the
// task manager to run it (state.stuck → ESCAPE, src/behaviors/escape.js); each stall at the same spot
// climbs one rung. The owner is told at once when only they can help (shut in rock without a
// pickaxe), else when the ladder is used up — once per spot.
// On Dec 4 the bot had stood in a pocket of deepslate since Nov 22, its pickaxe broken; Follow said
// "Jesteś daleko, idę do ciebie." and nothing more, and nothing went to the log.
class StuckWatch {
  constructor (bot, { say = () => {}, activity = () => null, logPath = LOG_PATH, log = console.log } = {}) {
    this.bot = bot
    this.say = say
    this.activity = activity
    this.logPath = logPath
    this.log = log
    this.anchor = null // { position, since, statuses, resets, logged }
    this.lastStatus = null
    this.pending = null // { rung, cause, heading }: an escape for the task manager to run
    this.ladder = null // { at, next, since }: the rungs tried round one spot
    this.told = null // { at, since }: where the owner last heard the bot is stuck
  }

  onPathUpdate (result) {
    this.lastStatus = result.status
    if (this.anchor) count(this.anchor.statuses, result.status)
  }

  onPathReset (reason) {
    if (this.anchor) count(this.anchor.resets, reason)
  }

  check (now = Date.now()) {
    const { bot } = this
    if (this.pending && !this.pending.taken && now - this.pending.since > PENDING_MS) this.escaped()
    if (!bot.entity || this.pending) return // an escape is waiting or on its way
    const position = bot.entity.position
    if (!this.pathing()) {
      this.anchor = null
      return
    }
    if (!this.anchor || this.anchor.position.distanceTo(position) >= MOVED_BLOCKS) {
      this.anchor = { position: position.clone(), since: now, statuses: {}, resets: {}, logged: false }
      return
    }
    const anchor = this.anchor
    const stalledFor = now - anchor.since
    if (stalledFor < STALLED_MS || anchor.logged) return
    anchor.logged = true
    const cause = this.cause(anchor)
    const rung = this.nextRung(position, now)
    this.record(anchor, cause, stalledFor, rung)
    if (cause === 'noPickaxe') this.tell(now, 'shutInNoPickaxe')
    if (rung === 'giveUp') {
      this.tell(now, 'stalledAt', position.floored())
      return
    }
    const goal = bot.pathfinder.goal
    this.pending = { rung, cause, since: now, taken: false, heading: goal && Number.isFinite(goal.x) ? new Vec3(goal.x, goal.y, goal.z) : null }
  }

  // A behavior found no way at all and now stands waiting with no goal, so check() never sees the
  // stall. Counted as one here, and the ladder climbs on: on Dec 4 Follow said "Nie mogę do ciebie
  // dojść." in a dead-end tunnel under the house and stood there, one rung short of digging up.
  noWay (now = Date.now()) {
    const { bot } = this
    if (!bot.entity || this.pending) return
    const position = bot.entity.position
    this.lastStatus = 'noPath'
    const anchor = { position: position.clone(), since: now, statuses: { noPath: 1 }, resets: {}, logged: true }
    const rung = this.nextRung(position, now)
    this.record(anchor, 'noPath', 0, rung)
    if (rung === 'giveUp') {
      this.tell(now, 'stalledAt', position.floored())
      return
    }
    this.pending = { rung, cause: 'noPath', since: now, taken: false, heading: null }
  }

  // The escape the task manager starts now (src/tasks/behaviorFactory.js).
  take () {
    if (this.pending) this.pending.taken = true
    return this.pending
  }

  // The escape ran (or was stopped): the stall clock starts again from where the bot is now.
  escaped () {
    this.pending = null
    this.anchor = null
  }

  nextRung (position, now) {
    const ladder = this.ladder
    if (!ladder || ladder.at.distanceTo(position) > LADDER_SPOT || now - ladder.since > LADDER_FORGET_MS) {
      this.ladder = { at: position.clone(), next: 0, since: now }
    }
    this.ladder.since = now
    return RUNGS[Math.min(this.ladder.next++, RUNGS.length - 1)]
  }

  // Once per spot (and only one message about it).
  tell (now, key, ...args) {
    const at = this.bot.entity.position
    if (this.told && this.told.at.distanceTo(at) <= TOLD_SPOT && now - this.told.since < TOLD_FORGET_MS) return
    this.told = { at: at.clone(), since: now }
    this.say(key, ...args)
  }

  // Moving somewhere it hasn't got to: a goal set and not yet reached, not asleep.
  pathing () {
    const { bot } = this
    const goal = bot.pathfinder?.goal
    if (!goal || bot.isSleeping) return false
    try {
      return !goal.isEnd(bot.entity.position.floored())
    } catch {
      return true
    }
  }

  // The likeliest reason, from what pathfinder said while the bot stood here.
  cause ({ statuses, resets }) {
    if (shutInWithoutPickaxe(this.bot)) return 'noPickaxe'
    if ((resets.goal_moved ?? 0) >= RESETS_SEEN) return 'goalMoving' // a goal that moves throws the path (and any dig) away
    if (this.lastStatus === 'noPath' || (statuses.noPath ?? 0) > 0) return 'noPath'
    if ((resets.stuck ?? 0) >= RESETS_SEEN) return 'pathfinderStuck' // re-plans the same path from the same spot
    if ((resets.dig_error ?? 0) >= RESETS_SEEN) return 'digErrors'
    if ((statuses.timeout ?? 0) > 0) return 'searchTimeout'
    return 'unknown'
  }

  record (anchor, cause, stalledFor, rung = null) {
    const { bot } = this
    const goal = bot.pathfinder.goal
    const target = goal && Number.isFinite(goal.x) ? { x: goal.x, y: goal.y, z: goal.z } : null
    const feet = bot.entity.position.floored()
    const entry = {
      ts: new Date().toISOString(),
      kind: 'stalled',
      cause,
      rung,
      stalledS: Math.round(stalledFor / 1000),
      activity: this.activity(),
      bot: round(bot.entity.position),
      goal: goal ? { type: goal.constructor?.name ?? null, ...(target ? { at: round(target), distance: round1(bot.entity.position.distanceTo(target)) } : {}) } : null,
      statuses: anchor.statuses,
      resets: anchor.resets,
      lastStatus: this.lastStatus,
      pickaxeUses: finiteOrNull(pickaxeUsesLeft(bot)),
      feet: bot.blockAt?.(feet)?.name ?? null,
      head: bot.blockAt?.(feet.offset(0, 1, 0))?.name ?? null,
      mining: bot.pathfinder.isMining?.() ?? null,
      building: bot.pathfinder.isBuilding?.() ?? null,
      controls: CONTROLS.filter(name => bot.getControlState?.(name)),
      ...(bot.blockAt ? surroundings(bot) : {})
    }
    this.log(`Stalled ${entry.stalledS} s at ${feet} (${cause}, next: ${rung}): ${entry.activity ?? 'no task'}, goal ${entry.goal?.type ?? 'none'}${target ? ` ${entry.goal.distance} blocks away` : ''}, resets ${JSON.stringify(anchor.resets)}, path ${JSON.stringify(anchor.statuses)}`)
    appendJson(this.logPath, entry)
  }
}

function attachStuckWatch (bot, options) {
  const watch = new StuckWatch(bot, options)
  bot.on('path_update', result => watch.onPathUpdate(result))
  bot.on('path_reset', reason => watch.onPathReset(reason))
  const timer = setInterval(() => watch.check(), CHECK_MS)
  timer.unref?.()
  bot.once('end', () => clearInterval(timer))
  return watch
}

function count (counts, key) {
  counts[key] = (counts[key] ?? 0) + 1
}

function round (v) {
  return [v.x, v.y, v.z].map(n => Math.round(n * 100) / 100)
}

function round1 (n) {
  return Math.round(n * 10) / 10
}

function finiteOrNull (n) {
  return Number.isFinite(n) ? n : null
}

module.exports = { StuckWatch, attachStuckWatch, STALLED_MS, RUNGS }
