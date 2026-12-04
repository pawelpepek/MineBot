const { RESOURCES } = require('../../world/resources')
const { hasTorches, craftTorches, craftPlanks, torchMaterialsMissing } = require('../../world/torches')
const { Smelt } = require('../smelt')
const { anyNearby } = require('./targets')

const PREP_TREES = 24 // trees further than this aren't worth the walk for torches
const PREP_COAL = 32

// Before a Collect (`job`) mines underground without torches or anything to make them from: logs
// from a tree within PREP_TREES (for sticks), and coal — mined nearby, or charcoal smelted from a
// log — so the corridors can be lit (src/world/torches.js). With no tree near it goes without, and says
// so. Once per task. It says what it fetches first and that the ore comes after ("co robisz?" says
// so too, task.preparing). The materials come through job.fetch(), a nested collect; a smelt for
// charcoal is job.nested while it runs, so it is updated and stopped with the collect.
async function prepareTorches (job, what) {
  const { bot, say } = job.ctx
  const { task } = job
  if (task.prepared || hasTorches(bot)) return
  if (await craftTorches(bot)) return
  const { wood, coal } = torchMaterialsMissing(bot)
  if (wood && !anyNearby(bot, RESOURCES.wood, PREP_TREES)) {
    task.prepared = true
    return say('noTorches')
  }
  if (!task.preparing) say('preparingTorches', what, wood && coal ? 'both' : wood ? 'wood' : coal ? 'coal' : null)
  task.preparing = true
  await makeTorches(job, wood, coal)
  // Stopped half-way (a fight, eating), the task resumes and prepares again, without saying so
  // twice. After a stop this run must not touch the task: the resumed one owns it.
  if (job.stopped) return
  task.preparing = false
  task.prepared = true
}

async function makeTorches (job, wood, coal) {
  const { bot, say } = job.ctx
  if (wood) await job.fetch({ resource: 'wood', count: 3 })
  if (coal && !job.stopped) {
    if (anyNearby(bot, RESOURCES.coal, PREP_COAL)) {
      await job.fetch({ resource: 'coal', count: 2 })
    } else {
      await craftPlanks(bot) // fuel for the furnace: the logs themselves are what turns into charcoal
      const smelt = job.nested = new Smelt(job.ctx, { charcoal: true, count: 1 })
      try {
        await smelt.run()
      } finally {
        smelt.close()
        job.nested = null
      }
    }
  }
  if (job.stopped) return
  if (!await craftTorches(bot).catch(() => false)) say('noTorches')
}

module.exports = { prepareTorches }
