const { resolveResource } = require('../resources')
const { weaponRank, isGear } = require('../equipment')
const { isTool, categoryOf } = require('../itemCategories')
const { isEdible } = require('../world')

// Better material first: "weź kilof" takes the best pickaxe it carries.
const MATERIALS = ['netherite', 'diamond', 'iron', 'golden', 'copper', 'stone', 'wooden']

// The inventory items a command names: { items: [names] } (any item by its Polish name),
// { resource } (drewno — any log) or { category } ("śmieci").
function matchingItems (bot, { items, resource, category } = {}) {
  const inventory = bot.inventory.items()
  if (items) return inventory.filter(item => items.includes(item.name))
  if (resource) {
    const drops = resolveResource(bot.registry, resource).drops
    return inventory.filter(item => drops.has(item.name))
  }
  if (category) return inventory.filter(item => categoryOf(item.name, bot.registry) === category)
  return []
}

// The best of several: a weapon by its damage, anything else by its material, then the biggest stack.
function bestItem (items) {
  const material = item => {
    const i = MATERIALS.findIndex(m => item.name.startsWith(`${m}_`))
    return i === -1 ? 0 : MATERIALS.length - i
  }
  return [...items].sort((a, b) => weaponRank(b) - weaponRank(a) || material(b) - material(a) || b.count - a.count)[0] ?? null
}

// "Weź miecz do ręki", "trzymaj kilof": the best item of those named goes into the hand.
// Answered at once, like "co robisz?" — the work goes on, though a task may take a tool of its own.
class Hold {
  constructor (ctx, params) {
    this.ctx = ctx
    this.params = params
  }

  start () {
    const { bot, say } = this.ctx
    const item = bestItem(matchingItems(bot, this.params))
    if (!item) return say('dontHave', this.params.label ?? 'tego')
    bot.equip(item, 'hand')
      .then(() => say('holding', this.params.label ?? item.name))
      .catch(err => console.log(`Hold failed: ${err.message}`))
  }
}

// "Wyrzuć ziemię", "wyrzuć śmieci": tosses what is named. Gear, tools and food only when named by
// themselves ("wyrzuć drewniany kilof"), never as part of a category.
class Drop {
  constructor (ctx, params) {
    this.ctx = ctx
    this.params = params
  }

  start () {
    this.run().catch(err => console.log(`Drop failed: ${err.message}`))
  }

  async run () {
    const { bot, say } = this.ctx
    const named = Boolean(this.params.items || this.params.resource)
    const items = matchingItems(bot, this.params)
      .filter(item => named || !(isGear(item.name) || isTool(item.name) || isEdible(item.name, bot.registry)))
    if (items.length === 0) return say('nothingToDrop')
    let dropped = 0
    for (const item of items) {
      await bot.tossStack(item)
      dropped += item.count
    }
    say('dropped', dropped)
  }
}

module.exports = { Hold, Drop, matchingItems, bestItem }
