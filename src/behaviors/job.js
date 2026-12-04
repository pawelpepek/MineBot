const { goals } = require('mineflayer-pathfinder')
const { botDimension } = require('../ownerLocator')
const { sleep } = require('../delay')
const { walkFar } = require('../longWalk')

const REACH = 2 // close enough to open or use a block
const WALK_ATTEMPTS = 3 // long walks can fail half-way; plan again from where it got to
const PORTAL_WAIT_MS = 15000 // a survival player is moved after 4 s in a portal; the server may be slow
const PORTAL_POLL_MS = 200

// The common shape of a behavior that does one piece of work and finishes: start() runs the async
// run() of the subclass, reports what went wrong (onFailure), and sets `done`; stop() sets `stopped`,
// which run() checks between its steps, and lets go of the pathfinder goal. cleanUp() runs once, at
// stop() or when run() ends by itself. After a stop run() is still on its way out while the next
// behavior has started: it must not touch what that one uses (pathfinder, movements, ctx), and what
// it took on the way out goes in cleanUpLate(). A second cleanUp() there turned a flight back into
// a walk that digs, and wiped the next collect's target.
class Job {
  constructor (ctx, params = {}) {
    this.ctx = ctx
    this.params = params
    this.done = false
    this.stopped = false
  }

  start () {
    this.run()
      .catch(err => this.onFailure(err))
      .finally(() => {
        if (this.stopped) {
          this.cleanUpLate()
        } else {
          this.restoreMovements()
          this.cleanUp()
        }
        this.done = true
      })
  }

  // Paths from now on with other movements than the companion's (`kind`, a key of ctx.movements:
  // mining digs freely, farm walks round crops). They are put back when the job ends or is stopped —
  // never after a stop: then the next behavior owns pathfinder.
  useMovements (kind) {
    const movements = this.ctx.movements?.[kind]
    if (!movements) return
    this.ctx.bot.pathfinder.setMovements(movements)
    this.movementsChanged = true
  }

  restoreMovements () {
    if (!this.movementsChanged) return
    this.movementsChanged = false
    const companion = this.ctx.movements?.companion
    if (companion) this.ctx.bot.pathfinder.setMovements(companion)
  }

  // `walk` (an async function) with other movements, the companion's again after it.
  async withMovements (kind, walk) {
    this.useMovements(kind)
    try {
      return await walk()
    } finally {
      if (!this.stopped) this.restoreMovements()
    }
  }

  async run () {}

  cleanUp () {}

  cleanUpLate () {}

  onFailure (err) {
    console.log(`${this.constructor.name} failed: ${err.message}`)
    if (!this.stopped && this.failedMessage) this.ctx.say(this.failedMessage)
  }

  // Couldn't do the work: says so (message `key`), and `why` — in the player's words — is what a
  // plan's repair reads (src/plans/planRunner.js noteFailure), so the step doesn't count as done.
  fail (key, why, ...args) {
    this.failed = why
    this.ctx.say(key, ...args)
  }

  // Walks within `range` of a position; a failed walk throws.
  async goNear ({ x, y, z }, range = REACH) {
    await this.ctx.bot.pathfinder.goto(new goals.GoalNear(x, y, z, range))
  }

  // goNear that doesn't throw: false (after saying so, when `cantReach` is given) if it can't get
  // there in `attempts` tries or was stopped on the way.
  async walkTo (position, range = REACH, { cantReach = null, attempts = 1 } = {}) {
    for (let attempt = 0; attempt < attempts && !this.stopped; attempt++) {
      try {
        await this.goNear(position, range)
        return !this.stopped
      } catch (err) {
        if (!this.stopped) console.log(`${this.constructor.name}: walking: ${err.message}`)
      }
    }
    if (cantReach && !this.stopped) this.ctx.say(cantReach)
    return false
  }

  // Walks into the nether portal block at `portal` and stands in it until the server moves the bot
  // to `dimension`. → true once it is there. A portal found broken is forgotten (src/portalMemory.js).
  // Paths go round portals except during this (src/movements.js).
  async throughPortal (portal, dimension) {
    const { bot, portals } = this.ctx
    this.portalMovements = this.ctx.movements?.companion ?? null
    if (this.portalMovements) this.portalMovements.enterPortals = true
    const arrived = () => botDimension(bot) === dimension
    try {
      // the whole way found first, then walked (src/longWalk.js): portals are often far, or high above
      const inPortal = await walkFar(bot, new goals.GoalBlock(portal.x, portal.y, portal.z), {
        stopped: () => this.stopped || arrived(),
        label: `${this.constructor.name} to the portal`
      }) || arrived()
      const until = inPortal ? Date.now() + PORTAL_WAIT_MS : 0 // the walk failed: nothing to wait for
      while (!this.stopped && !arrived() && Date.now() < until) await sleep(PORTAL_POLL_MS)
      if (this.stopped) return false
      if (arrived()) return true
      const block = bot.blockAt(portal) // unknown (not loaded): it may still be there
      if (block && block.name !== 'nether_portal') portals?.forget(botDimension(bot), portal)
      return false
    } finally {
      if (!this.stopped) this.leavePortals() // after a stop the next behavior owns the movements
    }
  }

  leavePortals () {
    if (this.portalMovements) this.portalMovements.enterPortals = false
    this.portalMovements = null
  }

  stop () {
    this.stopped = true
    this.leavePortals()
    this.restoreMovements()
    this.cleanUp()
    this.ctx.bot.pathfinder?.setGoal(null)
  }
}

// A Job that opens a chest or a furnace: `window` is what it has open, closed on every way out.
class ContainerJob extends Job {
  constructor (ctx, params) {
    super(ctx, params)
    this.window = null
  }

  close () {
    this.window?.close()
    this.window = null
  }

  cleanUp () {
    this.close()
  }

  // A window that was still opening when the job was stopped.
  cleanUpLate () {
    this.close()
  }
}

module.exports = { Job, ContainerJob, WALK_ATTEMPTS }
