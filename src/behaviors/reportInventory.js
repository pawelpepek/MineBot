const { summarize } = require('../inventory')
const { categoryOf } = require('../itemCategories')
const { tellItems, legendCommand } = require('../chat')
const { resolveResource } = require('../resources')
const { polishName } = require('../itemNames')

// Which item categories (src/itemCategories.js) each question lists. Junk is never listed, nor
// what the bot wears — only what it carries.
const LISTED = {
  all: ['gear', 'valuable', 'food', 'common', 'other'], // "co masz?"
  valuable: ['valuable'], // "jakie masz rudy?"
  food: ['food'], // "masz jedzenie?"
  other: ['common', 'other'] // "jakie masz inne przedmioty?"
}

// One message key per question: say() holds back a key repeated within seconds, and
// "masz jedzenie?" right after "jakie masz rudy?" must still be answered.
const SPOKEN = { all: 'inventoryAll', valuable: 'inventoryValuable', food: 'inventoryFood', other: 'inventoryOther' }

// A short spoken answer, and the list — coloured by kind — sent to the owner only (/tellraw).
// Item names in the list are the game's Polish ones when the language file is there (src/itemNames.js).
class ReportInventory {
  constructor (ctx, params = {}) {
    this.ctx = ctx
    this.category = LISTED[params.category] ? params.category : 'all'
    this.resource = params.resource ?? null
    this.items = params.items ?? null
    this.label = params.label
    this.done = false
  }

  start () {
    const { bot, owner, say } = this.ctx
    if (this.items) { // "masz pochodnie?": the named items and how many of each
      const names = new Set(this.items)
      const held = summarize(bot.inventory.items().filter(item => names.has(item.name)))
      if (held.length === 0) say('dontHave', this.label)
      else say('haveItems', held.map(({ name, displayName, count }) => `${(polishName(name) ?? displayName).toLowerCase()} (${count})`))
      this.done = true
      return
    }
    if (this.resource) {
      say('inventoryCount', countResource(bot, this.resource), resolveResource(bot.registry, this.resource).label)
      this.done = true
      return
    }
    const listed = new Set(LISTED[this.category])
    const items = summarize(bot.inventory.items().filter(item => listed.has(categoryOf(item.name, bot.registry))))
    say(SPOKEN[this.category], items.length)
    if (items.length > 0) {
      tellItems(bot, owner, 'Mam: ', items)
      if (this.category === 'all') bot.chat(legendCommand(owner))
    }
    this.done = true
  }

  stop () {}
}

// "Ile masz żelaza?": what mining it drops (raw iron), the ore blocks themselves (silk touch) and,
// for metals, ingots — all of it is "żelazo" to the player.
function countResource (bot, key) {
  const resource = resolveResource(bot.registry, key)
  const names = new Set([...resource.drops, ...resource.blockIds.map(id => bot.registry.blocks[id].name), `${key}_ingot`])
  return bot.inventory.items().filter(item => names.has(item.name)).reduce((sum, item) => sum + item.count, 0)
}

module.exports = { ReportInventory, countResource }
