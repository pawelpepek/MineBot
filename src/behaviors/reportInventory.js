const { wornItems } = require('../equipment')
const { summarize, chatLines } = require('../inventory')

// "Co masz?": a short spoken summary, and the full list in game chat (item names are the game's
// English ones — minecraft-data has no Polish names, and the voice would garble them anyway).
class ReportInventory {
  constructor (ctx) {
    this.ctx = ctx
    this.done = false
  }

  start () {
    const { bot, say } = this.ctx
    const carried = summarize(bot.inventory.items())
    const worn = Object.values(wornItems(bot)).filter(Boolean)
    if (carried.length === 0 && worn.length === 0) {
      say('emptyInventory')
    } else {
      say('inventorySummary', carried.length)
      const lines = [...chatLines('Mam: ', carried), ...chatLines('Na sobie: ', summarize(worn))]
      for (const line of lines) bot.chat(line)
    }
    this.done = true
  }

  stop () {}
}

module.exports = { ReportInventory }
