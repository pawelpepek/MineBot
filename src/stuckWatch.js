const path = require('path')
const { surroundings } = require('./water')
const { appendJson } = require('./jsonLog')
const { shutInWithoutPickaxe, pickaxeUsesLeft } = require('./pickaxe')

const CHECK_MS = 1000
const STALLED_MS = 20000 // a goal, not reached, and not a block further for this long: stalled
const TELL_MS = 60000 // …for this long, and the owner hears where (no pickaxe: told at once)
const MOVED_BLOCKS = 1
const RESETS_SEEN = 3 // this many path resets of one kind while stalled: that is the cause
const CONTROLS = ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak']
const LOG_PATH = path.join(__dirname, '..', 'logs', 'stuck.log')

// One stuck detector for every behavior (step 1 of stuck recovery, doc/plan.md). The door and water
// handlers catch their own cases within seconds; this catches the rest: pathfinder has a goal it
// hasn't reached, and the bot hasn't moved a block for STALLED_MS. Finding a whole way standing
// still (src/longWalk.js) sets no goal, so it doesn't count. Each stall goes to logs/stuck.log as
// `kind: "stalled"` with a guess at the cause, and the owner is told — at once when only they can
// help (shut in rock without a pickaxe), else after TELL_MS, once per spot.
// On Dec 4 the bot had stood in a pocket of deepslate since Nov 22, its pickaxe broken; Follow said
// "Jesteś daleko, idę do ciebie." and nothing more, and nothing went to the log.
class StuckWatch {
  constructor (bot, { say = () => {}, activity = () => null, logPath = LOG_PATH, log = console.log } = {}) {
    this.bot = bot
    this.say = say
    this.activity = activity
    this.logPath = logPath
    this.log = log
    this.anchor = null // { position, since, statuses, resets, logged, told }
    this.lastStatus = null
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
    if (!bot.entity) return
    const position = bot.entity.position
    if (!this.pathing()) {
      this.anchor = null
      return
    }
    if (!this.anchor || this.anchor.position.distanceTo(position) >= MOVED_BLOCKS) {
      const told = this.anchor?.told && this.anchor.position.distanceTo(position) < MOVED_BLOCKS * 4 ? this.anchor.told : null
      this.anchor = { position: position.clone(), since: now, statuses: {}, resets: {}, logged: false, told }
      return
    }
    const anchor = this.anchor
    const stalledFor = now - anchor.since
    if (stalledFor < STALLED_MS) return
    const cause = this.cause(anchor)
    if (!anchor.logged) {
      anchor.logged = true
      this.record(anchor, cause, stalledFor)
    }
    if (anchor.told) return
    if (cause === 'noPickaxe') {
      anchor.told = cause
      this.say('shutInNoPickaxe')
    } else if (stalledFor >= TELL_MS) {
      anchor.told = cause
      this.say('stalledAt', position.floored())
    }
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

  record (anchor, cause, stalledFor) {
    const { bot } = this
    const goal = bot.pathfinder.goal
    const target = goal && Number.isFinite(goal.x) ? { x: goal.x, y: goal.y, z: goal.z } : null
    const feet = bot.entity.position.floored()
    const entry = {
      ts: new Date().toISOString(),
      kind: 'stalled',
      cause,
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
    this.log(`Stalled ${entry.stalledS} s at ${feet} (${cause}): ${entry.activity ?? 'no task'}, goal ${entry.goal?.type ?? 'none'}${target ? ` ${entry.goal.distance} blocks away` : ''}, resets ${JSON.stringify(anchor.resets)}, path ${JSON.stringify(anchor.statuses)}`)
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

module.exports = { StuckWatch, attachStuckWatch, STALLED_MS, TELL_MS }
