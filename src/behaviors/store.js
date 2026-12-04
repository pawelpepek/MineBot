const { ContainerJob } = require('./job')
const { CHESTS } = require('./surveyHome')
const { itemsToGive } = require('../items/inventory')
const { categoryOf } = require('../items/itemCategories')
const { resolveResource } = require('../world/resources')
const { botDimension } = require('../movement/ownerLocator')

const KEPT = new Set(['torch']) // it lights its way with them
// Back home it empties its pockets: everything but its gear, tools, food, torches, the bow with
// arrows and common blocks (stone, cobblestone, dirt…: a chest full of them is clutter).
const KEPT_AT_HOME = new Set(['torch', 'bow', 'crossbow', 'arrow', 'spectral_arrow', 'tipped_arrow'])
const HOME_CHEST_RADIUS = 32 // a chest further from home isn't the home's: no detour after "wróć do domu"

// "Odłóż rzeczy do skrzyni": walks to its chest ("tu jest twoja skrzynia") and puts in what it has
// gathered — not the gear, tools and food it keeps (src/items/inventory.js), not its torches, and not
// common blocks (cobblestone, dirt…) unless asked: "odłóż wszystko" puts those in too, and
// "odłóż kamień do skrzyni" puts in just that. A full chest is said, not worked around.
// params.home: the bot came home ("wróć do domu", "prowadź do domu") and puts in everything but
// what it keeps for work and fights (KEPT_AT_HOME) and common blocks; quietly, when there's nothing to put in.
class Store extends ContainerJob {
  async run () {
    const { bot, say, places } = this.ctx
    const place = places?.get('chest')
    if (!place) return say('noChest')
    if (place.dimension !== botDimension(bot)) return say('chestElsewhere')
    const items = this.toStore()
    if (items.length === 0) return this.params.home ? undefined : say('nothingToStore')
    if (this.params.home) say('storingAtHome')

    await this.goNear(place.position)
    if (this.stopped) return
    const chest = bot.blockAt(place.position)
    if (!chest || !CHESTS.includes(chest.name)) return say('chestGone')

    const window = this.window = await bot.openContainer(chest)
    let stored = 0
    for (const item of items) {
      if (this.stopped) return
      try {
        await window.deposit(item.type, null, item.count)
        stored++
      } catch (err) {
        console.log(`Store: ${item.name} didn't fit (${err.message})`)
        this.close()
        return say('chestFull', stored)
      }
    }
    this.close()
    say('stored', stored)
  }

  // What goes in: the named items, or what it gathered — with common blocks only when asked for all.
  toStore () {
    const { bot } = this.ctx
    const { resource, items: named, all, home } = this.params
    const inventory = bot.inventory.items()
    if (named) return inventory.filter(item => named.includes(item.name))
    if (resource) return inventory.filter(item => resolveResource(bot.registry, resource).drops.has(item.name))
    return itemsToGive(inventory, bot.registry)
      .filter(item => !(home ? KEPT_AT_HOME : KEPT).has(item.name))
      .filter(item => all || categoryOf(item.name, bot.registry) !== 'common')
  }
}

// Whether the bot has a chest by the home it came to (its key in places: "home", "home2"…), in the
// same dimension, to empty its pockets into. It has one chest: by another home there's no detour.
function chestByHome (places, key = 'home') {
  const chest = places?.get('chest')
  const home = places?.get(key)
  return Boolean(chest && home && chest.dimension === home.dimension &&
    chest.position.distanceTo(home.position) <= HOME_CHEST_RADIUS)
}

module.exports = { Store, chestByHome }
