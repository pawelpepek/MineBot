const { ContainerJob } = require('./job')
const { CHESTS } = require('./surveyHome')
const { withdrawFrom } = require('./takeFromChest')
const { botDimension } = require('../movement/ownerLocator')
const { nearestHome } = require('../memory/homeContents')
const { sleep } = require('../delay')
const { ORE_SLOTS, placeKey } = require('../items/smelter')
const { countItems } = require('../items/inventory')
const { ANVILS, REPAIR_MATERIALS, TOO_EXPENSIVE, repairUnits, repairLevels, pickaxeToRepair } = require('../items/repair')

const RESULT_MS = 5000 // the server puts the mended pickaxe into the anvil's output slot
const POLL_MS = 100
const UNDER_SMELTER = { side: 2, below: 6 } // the ingot chest: under the furnaces, fed by hoppers

// "Napraw kilof": mends the most worn pickaxe on the anvil shown with "tu masz kowadło". ServeSmelter
// does the same before a trip, with its pickaxe half worn (repairAtAnvil).
class RepairPickaxe extends ContainerJob {
  constructor (ctx, params) {
    super(ctx, params)
    this.failedMessage = 'repairFailed'
  }

  async run () {
    const result = await repairAtAnvil(this, { minWear: 0 })
    if (this.stopped) return
    if (result.key === 'pickaxeRepaired') return this.ctx.say(result.key, ...result.args)
    this.fail(result.key, 'nie naprawiłem kilofu', ...result.args)
  }
}

// For a ContainerJob: takes the ingots a pickaxe needs (from the chest under the smelter), walks to
// the anvil and mends it there. Says nothing itself. → { key, args }: the message saying how it went,
// 'pickaxeRepaired' when it did.
async function repairAtAnvil (job, { minWear } = {}) {
  const { bot, places } = job.ctx
  const anvil = places.get('anvil')
  if (!anvil) return { key: 'noAnvil', args: [] }
  if (anvil.dimension !== botDimension(bot)) return { key: 'anvilElsewhere', args: [] }
  const pickaxe = pickaxeToRepair(bot.inventory.items(), { minWear })
  if (!pickaxe) return { key: 'pickaxeFine', args: [] }
  const material = REPAIR_MATERIALS[pickaxe.name]
  // the levels first: without them the ingots would be fetched in vain
  const levels = repairLevels(pickaxe)
  if (levels >= TOO_EXPENSIVE) return { key: 'repairTooExpensive', args: [] }
  if (bot.experience.level < levels) return { key: 'repairNoLevels', args: [bot.experience.level, levels] }

  const wanted = repairUnits(pickaxe)
  const carried = () => countItems(bot.inventory.items(), [material.name])
  if (carried() < wanted) await takeIngots(job, material.name, wanted - carried())
  if (job.stopped) return { key: 'repairFailed', args: [] }
  const units = Math.min(wanted, carried())
  if (units === 0) return { key: 'repairNoIngots', args: [material.label] }

  await job.goNear(anvil.position, 3)
  if (job.stopped) return { key: 'repairFailed', args: [] }
  const block = bot.blockAt(anvil.position)
  if (!block || !ANVILS.includes(block.name)) { // used up (an anvil breaks after some 25 uses), or taken away
    places.remove('anvil')
    return { key: 'anvilGone', args: [] }
  }
  const before = { name: pickaxe.name, damage: pickaxe.durabilityUsed }
  const window = await job.open(block, { anvil: true })
  try {
    await mend(bot, window, before, material.name, units)
  } finally {
    job.close() // what stayed in the anvil's slots goes back into the inventory
  }
  await sleep(500) // the inventory after the close
  const mended = bot.inventory.items().find(item => item.name === before.name && item.durabilityUsed < before.damage)
  if (!mended) return { key: 'repairFailed', args: [] }
  console.log(`Repair: ${before.name} mended on the anvil with ${units} ${material.name}, ` +
    `${before.damage} → ${mended.durabilityUsed} used, ${bot.experience.level} levels left`)
  return { key: 'pickaxeRepaired', args: [units, mended.maxDurability - mended.durabilityUsed] }
}

// In an open anvil: the pickaxe into the left slot, the ingots into the right one, and the mended
// pickaxe out of the result slot. Mineflayer's own anvil.combine() reckons the cost itself, from the
// pre-1.20.5 item format; the server's own cost comes as the window's property 0. Throws when the
// anvil gives nothing or asks for more levels than the bot has.
async function mend (bot, window, pickaxe, material, units) {
  let levels = null
  const onProperty = packet => {
    if (packet.windowId === window.id && packet.property === 0) levels = packet.value
  }
  bot._client.on('craft_progress_bar', onProperty)
  try {
    const from = window.slots.findIndex((item, slot) => slot >= window.inventoryStart && item?.name === pickaxe.name &&
      item.durabilityUsed === pickaxe.damage)
    if (from < 0) throw new Error(`no ${pickaxe.name} in the anvil's window`)
    await bot.moveSlotItem(from, 0)
    await bot.transfer({
      window,
      itemType: bot.registry.itemsByName[material].id,
      metadata: null,
      count: units,
      sourceStart: window.inventoryStart,
      sourceEnd: window.inventoryEnd,
      destStart: 1,
      destEnd: 2
    })
    if (!await until(() => window.slots[2], RESULT_MS)) throw new Error('the anvil gave no result')
    await until(() => levels !== null, 1000)
    if (levels !== null && bot.game.gameMode !== 'creative' && bot.experience.level < levels) {
      throw new Error(`the anvil asks ${levels} levels, the bot has ${bot.experience.level}`)
    }
    await bot.putAway(2)
  } finally {
    bot._client.removeListener('craft_progress_bar', onProperty)
  }
}

async function until (check, ms) {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await sleep(POLL_MS)
  return Boolean(check())
}

// Ingots from the chest under the smelter (hoppers carry the furnaces' ingots there: what the
// survey of the home saw is old by now, so it looks there itself); with no smelter known, from the
// chests of the home it is near that had them. → how many it took.
async function takeIngots (job, name, wanted) {
  const names = new Set([name])
  let taken = 0
  for (const chest of ingotChests(job, name)) {
    if (taken >= wanted || job.stopped) break
    try {
      taken += await withdrawFrom(job, chest, names, wanted - taken)
    } catch (err) {
      if (job.stopped) break
      console.log(`Repair: taking ${name} from the chest at ${chest.x} ${chest.y} ${chest.z}: ${err.message}`)
      job.close()
    }
  }
  if (taken > 0) console.log(`Repair: took ${taken} ${name}`)
  return taken
}

// The chests to take ingots from, as { x, y, z }: those under the smelter's ore chests (not the
// smelter's own chests), else those of the home it is near that had `name` when last seen.
function ingotChests (job, name) {
  const { bot, places } = job.ctx
  const smelter = ORE_SLOTS.map(slot => places.get(placeKey(slot))).filter(place => place && place.dimension === botDimension(bot))
  const own = new Set(['iron', 'copper', 'gold', 'fuel', 'other']
    .map(slot => places.get(placeKey(slot))?.position).filter(Boolean).map(key))
  if (smelter.length > 0) {
    const under = new Map()
    for (const { position: top } of smelter) {
      for (const chest of chestsUnder(job, top)) {
        if (!own.has(key(chest))) under.set(key(chest), chest)
      }
    }
    if (under.size > 0) return [...under.values()]
  }
  const near = nearestHome(job.ctx)
  return (near?.contents.chests ?? []).filter(chest => !own.has(key(chest)) && chest.items.some(item => item.name === name))
}

// Chests below a smelter chest: seen if the bot is near, else as the survey of the home noted them.
function chestsUnder (job, top) {
  const { bot } = job.ctx
  const { side, below } = UNDER_SMELTER
  const isUnder = ({ x, y, z }) => Math.abs(x - top.x) <= side && Math.abs(z - top.z) <= side && y < top.y - 1 && y >= top.y - below
  const ids = CHESTS.map(chest => bot.registry.blocksByName[chest]?.id).filter(id => id !== undefined)
  const seen = bot.findBlocks?.({ matching: ids, point: top, maxDistance: below + side, count: 16 }) ?? []
  const surveyed = nearestHome(job.ctx)?.contents.chests ?? []
  return [...seen.map(({ x, y, z }) => ({ x, y, z })), ...surveyed].filter(isUnder)
}

const key = ({ x, y, z }) => `${x},${y},${z}`

module.exports = { RepairPickaxe, repairAtAnvil }
