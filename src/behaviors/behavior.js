// What the task manager runs (src/tasks/taskManager.js), one at a time: whatever selectBehavior()
// picks, made by src/tasks/behaviorFactory.js. Every behavior is one of these; a piece of work that
// runs to its end and finishes is a Job (src/behaviors/job.js).
//
// The task manager calls:
//   start()   begins, and returns at once: the work goes on in events, timers and promises
//   update()  every tick (250 ms), while it runs
//   stop()    ends it, at once and for good: listeners, goals, controls, movements let go of. Called
//             on a behavior that finished too. After it the next behavior owns pathfinder: whatever is
//             still on its way out must not touch it
// and reads:
//   done      it has finished by itself; the task manager then stops it
//   task      the queued task it carries out ({ id, action, params, plan?, step? }), set by the task
//             manager; null for reflexes (fleeing, eating, fighting off a mob) and the base modes
//   target    what it is after, for "co robisz?" (src/tasks/status.js)
//   opponent  a fight's mob (src/behaviors/attack.js): a commanded fight keeps the reflexes off
//   — once it is done, all optional:
//   failed       why it couldn't do the work, in the player's words: a plan's step isn't done
//                (src/plans/planRunner.js noteFailure)
//   needsPlan    what it lacks, as a goal the planner writes a plan for ("wykop 3 żelaza; nie mam kilofa")
//   followUps    [{ action, params }] queued next, in order — not after a plan's step
//   staysAfter   the base mode becomes STAY ("wróć do domu": it waits there)
//   arrivedHome  it came home (homeKey: which): the chest there gets its share, the home is surveyed
//   timedOut     a shield held up the whole time while the creeper stayed (src/behaviors/block.js)
class Behavior {
  constructor (ctx) {
    this.ctx = ctx
    this.task = null
    this.done = false
    this.stopped = false
  }

  start () {}

  stop () {
    this.stopped = true
    this.restoreMovements()
  }

  // Paths from now on with other movements than the companion's (`kind`, a key of ctx.movements:
  // mining digs freely, farm walks round crops, flee runs). They are put back when the behavior ends
  // or is stopped — never after a stop: then the next behavior owns pathfinder.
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
}

module.exports = { Behavior }
