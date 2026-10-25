const { summarize } = require('../inventory')
const { categoryOf } = require('../itemCategories')
const { tellItems, legendCommand } = require('../chat')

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
// Item names are the game's English ones: minecraft-data has no Polish names, and the voice would
// garble them anyway.
class ReportInventory {
  constructor (ctx, params = {}) {
    this.ctx = ctx
    this.category = LISTED[params.category] ? params.category : 'all'
    this.done = false
  }

  start () {
    const { bot, owner, say } = this.ctx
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

module.exports = { ReportInventory }
