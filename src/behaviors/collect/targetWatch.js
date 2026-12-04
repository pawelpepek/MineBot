const STUCK_RESETS = 3 // pathfinder gave up this many times on the same spot: the block is given up
const STUCK_SPOT = 1 // "the same spot": within this many blocks of the last such reset
const VEIN_GIVE_UP = 3 // given up while stuck, the ore this close to that block goes with it
// One block may take this long, walking and digging to it included. In game the bot went for coal
// 10 blocks below it and was still at it 6 minutes later, silently (Nov 1).
const TARGET_TIMEOUT_MS = 120000
const DIG_ERRORS = 20 // pathfinder failing to dig this often on the way to one block: the block is given up

// Watches a Collect's way to the block it is after (`target`) and gives the block up — never tried
// again in this task (task.failed) — when the way leads nowhere:
//  - out of air or in lava on the way: the water handler gets the bot out. Going back for the block
//    is how it drowned three times in one flooded corridor.
//  - pathfinder resets a path when it reaches no node for 3.5 s, then plans the same one again.
//    Under the mine entrance that went on for minutes, the bot standing in one nook with "6 z 64"
//    (logs/stuck.log, Oct 31). After STUCK_RESETS of them in one spot the block is given up, and the
//    ore around it (VEIN_GIVE_UP) lies behind the same obstacle: on Nov 22 the bot gave up 13 coal
//    ores of one vein one after another, 11 s each, stuck in the same spot.
//  - a dig on the way that keeps failing won't stop failing: ~1800 times in 2 minutes at one coal
//    ore, the bot standing in a doorway (Nov 4); src/logging/digLog.js says why.
//  - TARGET_TIMEOUT_MS on one block (update(), every tick).
// Walking with no target (to the mine, down a staircase: walk()), stuck the same way it lets go of
// the pathfinder goal, and the walk fails.
class TargetWatch {
  constructor (bot, task) {
    this.bot = bot
    this.task = task
    this.resource = null // what is collected: whose blocks around a target go with it
    this.target = null
    this.targetSince = 0
    this.stuck = null // { at, count } for the current target
    this.resets = {} // why pathfinder reset its path, per reason, for the current target (for the log)
    this.walking = false
    this.onWaterEmergency = () => this.giveUp('water emergency')
    this.onPathReset = reason => this.pathReset(reason)
  }

  attach () {
    this.bot.on('waterEmergency', this.onWaterEmergency)
    this.bot.on('path_reset', this.onPathReset)
  }

  detach () {
    this.bot.removeListener('waterEmergency', this.onWaterEmergency)
    this.bot.removeListener('path_reset', this.onPathReset)
  }

  aim (block) {
    this.target = block
    this.targetSince = Date.now()
    this.stuck = null
    this.resets = {}
  }

  clear () {
    this.target = null
  }

  async walk (going) {
    this.walking = true
    this.stuck = null
    try {
      return await going()
    } finally {
      this.walking = false
    }
  }

  update () {
    if (this.target && Date.now() - this.targetSince > TARGET_TIMEOUT_MS) {
      this.giveUp(`no block after ${TARGET_TIMEOUT_MS / 1000} s`)
      this.targetSince = Date.now() // once per timeout: the cancel ends the collect of this block
    }
  }

  pathReset (reason) {
    this.resets[reason] = (this.resets[reason] ?? 0) + 1
    if (reason === 'dig_error' && this.resets.dig_error === DIG_ERRORS && this.target) {
      return this.giveUp(`digging on the way failed ${DIG_ERRORS} times`)
    }
    if (reason !== 'stuck' || (!this.target && !this.walking)) return
    const at = this.bot.entity.position.clone()
    const same = this.stuck && this.stuck.at.distanceTo(at) <= STUCK_SPOT
    this.stuck = { at, count: same ? this.stuck.count + 1 : 1 }
    if (this.stuck.count < STUCK_RESETS) return
    if (this.target) this.giveUp(`stuck at ${at.floored()}`, { vein: true })
    else this.bot.pathfinder.setGoal(null) // goto() rejects: "Nie mogę dojść do kopalni."
  }

  // vein: and the blocks of its kind around it.
  giveUp (why, { vein = false } = {}) {
    const { bot, target, resource } = this
    if (!target) return
    this.task.failed?.add(target.position.toString())
    const near = vein && resource?.ore
      ? bot.findBlocks({ point: target.position, matching: resource.blockIds, maxDistance: VEIN_GIVE_UP, count: 64 }) ?? []
      : []
    const around = near.filter(position => position.distanceTo(target.position) <= VEIN_GIVE_UP)
    for (const position of around) this.task.failed?.add(position.toString())
    console.log(`Collect: giving up ${target.name} at ${target.position}${around.length > 1 ? ` and ${around.length - 1} more around it` : ''} (${why}; path resets: ${JSON.stringify(this.resets)})`)
    bot.collectBlock.cancelTask().catch(() => {})
  }
}

module.exports = { TargetWatch }
