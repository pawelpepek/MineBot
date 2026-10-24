const { resolveResource } = require('../resources')

const SEARCH_RADIUS = 32
const TREE_LEAVES_REACH = 3 // natural leaves this close to a log mean it's a tree, not a house wall

// Mines a resource with mineflayer-collectblock until the bot holds the requested amount more
// than when the task began, then finishes. One block at a time, so it can be interrupted
// between blocks; progress lives on the task, so a resumed task continues the count.
class Collect {
  constructor (ctx, task) {
    this.ctx = ctx
    this.task = task
    this.done = false
    this.stopped = false
  }

  start () {
    this.run()
      .catch(err => console.log(`Collect failed: ${err.message}`))
      .finally(() => {
        this.restoreMovements()
        this.done = true
      })
  }

  async run () {
    const { bot, say, movements } = this.ctx
    const { params } = this.task
    if (!params.resource) return say('whatToCollect')

    const resource = resolveResource(bot.registry, params.resource)
    const goal = params.count ?? resource.defaultCount
    const failed = this.task.failed ?? (this.task.failed = new Set())
    const progressAtStart = this.task.progress ?? 0
    const itemsAtStart = countItems(bot, resource.drops)
    if (progressAtStart === 0) say('collecting', resource.label)
    bot.pathfinder.setMovements(movements.mining)

    while (!this.stopped) {
      const collected = progressAtStart + countItems(bot, resource.drops) - itemsAtStart
      this.task.progress = collected
      if (collected >= goal) return say('collected', collected)
      if (bot.inventory.emptySlotCount() === 0) return say('inventoryFull')

      const block = this.nextTarget(resource, failed)
      if (!block) return say(collected > 0 ? 'collectedSome' : 'nothingToCollect', collected > 0 ? collected : resource.label)

      movements.mining.allowedTargets = new Set([block.position.toString()])
      try {
        await bot.collectBlock.collect(block)
      } catch (err) {
        if (this.stopped) return
        if (err.name === 'NoItem') return say(hasPickaxe(bot) ? 'needBetterTool' : 'needTool')
        failed.add(block.position.toString())
        console.log(`Collect: skipping ${block.name} at ${block.position} (${err.message})`)
      }
    }
  }

  nextTarget (resource, failed) {
    const { bot } = this.ctx
    const positions = bot.findBlocks({ matching: resource.blockIds, maxDistance: SEARCH_RADIUS, count: 64 })
    for (const position of positions) {
      if (failed.has(position.toString())) continue
      const block = bot.blockAt(position)
      if (resource.key === 'wood' && !isNaturalTree(bot, position)) continue
      return block
    }
    return null
  }

  restoreMovements () {
    const { bot, movements } = this.ctx
    movements.mining.allowedTargets = new Set()
    bot.pathfinder.setMovements(movements.companion)
  }

  stop () {
    this.stopped = true
    this.ctx.bot.collectBlock.cancelTask().catch(() => {})
    this.restoreMovements()
  }
}

function countItems (bot, names) {
  return bot.inventory.items().filter(item => names.has(item.name)).reduce((sum, item) => sum + item.count, 0)
}

function hasPickaxe (bot) {
  return bot.inventory.items().some(item => item.name.endsWith('_pickaxe'))
}

// Natural leaves are not persistent; leaves a player places are. A log with natural leaves
// around and above it belongs to a tree.
function isNaturalTree (bot, logPosition) {
  for (let dy = 0; dy <= 6; dy++) {
    for (let dx = -TREE_LEAVES_REACH; dx <= TREE_LEAVES_REACH; dx++) {
      for (let dz = -TREE_LEAVES_REACH; dz <= TREE_LEAVES_REACH; dz++) {
        const block = bot.blockAt(logPosition.offset(dx, dy, dz))
        if (block?.name.endsWith('_leaves') && block.getProperties().persistent === false) return true
      }
    }
  }
  return false
}

module.exports = { Collect, isNaturalTree, countItems }
