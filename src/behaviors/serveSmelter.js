const { ContainerJob } = require('./job')
const { CHESTS, stacksOf } = require('./surveyHome')
const { withdrawFrom } = require('./takeFromChest')
const { nearestHome } = require('../homeContents')
const { botDimension } = require('../ownerLocator')
const { SLOTS, ORE_SLOTS, ITEMS_PER_COAL, smelterChests, countOf, coalNeeded } = require('../smelter')

const MAX_ORE = 256 // taken from the home's chests in one go: four stacks

// "Obsługuj hutę": puts the raw iron, copper and gold it has (and ore blocks) into the smelter's
// chest for each, and as much coal into the coal chest as the ores waiting there need
// (src/smelter.js). What it doesn't carry it first takes from the chests of the home it is near — it
// puts its ores into its own chest on coming home — never from the smelter's chests. It never opens
// a furnace: the experience stays there for the player.
class ServeSmelter extends ContainerJob {
  constructor (ctx, params) {
    super(ctx, params)
    this.failedMessage = 'smelterFailed'
  }

  async run () {
    const { bot, places, say } = this.ctx
    const known = smelterChests(places)
    if (Object.keys(known).length === 0) return this.fail('noSmelter', 'nie znam huty')
    const chests = Object.fromEntries(Object.entries(known).filter(([, place]) => place.dimension === botDimension(bot)))
    if (Object.keys(chests).length === 0) return this.fail('smelterElsewhere', 'huta jest w innym wymiarze')

    await this.fetchFromHome(chests)
    if (this.stopped) return

    const put = [] // [label, count] for the report
    let waiting = 0 // ores in the ore chests after filling them
    for (const slot of ORE_SLOTS.filter(slot => chests[slot])) {
      const filled = await this.fill(slot, chests[slot].position)
      if (this.stopped) return
      if (!filled) continue
      if (filled.put > 0) put.push([SLOTS[slot].label, filled.put])
      waiting += countOf(filled.inside, SLOTS[slot].inputs)
    }
    let missingCoal = 0
    if (chests.fuel) {
      const filled = await this.fill('fuel', chests.fuel.position, inside => coalNeeded(waiting, inside))
      if (this.stopped) return
      if (filled?.put > 0) put.push([SLOTS.fuel.label, filled.put])
      if (filled) missingCoal = coalNeeded(waiting, filled.inside)
    }
    say(put.length > 0 ? 'smelterFilled' : 'nothingForSmelter', put)
    if (missingCoal > 0) say('smelterLowOnCoal', missingCoal)
  }

  // Puts what it carries for `slot` into that chest, at most `limit(what is inside)` of it.
  // → { put, inside } (inside: [{ name, count }] after), or null when the chest isn't there.
  async fill (slot, position, limit = () => Infinity) {
    const { bot, say } = this.ctx
    const { label, inputs } = SLOTS[slot]
    const items = bot.inventory.items().filter(item => inputs.includes(item.name))
    await this.goNear(position)
    if (this.stopped) return null
    const block = bot.blockAt(position)
    if (!block || !CHESTS.includes(block.name)) {
      say('smelterChestGone', label)
      return null
    }
    const window = this.window = await bot.openContainer(block)
    let left = limit(stacksOf(window.containerItems()))
    let put = 0
    for (const item of items) {
      if (this.stopped || left <= 0) break
      const count = Math.min(item.count, left)
      try {
        await window.deposit(item.type, null, count)
      } catch (err) {
        console.log(`ServeSmelter: ${item.name} didn't fit (${err.message})`)
        say('smelterChestFull', label)
        break
      }
      put += count
      left -= count
    }
    const inside = stacksOf(window.containerItems())
    this.close()
    return { put, inside }
  }

  // Ores for the chests there are, and the coal they need beyond what it carries, from the chests of
  // the home it is near. A full inventory ends it: it serves with what it has.
  async fetchFromHome (chests) {
    const near = nearestHome(this.ctx)
    if (!near) return
    const ores = ORE_SLOTS.filter(slot => chests[slot]).flatMap(slot => SLOTS[slot].inputs)
    const smelterOwn = chest => Object.values(chests).some(({ position: p }) => p.x === chest.x && p.y === chest.y && p.z === chest.z)
    const sources = near.contents.chests.filter(chest => !smelterOwn(chest))
    const carried = names => countOf(this.ctx.bot.inventory.items(), names)
    try {
      await this.takeAll(sources, ores, MAX_ORE - carried(ores))
      if (chests.fuel && !this.stopped) {
        const coal = Math.ceil(carried(ores) / ITEMS_PER_COAL) - carried(SLOTS.fuel.inputs)
        await this.takeAll(sources, SLOTS.fuel.inputs, coal)
      }
    } catch (err) {
      if (this.stopped) return
      console.log(`ServeSmelter: taking from the home's chests: ${err.message}`)
      this.close()
    }
  }

  async takeAll (sources, names, wanted) {
    const set = new Set(names)
    for (const chest of sources.filter(chest => chest.items.some(item => set.has(item.name)))) {
      if (wanted <= 0 || this.stopped) return
      wanted -= await withdrawFrom(this, chest, set, wanted)
    }
  }

  // why goes to a plan's repair (the task manager reads failed).
  fail (message, why) {
    this.ctx.say(message)
    this.failed = why
  }
}

module.exports = { ServeSmelter }
