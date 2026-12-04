const { Job } = require('./job')
const { ownerEntity, isEdible } = require('../world/world')
const { resolveResource } = require('../world/resources')
const { itemsToGive, surplusFood, summarize } = require('../items/inventory')
const { categoryOf } = require('../items/itemCategories')

const HAND_OVER_DISTANCE = 2

// Walks up to the owner and throws them the items of a resource or the items named — or, with nothing named
// ("daj mi wszystko"), everything except what it keeps: armor, shield, weapons, tools and 16 pieces
// of food (src/items/inventory.js). What it wears isn't in the inventory list, so it's never given either.
class Give extends Job {
  async run () {
    const { bot, owner, say } = this.ctx
    const { resource, items: named, label, category } = this.params
    const wanted = named
      ? new Set(named) // "daj mi pochodnie": items by their names in the game (src/items/itemNames.js)
      : resource ? resolveResource(bot.registry, resource).drops : null
    const items = category // "daj mi rudy": the valuables, as "jakie masz rudy?" lists them
      ? bot.inventory.items().filter(item => categoryOf(item.name, bot.registry) === category)
      : wanted
        ? bot.inventory.items().filter(item => wanted.has(item.name))
        : itemsToGive(bot.inventory.items(), bot.registry)
    const food = category || wanted ? [] : surplusFood(bot.inventory.items(), bot.registry)
    if (items.length === 0 && food.length === 0) {
      if (category) return say('inventoryValuable', 0)
      if (named) return say('dontHave', label)
      // "Nie mam nic do oddania" with bread in its pack sounded like a bug: it says what it keeps (Nov 9)
      const kept = wanted ? [] : summarize(bot.inventory.items().filter(item => isEdible(item.name, bot.registry)))
      console.log(`Give: nothing above what it keeps; food: ${JSON.stringify(kept.map(({ name, count }) => [name, count]))}`)
      const total = kept.reduce((sum, { count }) => sum + count, 0)
      return total > 0 ? say('keepingFood', total) : say('nothingToGive')
    }

    const target = ownerEntity(bot, owner)
    if (!target) return say('cantSeeYou')
    await this.goNear(target.position, HAND_OVER_DISTANCE)
    if (this.stopped) return

    await bot.lookAt(target.position.offset(0, target.height ?? 1.6, 0), true)
    for (const item of items) {
      if (this.stopped) return
      await bot.tossStack(item)
    }
    for (const { name, count } of food) {
      if (this.stopped) return
      await bot.toss(bot.registry.itemsByName[name].id, null, count)
    }
    say('giving')
  }
}

module.exports = { Give }
