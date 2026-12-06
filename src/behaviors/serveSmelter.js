const { goals } = require('mineflayer-pathfinder')
const { ContainerJob } = require('./job')
const { CHESTS, stacksOf } = require('./surveyHome')
const { withdrawFrom } = require('./takeFromChest')
const { nearestHome } = require('../memory/homeContents')
const { botDimension } = require('../movement/ownerLocator')
const { ACTIONS } = require('../actions')
const { sleep } = require('../delay')
const { RESOURCES } = require('../world/resources')
const { SLOTS, ORE_SLOTS, ITEMS_PER_COAL, smelterChests, tripFor } = require('../items/smelter')
const { countItems } = require('../items/inventory')
const { PICKAXE_RESERVE, hasPickaxe, pickaxeUsesLeft } = require('../items/pickaxe')
const { pickaxeToRepair } = require('../items/repair')
const { repairAtAnvil } = require('./repairPickaxe')

const MAX_ORE = 256 // taken from the home's chests in one go: four stacks
const RECHECK_MS = 120000 // nothing short: it looks again after this (16 ores take a blast furnace 80 s)
const PAUSE_STEP_MS = 500
const DRY_TRIPS = 2 // trips in a row that brought nothing: it stops serving

// "Obsługuj hutę": puts the raw iron, copper and gold it has (and ore blocks) into the smelter's
// chest for each, and as much coal into the coal chest as the ores waiting there need
// (src/items/smelter.js). What it doesn't carry it first takes from the chests of the home it is near — it
// puts its ores into its own chest on coming home — never from the smelter's chests. Still short, it
// digs what is missing and serves again (tripFor; params.trip: back from a trip, params.dry: how
// many trips in a row brought nothing); with nothing short it looks again later (params.waitMs). It
// goes on until another command. It never opens a furnace: the experience stays there for the player.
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
    if (this.params.waitMs) await this.pause(this.params.waitMs)
    if (this.stopped) return

    await this.fetchFromHome(chests)
    if (this.stopped) return

    const put = [] // [label, count] for the report
    const waiting = {} // slot → ores in its chest after filling it
    for (const slot of ORE_SLOTS.filter(slot => chests[slot])) {
      const filled = await this.fill(slot, chests[slot].position)
      if (this.stopped) return
      if (!filled) continue
      if (filled.put > 0) put.push([SLOTS[slot].label, filled.put])
      waiting[slot] = countItems(filled.inside, SLOTS[slot].inputs)
    }
    if (chests.other) { // diamonds, redstone…: no furnace takes them, they wait for the player
      const filled = await this.fill('other', chests.other.position)
      if (this.stopped) return
      if (filled?.put > 0) put.push([SLOTS.other.label, filled.put])
    }
    let fuel = null // what is in the coal chest after filling it
    if (chests.fuel) {
      // all its coal: what the waiting ores need, and the rest as a store for the next ones. It kept 4
      // for torches, until the player asked for all of it (Dec 5: "niech oddaje cały węgiel")
      const filled = await this.fill('fuel', chests.fuel.position)
      if (this.stopped) return
      if (filled?.put > 0) put.push([SLOTS.fuel.label, filled.put])
      fuel = filled?.inside ?? null
    }
    if (put.length > 0) say('smelterFilled', put)

    // It goes on until another command (Nov 22: "ma tę hutę obsługiwać w nieskończoność"): the task
    // manager queues followUps next, and any new command drops them. Short of ores or coal, it digs
    // them and serves again; with nothing short, it looks again in a while. Trips that bring nothing
    // DRY_TRIPS times running end it: the mine has no more, and it would dig in vain forever.
    const dry = this.params.trip && put.length === 0 ? (this.params.dry ?? 0) + 1 : 0
    if (dry >= DRY_TRIPS) return say('smelterNoOre')
    const trip = tripFor({ oreSlots: Object.keys(waiting), waiting, fuel })
    if (trip) await this.mendPickaxe()
    if (this.stopped) return
    if (trip && pickaxeWornOut(bot)) {
      // No trip with a pickaxe about to break: Collect would end it at once, empty-handed, and two such
      // trips said "Dwa razy nie znalazłem rud dla huty" and stopped serving (Dec 5). It says why, once,
      // and looks again in a while — given a new pickaxe, the next look goes digging.
      this.followUps = [{ action: ACTIONS.SERVE_SMELTER, params: { waitMs: RECHECK_MS, wornPickaxe: true } }]
      if (!this.params.wornPickaxe) say('smelterNeedsPickaxe')
      return
    }
    if (trip) {
      this.followUps = [
        { action: ACTIONS.COLLECT, params: trip },
        { action: ACTIONS.SERVE_SMELTER, params: { trip: true, dry } }
      ]
      return say('smelterTrip', Object.entries(trip.each).map(([key, count]) => `${count} ${RESOURCES[key].label}`), trip.deep !== undefined, Boolean(trip.first))
    }
    this.followUps = [{ action: ACTIONS.SERVE_SMELTER, params: { waitMs: RECHECK_MS } }]
    if (put.length === 0 && !this.params.waitMs) say('smelterStocked') // once, not every round
  }

  // Before a trip, a pickaxe half worn is mended on the anvil the player showed ("tu masz kowadło"),
  // with ingots from the chest under the smelter (Dec 6: "przed pęknięciem ma brać sztabki ze skrzyni
  // pod hutą i naprawiać kilof, jak wróci oddać rudy"). A repair that can't be done is said only when
  // the pickaxe is about to break, once: a half-worn one still goes digging, and comes back before
  // it breaks (Collect's PICKAXE_RESERVE). Waiting for a new pickaxe, it tries again every round: the
  // smelter makes ingots meanwhile.
  async mendPickaxe () {
    const { bot, places, say } = this.ctx
    if (!places.get('anvil') || !pickaxeToRepair(bot.inventory.items())) return
    let result
    try {
      result = await repairAtAnvil(this)
    } catch (err) {
      if (this.stopped) return
      console.log(`ServeSmelter: mending the pickaxe: ${err.message}`)
      this.close()
      result = { key: 'repairFailed', args: [] }
    }
    if (this.stopped) return
    if (result.key === 'pickaxeRepaired') return say(result.key, ...result.args)
    console.log(`ServeSmelter: the pickaxe not mended (${result.key} ${result.args.join(' ')})`)
    if (pickaxeWornOut(bot) && !this.params.wornPickaxe) say(result.key, ...result.args)
  }

  // Waits by the smelter before looking again; a stop ends it at once.
  async pause (ms) {
    const until = Date.now() + ms
    while (!this.stopped && Date.now() < until) await sleep(Math.min(PAUSE_STEP_MS, until - Date.now()))
  }

  // A chest over a furnace stands high. On Nov 22 one didn't open twice running (windowOpen timed out
  // after GoalNear), then opened at once the third time. Once more from where it can see the chest;
  // after that the chest is skipped. → the window, or null.
  async openChest (block, label) {
    const { bot, say } = this.ctx
    try {
      return await this.open(block)
    } catch (err) {
      if (this.stopped) return null
      const distance = bot.entity.position.offset(0, 1.62, 0).distanceTo(block.position.offset(0.5, 0.5, 0.5)).toFixed(1)
      console.log(`ServeSmelter: the chest for ${label} at ${block.position} didn't open (${err.message}); ` +
        `eyes ${distance} away, above it: ${bot.blockAt(block.position.offset(0, 1, 0))?.name}`)
    }
    try {
      await bot.pathfinder.goto(new goals.GoalLookAtBlock(block.position, bot.world, { reach: 4 }))
      if (this.stopped) return null
      return await this.open(block)
    } catch (err) {
      if (this.stopped) return null
      console.log(`ServeSmelter: the chest for ${label} didn't open again (${err.message})`)
      say('smelterCantOpen', label)
      return null
    }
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
    const window = this.window = await this.openChest(block, label)
    if (!window) return null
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
    const carried = names => countItems(this.ctx.bot.inventory.items(), names)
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
}

// A pickaxe it has, but too worn to dig with (Collect stops at PICKAXE_RESERVE uses). With none at
// all a trip still goes: Collect plans making one.
function pickaxeWornOut (bot) {
  return hasPickaxe(bot) && pickaxeUsesLeft(bot) < PICKAXE_RESERVE
}

module.exports = { ServeSmelter }
