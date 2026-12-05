const path = require('path')
const { goals } = require('mineflayer-pathfinder')
const { appendJson } = require('../logging/jsonLog')
const { ownerEntity } = require('../world/world')
const { locateOwner, botDimension } = require('../movement/ownerLocator')
const { surroundings } = require('../logging/surroundings')
const { shutInWithoutPickaxe } = require('../items/pickaxe')
const { Behavior } = require('./behavior')
const { climbFirst, needsClimb } = require('../movement/longWalk')

const ARRIVE_DISTANCE = 2
const NO_PROGRESS_MS = 30000 // not a block closer for this long: it isn't getting there
const PROGRESS_BLOCKS = 1
const PATH_NODES_LOGGED = 8
const CONTROLS = ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak']
const LOG_PATH = path.join(__dirname, '..', '..', 'logs', 'stuck.log')

// Walks to where the owner stands now, then finishes. If the owner is out of sight,
// asks the server for their position first.
// When pathfinder can't get past a spot it re-plans from scratch every 3.5 s ('stuck') and never
// gives up, so goto() never settles: in game the bot answered "Już idę!" to every call and never
// came, from a mine 70 blocks away. Without getting a block closer for NO_PROGRESS_MS it gives up,
// says so, and writes the spot to logs/stuck.log.
class ComeHere extends Behavior {
  constructor (ctx, { logPath = LOG_PATH } = {}) {
    super(ctx)
    this.logPath = logPath
    this.goal = null
    this.best = Infinity
    this.bestAt = 0
    this.gaveUp = false
    this.path = null // the last path_update: status and nodes, for the log
    this.onPath = result => { this.path = result }
  }

  start () {
    const { bot, owner } = this.ctx
    const target = ownerEntity(bot, owner)
    if (target) {
      this.goTo(target.position)
      return
    }
    locateOwner(bot, owner).then(location => {
      if (this.stopped) return
      const { say } = this.ctx
      if (!location) {
        say('cantSeeYou')
        this.done = true
      } else if (location.dimension !== botDimension(bot)) {
        say('otherDimension')
        this.done = true
      } else {
        this.goTo(location.position)
      }
    })
  }

  goTo (position) {
    const { bot, say } = this.ctx
    const { x, y, z } = position
    say('coming')
    this.goal = position.clone()
    this.bestAt = Date.now()
    bot.on('path_update', this.onPath)
    // out of a deep mine: up to the owner's height first (src/movement/longWalk.js climbFirst) — a way
    // up and across at once from 90 blocks down is too much for pathfinder to find
    const walk = () => bot.pathfinder.goto(new goals.GoalNear(x, y, z, ARRIVE_DISTANCE))
    const going = needsClimb(bot, y)
      ? climbFirst(bot, y, { stopped: () => this.stopped || this.gaveUp, label: 'ComeHere' }).then(up => {
        if (!up) throw new Error('no way up')
        return walk()
      })
      : walk()
    going
      .catch(() => {
        if (this.stopped) return
        say(shutInWithoutPickaxe(bot) ? 'shutInNoPickaxe' : 'cantReach')
        if (!this.gaveUp) this.ctx.stuckWatch?.noWay() // no way at all (not merely slow): the escape ladder climbs on
      })
      .finally(() => {
        bot.removeListener('path_update', this.onPath)
        this.done = true
      })
  }

  // Every task tick: is it still getting closer?
  update () {
    if (!this.goal || this.done || this.gaveUp) return
    const { bot } = this.ctx
    const now = Date.now()
    const distance = bot.entity.position.distanceTo(this.goal)
    if (distance <= this.best - PROGRESS_BLOCKS) {
      this.best = distance
      this.bestAt = now
      return
    }
    if (now - this.bestAt < NO_PROGRESS_MS) return
    this.gaveUp = true
    this.record(distance)
    bot.pathfinder.setGoal(null) // goto() rejects, which says cantReach
  }

  // What it stands in (the layers show the bot's own cells as @), whether pathfinder is digging or
  // building — it stands still then and its 3.5 s 'stuck' check never runs — and the keys it holds.
  record (distance) {
    const { bot } = this.ctx
    const nodes = this.path?.path ?? []
    const feet = bot.entity.position.floored()
    const entry = {
      ts: new Date().toISOString(),
      kind: 'comeHere',
      reason: `no progress for ${NO_PROGRESS_MS / 1000} s`,
      bot: round(bot.entity.position),
      goal: round(this.goal),
      distance: Math.round(distance * 10) / 10,
      best: Math.round(this.best * 10) / 10,
      feet: bot.blockAt(feet)?.name ?? null,
      head: bot.blockAt(feet.offset(0, 1, 0))?.name ?? null,
      onGround: Boolean(bot.entity.onGround),
      velocity: bot.entity.velocity ? round(bot.entity.velocity) : null,
      mining: bot.pathfinder.isMining?.() ?? null,
      building: bot.pathfinder.isBuilding?.() ?? null,
      digging: bot.targetDigBlock ? { name: bot.targetDigBlock.name, at: round(bot.targetDigBlock.position) } : null,
      controls: CONTROLS.filter(name => bot.getControlState?.(name)),
      pathStatus: this.path?.status ?? null,
      pathLength: nodes.length,
      path: nodes.slice(0, PATH_NODES_LOGGED).map(node => ({
        at: round(node),
        ...(node.toBreak?.length ? { toBreak: node.toBreak.map(round) } : {}),
        ...(node.toPlace?.length ? { toPlace: node.toPlace.map(round) } : {})
      })),
      ...surroundings(bot)
    }
    console.log(`ComeHere: no progress at ${entry.bot} in ${entry.feet}/${entry.head}, ${entry.distance} blocks from the goal (path ${entry.pathStatus}, ${entry.pathLength} nodes, mining ${entry.mining}, keys ${entry.controls.join('+') || 'none'})`)
    appendJson(this.logPath, entry)
  }

  stop () {
    super.stop()
    this.ctx.bot.removeListener('path_update', this.onPath)
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

function round (v) {
  return [v.x, v.y, v.z].map(n => Math.round(n * 100) / 100)
}

module.exports = { ComeHere, NO_PROGRESS_MS }
