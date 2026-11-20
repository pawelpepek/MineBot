const { goals } = require('mineflayer-pathfinder')

const REACH = 2 // close enough to open or use a block
const WALK_ATTEMPTS = 3 // long walks can fail half-way; plan again from where it got to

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

  stop () {
    this.stopped = true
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
