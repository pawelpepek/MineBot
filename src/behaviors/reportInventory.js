const { summarize } = require('../items/inventory')
const { categoryOf } = require('../items/itemCategories')
const { tellItems, legendCommand } = require('../chat')
const { resolveResource } = require('../world/resources')
const { polishName } = require('../items/itemNames')
const { countOf } = require('../plans/conditions')
const { Job } = require('./job')

// Which item categories (src/items/itemCategories.js) each question lists. Junk is never listed, nor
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
// Item names in the list are the game's Polish ones when the language file is there (src/items/itemNames.js).
class ReportInventory extends Job {
  constructor (ctx, params = {}) {
    super(ctx, params)
    this.category = LISTED[params.category] ? params.category : 'all'
    this.resource = params.resource ?? null
    this.items = params.items ?? null
    this.label = params.label
  }

  // Said at once: start() answers before it returns.
  async run () {
    const { bot, owner, say } = this.ctx
    if (this.items) { // "masz pochodnie?": the named items and how many of each
      const names = new Set(this.items)
      const held = summarize(bot.inventory.items().filter(item => names.has(item.name)))
      if (held.length === 0) say('dontHave', this.label)
      else say('haveItems', held.map(({ name, displayName, count }) => `${(polishName(name) ?? displayName).toLowerCase()} (${count})`))
      return
    }
    if (this.resource) {
      // "Ile masz żelaza?": raw iron, the ore blocks (silk touch) and ingots are all "żelazo" (src/plans/conditions.js)
      return say('inventoryCount', countOf({ resource: this.resource }, bot.inventory.items(), bot.registry), resolveResource(bot.registry, this.resource).label)
    }
    const listed = new Set(LISTED[this.category])
    const items = summarize(bot.inventory.items().filter(item => listed.has(categoryOf(item.name, bot.registry))))
    say(SPOKEN[this.category], items.length)
    if (items.length > 0) {
      tellItems(bot, owner, 'Mam: ', items)
      if (this.category === 'all') bot.chat(legendCommand(owner))
    }
  }
}

module.exports = { ReportInventory }
