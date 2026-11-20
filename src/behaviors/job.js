const { goals } = require('mineflayer-pathfinder')
const { botDimension } = require('../ownerLocator')
const { sleep } = require('../delay')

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
        if (this.stopped) this.cleanUpLate()
        else this.cleanUp()
        this.done = true
      })
  }

  async run () {}

  cleanUp () {}

  cleanUpLate () {}

  onFailure (err) {
    console.log(`${this.constructor.name} failed: ${err.message}`)
    if (!this.stopped && this.failedMessage) this.ctx.say(this.failedMessage)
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
      let inPortal = false
      for (let attempt = 0; attempt < WALK_ATTEMPTS && !this.stopped && !arrived() && !inPortal; attempt++) {
        try {
          await bot.pathfinder.goto(new goals.GoalBlock(portal.x, portal.y, portal.z))
          inPortal = true
        } catch (err) {
          if (!this.stopped && !arrived()) console.log(`${this.constructor.name}: walking into the portal: ${err.message}`)
        }
      }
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
