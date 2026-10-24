const { goals } = require('mineflayer-pathfinder')
const { ownerEntity } = require('../world')
const { RESOURCES, resolveResource } = require('../resources')

const HAND_OVER_DISTANCE = 2

// Walks up to the owner and throws them the items of a resource — or, with no resource named,
// everything it has collected (never its tools, armor or food).
class Give {
  constructor (ctx, params) {
    this.ctx = ctx
    this.params = params
    this.done = false
    this.stopped = false
  }

  start () {
    this.run()
      .catch(err => console.log(`Give failed: ${err.message}`))
      .finally(() => { this.done = true })
  }

  async run () {
    const { bot, owner, say } = this.ctx
    const keys = this.params.resource ? [this.params.resource] : Object.keys(RESOURCES)
    const names = new Set(keys.flatMap(key => [...resolveResource(bot.registry, key).drops]))
    const items = bot.inventory.items().filter(item => names.has(item.name))
    if (items.length === 0) return say('nothingToGive')

    const target = ownerEntity(bot, owner)
    if (!target) return say('cantSeeYou')
    const { x, y, z } = target.position
    await bot.pathfinder.goto(new goals.GoalNear(x, y, z, HAND_OVER_DISTANCE))
    if (this.stopped) return

    await bot.lookAt(target.position.offset(0, target.height ?? 1.6, 0), true)
    for (const item of items) {
      if (this.stopped) return
      await bot.tossStack(item)
    }
    say('giving')
  }

  stop () {
    this.stopped = true
    this.ctx.bot.pathfinder.setGoal(null)
  }
}

module.exports = { Give }
