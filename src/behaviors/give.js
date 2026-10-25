const { goals } = require('mineflayer-pathfinder')
const { ownerEntity } = require('../world')
const { resolveResource } = require('../resources')
const { itemsToGive } = require('../inventory')

const HAND_OVER_DISTANCE = 2

// Walks up to the owner and throws them the items of a resource — or, with no resource named
// ("daj mi wszystko"), everything except what it keeps: armor, shield, weapons, food and tools
// (src/inventory.js). What it wears isn't in the inventory list, so it's never given either.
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
    const items = this.params.resource
      ? bot.inventory.items().filter(item => resolveResource(bot.registry, this.params.resource).drops.has(item.name))
      : itemsToGive(bot.inventory.items(), bot.registry)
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
