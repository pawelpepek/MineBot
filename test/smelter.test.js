const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { SetSmelter } = require('../src/behaviors/setSmelter')
const { ServeSmelter } = require('../src/behaviors/serveSmelter')
const { coalNeeded, smelterSlot, tripFor } = require('../src/items/smelter')
const { parseCommand } = require('../src/commands/chatParser')
const { normalize } = require('../src/commands/normalize')
const { ACTIONS } = require('../src/actions')
const registry = require('prismarine-registry')('1.21.11')

const IRON = new Vec3(0, 67, 0)
const COPPER = new Vec3(2, 67, 0)
const GOLD = new Vec3(4, 67, 0)
const COAL = new Vec3(-1, 67, 1)
const OTHER = new Vec3(6, 67, 0)
const HOME_CHEST = new Vec3(10, 64, 5)
const OVERWORLD = 'overworld'

function places (initial = {}) {
  const map = new Map(Object.entries(initial))
  return { get: name => map.get(name) ?? null, set: (name, position, dimension) => map.set(name, { position, dimension }), remove: name => map.delete(name), all: () => [...map].map(([name, place]) => ({ name, ...place })), map }
}

const smelter = (slots = { iron: IRON, copper: COPPER, gold: GOLD, fuel: COAL }) =>
  Object.fromEntries(Object.entries(slots).map(([slot, position]) => [`smelter_${slot}`, { position, dimension: OVERWORLD }]))

// A bot by the smelter: `carried` in its pockets, `chests` (key → [[name, count]]) the chests there
// are, at most `room` stacks each.
function smelterBot (carried, chests, { room = 27 } = {}) {
  const inventory = carried.map(([name, count]) => ({ name, count, type: registry.itemsByName[name].id }))
  const contents = new Map(Object.entries(chests).map(([key, items]) => [key, items.map(([name, count]) => ({ name, count }))]))
  const positions = { iron: IRON, copper: COPPER, gold: GOLD, fuel: COAL, other: OTHER, home: HOME_CHEST }
  const keyAt = pos => Object.keys(positions).find(key => positions[key].equals(pos) && contents.has(key))
  const fromInventory = (name, count) => {
    const item = inventory.find(i => i.name === name)
    item.count -= count
    if (item.count === 0) inventory.splice(inventory.indexOf(item), 1)
  }
  const toInventory = (name, count) => {
    const item = inventory.find(i => i.name === name)
    if (item) item.count += count
    else inventory.push({ name, count, type: registry.itemsByName[name].id })
  }
  const opened = []
  const bot = {
    registry,
    game: { dimension: 'minecraft:overworld' },
    entity: { position: new Vec3(0, 64, -2) },
    inventory: { items: () => inventory },
    pathfinder: { goto: async () => {}, setGoal () {} },
    blockAt: pos => keyAt(pos) ? { name: 'chest', position: pos } : { name: 'air', position: pos },
    openContainer: async block => {
      const key = keyAt(block.position)
      opened.push(key)
      const items = contents.get(key)
      return {
        containerItems: () => items.map(item => ({ ...item })),
        async deposit (type, meta, count) {
          const name = registry.items[type].name
          if (items.length >= room) throw new Error('destination full')
          items.push({ name, count })
          fromInventory(name, count)
        },
        async withdraw (type, meta, count) {
          const name = registry.items[type].name
          const item = items.find(i => i.name === name)
          item.count -= count
          if (item.count === 0) items.splice(items.indexOf(item), 1)
          toInventory(name, count)
        },
        close () {}
      }
    }
  }
  return { bot, contents, inventory, opened }
}

const total = (items, name) => items.filter(i => i.name === name).reduce((sum, i) => sum + i.count, 0)

async function run (Behavior, ctx, params = {}) {
  const said = []
  const behavior = new Behavior({ say: (...args) => said.push(args), ...ctx }, params)
  behavior.start()
  for (let i = 0; i < 100 && !behavior.done; i++) await new Promise(resolve => setImmediate(resolve))
  for (let i = 0; i < 40 && !behavior.done; i++) await new Promise(resolve => setTimeout(resolve, 25)) // a round that waits first
  assert.ok(behavior.done)
  return { said, behavior }
}

test('the smelter commands', () => {
  assert.deepStrictEqual(parseCommand('To jest skrzynia na żelazo.'), { action: ACTIONS.SET_SMELTER, params: { slot: 'iron' } })
  assert.deepStrictEqual(parseCommand('tu jest skrzynia na rudę złota'), { action: ACTIONS.SET_SMELTER, params: { slot: 'gold' } })
  assert.deepStrictEqual(parseCommand('to skrzynia na miedź'), { action: ACTIONS.SET_SMELTER, params: { slot: 'copper' } })
  assert.deepStrictEqual(parseCommand('To beczka na węgiel do huty.'), { action: ACTIONS.SET_SMELTER, params: { slot: 'fuel' } })
  assert.deepStrictEqual(parseCommand('zapomnij skrzynię na węgiel'), { action: ACTIONS.SET_SMELTER, params: { slot: 'fuel', clear: true } })
  assert.deepStrictEqual(parseCommand('Zapomnij hutę.'), { action: ACTIONS.SET_SMELTER, params: { clear: true } })
  assert.deepStrictEqual(parseCommand('Obsługuj hutę metali.'), { action: ACTIONS.SERVE_SMELTER, params: {} })
  assert.deepStrictEqual(parseCommand('zanieś rudy do huty'), { action: ACTIONS.SERVE_SMELTER, params: {} })
  for (const heard of ['Obsługuj piec hutniczy.', 'Obsługuj pies chutniczy.', 'Obsługuj piec krupniczy.', 'obsłuż piece']) {
    assert.deepStrictEqual(parseCommand(heard), { action: ACTIONS.SERVE_SMELTER, params: {} }, heard)
  }
})

test('the chest commands are what they were', () => {
  assert.deepStrictEqual(parseCommand('Tu jest twoja skrzynia.'), { action: ACTIONS.SET_CHEST, params: {} })
  assert.deepStrictEqual(parseCommand('zapomnij skrzynię'), { action: ACTIONS.SET_CHEST, params: { clear: true } })
  assert.deepStrictEqual(parseCommand('włóż żelazo do skrzyni na żelazo'), { action: ACTIONS.STORE, params: { resource: 'iron' } })
  assert.strictEqual(parseCommand('tu jest skrzynia na dole')?.action, ACTIONS.SET_CHEST)
  assert.notStrictEqual(parseCommand('ile masz skrzyń na żelazo?')?.action, ACTIONS.SET_SMELTER)
  assert.strictEqual(parseCommand('przetop żelazo w piecu hutniczym')?.action, ACTIONS.SMELT)
})

test('which smelter chest a command names', () => {
  assert.strictEqual(smelterSlot(normalize('na paliwo')), 'fuel')
  assert.strictEqual(smelterSlot(normalize('na węgiel drzewny')), 'fuel')
  assert.strictEqual(smelterSlot(normalize('na kamień')), null)
  assert.strictEqual(smelterSlot(normalize('to skrzynia na inne rudy')), 'other')
  assert.strictEqual(smelterSlot(normalize('na pozostałe rudy')), 'other')
  assert.deepStrictEqual(parseCommand('To jest skrzynia na inne rudy.'), { action: ACTIONS.SET_SMELTER, params: { slot: 'other' } })
})

test('one trip for all that is short: down to diamonds and gold, copper only beside the bot', () => {
  assert.strictEqual(tripFor({ oreSlots: ['iron'], waiting: { iron: 16 }, fuel: [{ name: 'coal', count: 2 }] }), null)
  assert.deepStrictEqual(tripFor({ oreSlots: ['iron', 'copper', 'gold'], waiting: { iron: 0, copper: 0, gold: 0 }, fuel: [] }), {
    ores: ['coal', 'iron', 'gold', 'diamond', 'redstone', 'lapis', 'emerald', 'copper'],
    each: { coal: 16, iron: 16, gold: 8 },
    aside: ['copper'],
    deep: -54,
    first: ['coal'], // up where coal lies, before going down
    count: 40,
    enough: { blocks: 40, full: ['coal'], anyFull: ['iron', 'gold'] },
    label: 'rud dla huty',
    torches: false
  })
  // ores waiting: no ore digging, only the coal they lack, and not deep; without a coal chest, nothing
  const coal = tripFor({ oreSlots: ['iron'], waiting: { iron: 64 }, fuel: [] })
  assert.deepStrictEqual([coal.each, coal.deep, coal.first], [{ coal: 16 }, undefined, undefined])
  assert.strictEqual(tripFor({ oreSlots: ['iron'], waiting: { iron: 64 }, fuel: null }), null)
  // Nov 22: copper put in, iron and gold empty — those are dug too
  assert.deepStrictEqual(tripFor({ oreSlots: ['iron', 'copper', 'gold'], waiting: { iron: 0, copper: 19, gold: 0 }, fuel: [{ name: 'coal', count: 3 }] }).each,
    { coal: 16, iron: 16, gold: 8 })
  // a trip for ore always lasts until 16 iron and 8 gold, whichever chest was empty
  assert.deepStrictEqual(tripFor({ oreSlots: ['iron', 'gold'], waiting: { iron: 30, gold: 0 }, fuel: [{ name: 'coal', count: 10 }] }).each,
    { iron: 16, gold: 8 })
  // copper, the least wanted, has a share only when nothing else is short
  const copper = tripFor({ oreSlots: ['iron', 'copper'], waiting: { iron: 30, copper: 0 }, fuel: [{ name: 'coal', count: 8 }] })
  assert.deepStrictEqual([copper.each, copper.aside, copper.deep, copper.enough], [{ copper: 16 }, [], undefined, undefined])
  // iron and gold without coal: back once either is done and 24 ore blocks are dug
  assert.deepStrictEqual(tripFor({ oreSlots: ['iron', 'gold'], waiting: { iron: 30, gold: 0 }, fuel: [{ name: 'coal', count: 10 }] }).enough,
    { blocks: 24, full: [], anyFull: ['iron', 'gold'] })
})

test('plenty of ore dug with the gold still short: the trip ends, not at the last piece', async () => {
  // Dec 4: coal 8 of 8, iron 16 of 16, gold 4 of 8, lots of other ore — it went on looking for gold
  const { Collect } = require('../src/behaviors/collect')
  const ores = [['coal_ore', 1], ['iron_ore', 2], ['iron_ore', 3], ['gold_ore', 4], ['lapis_ore', 5], ['lapis_ore', 6],
    ['redstone_ore', 7], ['gold_ore', 40]]
  const world = new Map(ores.map(([name, x]) => [x, { name, type: registry.blocksByName[name].id, position: new Vec3(x, 60, 0) }]))
  const inventory = [{ name: 'iron_pickaxe', count: 1 }, { name: 'torch', count: 16 }]
  const drop = { coal_ore: ['coal', 1], iron_ore: ['raw_iron', 1], gold_ore: ['raw_gold', 1], lapis_ore: ['lapis_lazuli', 6], redstone_ore: ['redstone', 4] }
  const dug = []
  const bot = new (require('node:events').EventEmitter)()
  Object.assign(bot, {
    registry,
    game: { dimension: 'minecraft:overworld' },
    entity: { position: new Vec3(0, 61, 0) },
    inventory: { items: () => inventory, emptySlotCount: () => 20 },
    pathfinder: { setMovements () {}, setGoal () {}, goto: async () => {} },
    blockAt: pos => world.get(pos.x) ?? { name: 'stone', type: 1, position: pos },
    findBlocks: ({ matching, point, maxDistance = 64 }) => [...world.values()]
      .filter(b => matching.includes(b.type) && b.position.distanceTo(point ?? bot.entity.position) <= maxDistance)
      .sort((a, b) => a.position.x - b.position.x).map(b => b.position),
    findBlock: () => null,
    collectBlock: {
      async collect (target) {
        world.delete(target.position.x)
        dug.push(target.name)
        const [name, count] = drop[target.name]
        const stack = inventory.find(i => i.name === name)
        if (stack) stack.count += count
        else inventory.push({ name, count })
      },
      cancelTask: async () => {}
    }
  })
  const task = {
    params: {
      ores: ['coal', 'iron', 'gold', 'diamond', 'redstone', 'lapis'],
      each: { coal: 1, iron: 2, gold: 2 },
      count: 5,
      enough: { blocks: 5, full: ['coal'], anyFull: ['iron', 'gold'] },
      label: 'rud dla huty'
    }
  }
  const job = new Collect({ bot, say: () => {}, movements: { mining: {} } }, task)
  job.start()
  for (let i = 0; i < 300 && !job.done; i++) await new Promise(resolve => setImmediate(resolve))
  assert.ok(job.done)
  // five blocks dug (lapis counted as blocks, not its 6 items), coal and iron done: back without the
  // far gold — the rest of the vein it stands in may still be taken
  assert.deepStrictEqual(dug.slice(0, 5), ['coal_ore', 'iron_ore', 'iron_ore', 'gold_ore', 'lapis_ore'])
  assert.ok(world.has(40), `the gold 40 blocks off is left; dug ${dug}`)
  assert.deepStrictEqual(task.shares.map(share => share.got), [1, 2, 1])
})

test('"czekaj, bo…" said to someone in the room is no command; "czekaj" still is', () => {
  assert.strictEqual(parseCommand('Czekaj, bo ja gadam.'), null)
  assert.deepStrictEqual(parseCommand('Czekaj tutaj.'), { action: ACTIONS.STAY, params: {} })
})

test('a share-dug ore group: nearest first, a kind with its share left alone, the aside kind only beside it', async () => {
  const { Collect } = require('../src/behaviors/collect')
  // coal right by the bot, iron further: without shares coal alone would fill the count
  const ores = [['coal_ore', 1], ['coal_ore', 2], ['coal_ore', 3], ['iron_ore', 12], ['iron_ore', 13], ['diamond_ore', 5],
    ['redstone_ore', 8], ['redstone_ore', 9], ['copper_ore', 4], ['copper_ore', 18], ['coal_ore', 25]]
  const world = new Map(ores.map(([name, x]) => [x, { name, type: registry.blocksByName[name].id, position: new Vec3(x, 60, 0) }]))
  const inventory = [{ name: 'iron_pickaxe', count: 1 }, { name: 'torch', count: 16 }]
  const drop = { coal_ore: 'coal', iron_ore: 'raw_iron', diamond_ore: 'diamond', redstone_ore: 'redstone', copper_ore: 'raw_copper' }
  const dug = []
  const bot = new (require('node:events').EventEmitter)()
  Object.assign(bot, {
    registry,
    game: { dimension: 'minecraft:overworld' },
    entity: { position: new Vec3(0, 61, 0) },
    inventory: { items: () => inventory, emptySlotCount: () => 20 },
    pathfinder: { setMovements () {}, setGoal () {}, goto: async () => {} },
    blockAt: pos => world.get(pos.x) ?? { name: 'stone', type: 1, position: pos },
    findBlocks: ({ matching, point, maxDistance = 64 }) => [...world.values()]
      .filter(b => matching.includes(b.type) && b.position.distanceTo(point ?? bot.entity.position) <= maxDistance)
      .sort((a, b) => a.position.x - b.position.x).map(b => b.position),
    findBlock: () => null,
    collectBlock: {
      async collect (target) {
        world.delete(target.position.x)
        dug.push(target.name)
        const name = drop[target.name]
        const stack = inventory.find(i => i.name === name)
        if (stack) stack.count++
        else inventory.push({ name, count: 1 })
      },
      cancelTask: async () => {}
    }
  })
  const task = { params: { ores: ['coal', 'iron', 'diamond', 'redstone', 'copper'], each: { coal: 2, iron: 2 }, aside: ['copper'], count: 4, label: 'rud dla huty' } }
  const said = []
  const job = new Collect({ bot, say: (...args) => said.push(args.join(':')), movements: { mining: {} } }, task)
  job.start()
  for (let i = 0; i < 200 && !job.done; i++) await new Promise(resolve => setImmediate(resolve))
  assert.ok(job.done)
  // copper beside it (5 or closer) first; then nearest first: two coal for the share, the third as it is beside it
  // too (a done share is taken like copper), the diamond, the redstone, the iron; not the copper or coal far off
  assert.deepStrictEqual(dug, ['copper_ore', 'coal_ore', 'coal_ore', 'coal_ore', 'diamond_ore', 'redstone_ore', 'redstone_ore', 'iron_ore', 'iron_ore'])
  assert.strictEqual(said[0], 'collecting:rud dla huty')
  assert.deepStrictEqual(task.shares, [{ key: 'coal', got: 2, count: 2 }, { key: 'iron', got: 2, count: 2 }])
  const { describeActivity } = require('../src/tasks/status')
  task.action = ACTIONS.COLLECT
  task.shares[1].got = 1
  assert.strictEqual(describeActivity({ kind: 'TASK', task, base: ACTIONS.FOLLOW }), 'Szukam rud dla huty: węgiel 2 z 2, żelazo 1 z 2.')
})

test('the coal the waiting ores need, less what is in the coal chest', () => {
  assert.strictEqual(coalNeeded(64, []), 8)
  assert.strictEqual(coalNeeded(65, []), 9)
  assert.strictEqual(coalNeeded(64, [{ name: 'coal', count: 3 }]), 5)
  assert.strictEqual(coalNeeded(16, [{ name: 'coal', count: 5 }]), 0)
  assert.strictEqual(coalNeeded(160, [{ name: 'coal_block', count: 1 }, { name: 'charcoal', count: 2 }]), 8)
})

test('"to skrzynia na żelazo" remembers the chest the owner stands at; one chest serves one kind', async () => {
  const where = places()
  const bot = {
    registry,
    findBlock: ({ point }) => ({ name: 'chest', position: point.distanceTo(IRON) < 4 ? IRON : COAL }),
    players: { Owner: { entity: { position: new Vec3(0, 64, -1) } } },
    game: { dimension: 'minecraft:overworld' }
  }
  let { said } = await run(SetSmelter, { bot, owner: 'Owner', places: where }, { slot: 'gold' })
  assert.deepStrictEqual(said, [['smelterChestSet', 'złoto', null]])
  ;({ said } = await run(SetSmelter, { bot, owner: 'Owner', places: where }, { slot: 'iron' }))
  assert.deepStrictEqual(said, [['smelterChestSet', 'żelazo', 'złoto']], 'the player hears the chest was for gold')
  assert.ok(where.get('smelter_iron').position.equals(IRON))
  assert.strictEqual(where.get('smelter_gold'), null, 'shown again, the chest is for iron now')
})

test('the chest the owner looks at wins over the one nearest their feet', async () => {
  const where = places()
  const owner = { position: new Vec3(0, 64, -1), yaw: 0, pitch: 0 }
  const bot = {
    registry,
    findBlock: () => ({ name: 'chest', position: IRON }), // nearest the feet
    players: { Owner: { entity: owner } },
    world: { raycast: () => ({ name: 'chest', position: GOLD }) },
    game: { dimension: 'minecraft:overworld' }
  }
  await run(SetSmelter, { bot, owner: 'Owner', places: where }, { slot: 'gold' })
  assert.ok(where.get('smelter_gold').position.equals(GOLD))
  bot.world.raycast = () => ({ name: 'stone', position: new Vec3(0, 70, 3) }) // looking at the ceiling
  await run(SetSmelter, { bot, owner: 'Owner', places: where }, { slot: 'iron' })
  assert.ok(where.get('smelter_iron').position.equals(IRON))
})

test('a smelter chest that was its own chest is its own no more', async () => {
  const where = places({ chest: { position: IRON, dimension: OVERWORLD } })
  const bot = { registry, findBlock: () => ({ name: 'chest', position: IRON }), players: { Owner: { entity: { position: new Vec3(0, 64, -1) } } }, game: { dimension: 'minecraft:overworld' } }
  const { said } = await run(SetSmelter, { bot, owner: 'Owner', places: where }, { slot: 'iron' })
  assert.deepStrictEqual(said, [['smelterChestSet', 'żelazo', null], ['smelterTookMyChest']])
  assert.strictEqual(where.get('chest'), null)
})

test('"zapomnij hutę" forgets every smelter chest, "zapomnij skrzynię na węgiel" one', async () => {
  const where = places(smelter())
  await run(SetSmelter, { bot: {}, places: where }, { slot: 'fuel', clear: true })
  assert.deepStrictEqual([...where.map.keys()], ['smelter_iron', 'smelter_copper', 'smelter_gold'])
  const { said } = await run(SetSmelter, { bot: {}, places: where }, { clear: true })
  assert.deepStrictEqual(said, [['smelterForgotten']])
  assert.strictEqual(where.map.size, 0)
})

test('each ore goes into its chest, and the coal the ores need into the coal chest', async () => {
  const { bot, contents, inventory } = smelterBot(
    [['raw_iron', 20], ['raw_gold', 4], ['gold_ore', 2], ['coal', 10], ['raw_copper', 3], ['iron_pickaxe', 1], ['cobblestone', 30]],
    { iron: [['raw_iron', 12]], copper: [], gold: [], fuel: [['coal', 1]] })
  const { said } = await run(ServeSmelter, { bot, places: places(smelter()) })
  assert.strictEqual(total(contents.get('iron'), 'raw_iron'), 32)
  assert.strictEqual(total(contents.get('gold'), 'raw_gold') + total(contents.get('gold'), 'gold_ore'), 6)
  assert.strictEqual(total(contents.get('copper'), 'raw_copper'), 3)
  // 41 ores waiting need 5 coal more; all its coal goes in, none kept back
  assert.strictEqual(total(contents.get('fuel'), 'coal'), 11)
  assert.strictEqual(total(inventory, 'coal'), 0)
  assert.strictEqual(total(inventory, 'cobblestone'), 30)
  assert.deepStrictEqual(said, [['smelterFilled', [['żelazo', 20], ['miedź', 3], ['złoto', 6], ['węgiel', 10]]]])
})

test('too little coal: it puts in what it has and goes to dig the rest, then serves again', async () => {
  const { bot } = smelterBot([['raw_iron', 64], ['coal', 3]], { iron: [], fuel: [] })
  const { said, behavior } = await run(ServeSmelter, { bot, places: places(smelter({ iron: IRON, fuel: COAL })) })
  assert.deepStrictEqual(said, [['smelterFilled', [['żelazo', 64], ['węgiel', 3]]], ['smelterTrip', ['16 węgla'], false, false]])
  assert.deepStrictEqual(behavior.followUps.map(step => step.action), [ACTIONS.COLLECT, ACTIONS.SERVE_SMELTER])
  assert.deepStrictEqual(behavior.followUps[0].params.each, { coal: 16 })
  assert.deepStrictEqual(behavior.followUps[1].params, { trip: true, dry: 0 })
})

test('it serves on and on: after a trip that brought ore, another trip when still short', async () => {
  const { bot } = smelterBot([['raw_iron', 64], ['coal', 3]], { iron: [], fuel: [] })
  const { said, behavior } = await run(ServeSmelter, { bot, places: places(smelter({ iron: IRON, fuel: COAL })) }, { trip: true, dry: 1 })
  assert.deepStrictEqual(said, [['smelterFilled', [['żelazo', 64], ['węgiel', 3]]], ['smelterTrip', ['16 węgla'], false, false]])
  assert.deepStrictEqual(behavior.followUps[1].params, { trip: true, dry: 0 })
})

test('trips that bring nothing: once it tries again, twice running it stops', async () => {
  const where = places(smelter({ iron: IRON, fuel: COAL }))
  let { bot } = smelterBot([], { iron: [], fuel: [] })
  let { said, behavior } = await run(ServeSmelter, { bot, places: where }, { trip: true })
  assert.deepStrictEqual(behavior.followUps[1].params, { trip: true, dry: 1 })
  ;({ bot } = smelterBot([], { iron: [], fuel: [] }))
  ;({ said, behavior } = await run(ServeSmelter, { bot, places: where }, { trip: true, dry: 1 }))
  assert.deepStrictEqual(said, [['smelterNoOre']])
  assert.strictEqual(behavior.followUps, undefined)
})

test('nothing to put in and the ore chests empty: one trip for the ores, their coal and other ores', async () => {
  const { bot } = smelterBot([['iron_pickaxe', 1]], { iron: [], copper: [['raw_copper', 2]], gold: [], fuel: [] })
  const { said, behavior } = await run(ServeSmelter, { bot, places: places(smelter()) })
  assert.deepStrictEqual(said, [['smelterTrip', ['16 węgla', '16 żelaza', '8 złota'], true, true]])
  assert.deepStrictEqual(behavior.followUps[0], {
    action: ACTIONS.COLLECT,
    params: { ores: ['coal', 'iron', 'gold', 'diamond', 'redstone', 'lapis', 'emerald', 'copper'], each: { coal: 16, iron: 16, gold: 8 }, aside: ['copper'], deep: -54, first: ['coal'], count: 40, enough: { blocks: 40, full: ['coal'], anyFull: ['iron', 'gold'] }, label: 'rud dla huty', torches: false }
  })
})

test('diamonds and redstone go into the chest for other ores, and alone call for no trip', async () => {
  const { bot, contents, inventory } = smelterBot([['diamond', 3], ['redstone', 20], ['iron_pickaxe', 1]],
    { iron: [['raw_iron', 16]], other: [], fuel: [['coal', 2]] })
  const { said, behavior } = await run(ServeSmelter, { bot, places: places(smelter({ iron: IRON, fuel: COAL, other: OTHER })) })
  assert.strictEqual(total(contents.get('other'), 'diamond'), 3)
  assert.strictEqual(total(contents.get('other'), 'redstone'), 20)
  assert.strictEqual(total(inventory, 'iron_pickaxe'), 1)
  assert.deepStrictEqual(said, [['smelterFilled', [['inne rudy', 23]]]])
  assert.deepStrictEqual(behavior.followUps, [{ action: ACTIONS.SERVE_SMELTER, params: { waitMs: 120000 } }])
})

test('a smelter full of ores and coal: it says so once and looks again in a while', async () => {
  const where = places(smelter({ iron: IRON, fuel: COAL }))
  const { bot, opened } = smelterBot([], { iron: [['raw_iron', 16]], fuel: [['coal', 4]] })
  let { said, behavior } = await run(ServeSmelter, { bot, places: where })
  assert.deepStrictEqual(said, [['smelterStocked']])
  assert.deepStrictEqual(behavior.followUps, [{ action: ACTIONS.SERVE_SMELTER, params: { waitMs: 120000 } }])
  // the next round waits first, then looks quietly
  const started = Date.now()
  ;({ said, behavior } = await run(ServeSmelter, { bot, places: where }, { waitMs: 30 }))
  assert.ok(Date.now() - started >= 30)
  assert.deepStrictEqual(said, [])
  assert.strictEqual(opened.length, 4)
  assert.deepStrictEqual(behavior.followUps, [{ action: ACTIONS.SERVE_SMELTER, params: { waitMs: 120000 } }])
})

test('a stop while it waits by the smelter ends the wait at once', async () => {
  const { bot, opened } = smelterBot([], { iron: [['raw_iron', 16]], fuel: [['coal', 4]] })
  const job = new ServeSmelter({ bot, places: places(smelter({ iron: IRON, fuel: COAL })), say () {} }, { waitMs: 60000 })
  job.start()
  await new Promise(resolve => setTimeout(resolve, 20))
  job.stop()
  for (let i = 0; i < 20 && !job.done; i++) await new Promise(resolve => setTimeout(resolve, 100))
  assert.ok(job.done)
  assert.deepStrictEqual(opened, [])
})

test('a chest that doesn\'t open is tried once more from where the bot sees it, then skipped', async () => {
  const { bot, contents } = smelterBot([['raw_iron', 5], ['raw_gold', 2]], { iron: [], gold: [] })
  const open = bot.openContainer
  let ironTries = 0
  bot.openContainer = async block => {
    if (block.position.equals(IRON) && ironTries++ < 2) throw new Error('Event windowOpen did not fire within timeout of 20000ms')
    return open(block)
  }
  bot.world = {}
  const goals = []
  bot.pathfinder.goto = async goal => goals.push(goal.constructor.name)
  const { said } = await run(ServeSmelter, { bot, places: places(smelter({ iron: IRON, gold: GOLD })) }, { trip: true })
  assert.strictEqual(ironTries, 2)
  assert.ok(goals.includes('GoalLookAtBlock'))
  assert.strictEqual(total(contents.get('gold'), 'raw_gold'), 2)
  assert.deepStrictEqual(said, [['smelterCantOpen', 'żelazo'], ['smelterFilled', [['złoto', 2]]]])
})

test('what it lacks it takes from the home\'s chests, never from the smelter\'s', async () => {
  const { bot, contents, opened } = smelterBot([], {
    home: [['raw_iron', 16], ['coal', 20], ['bread', 5]], iron: [['raw_iron', 8]], fuel: []
  })
  const homes = {
    get: key => key === 'home'
      ? { furnaces: [], tables: [], chests: [{ ...HOME_CHEST, items: [{ name: 'raw_iron', count: 16 }, { name: 'coal', count: 20 }] }, { ...IRON, items: [{ name: 'raw_iron', count: 8 }] }] }
      : null,
    noteChest () {}
  }
  const where = places({ ...smelter({ iron: IRON, fuel: COAL }), home: { position: new Vec3(5, 64, 5), dimension: OVERWORLD } })
  const { said } = await run(ServeSmelter, { bot, places: where, homes })
  assert.strictEqual(total(contents.get('iron'), 'raw_iron'), 24)
  assert.strictEqual(total(contents.get('home'), 'coal'), 18, 'coal for the 16 ores it took')
  assert.strictEqual(total(contents.get('home'), 'bread'), 5)
  assert.deepStrictEqual(opened, ['home', 'home', 'iron', 'fuel'])
  // 24 ores waiting want 3 coal, there are 2: a trip for the least worth one
  assert.deepStrictEqual(said, [['smelterFilled', [['żelazo', 16], ['węgiel', 2]]], ['smelterTrip', ['16 węgla'], false, false]])
})

test('no smelter shown, or one in another dimension: it says so', async () => {
  const { bot } = smelterBot([['raw_iron', 5]], {})
  assert.deepStrictEqual((await run(ServeSmelter, { bot, places: places() })).said, [['noSmelter']])
  const elsewhere = places({ smelter_iron: { position: IRON, dimension: 'the_nether' } })
  assert.deepStrictEqual((await run(ServeSmelter, { bot, places: elsewhere })).said, [['smelterElsewhere']])
})

test('a smelter chest that is gone is said, the others are still filled', async () => {
  const { bot, contents } = smelterBot([['raw_iron', 5], ['raw_gold', 2]], { gold: [] })
  const { said } = await run(ServeSmelter, { bot, places: places(smelter({ iron: IRON, gold: GOLD })) })
  assert.strictEqual(total(contents.get('gold'), 'raw_gold'), 2)
  assert.deepStrictEqual(said, [['smelterChestGone', 'żelazo'], ['smelterFilled', [['złoto', 2]]]])
})

test('a smelter trip makes no torches: its coal is for the smelter', () => {
  assert.strictEqual(tripFor({ oreSlots: ['iron'], waiting: { iron: 0 }, fuel: [] }).torches, false)
})

test('short of ore with a pickaxe about to break: no trip, it says why once and looks again later', async () => {
  const pickaxe = item => Object.assign(item, { maxDurability: 250, durabilityUsed: 230 })
  const { bot } = smelterBot([['raw_iron', 2], ['iron_pickaxe', 1]], { iron: [], fuel: [] })
  pickaxe(bot.inventory.items().find(i => i.name === 'iron_pickaxe'))
  const where = places(smelter({ iron: IRON, fuel: COAL }))
  let { said, behavior } = await run(ServeSmelter, { bot, places: where }, { trip: true, dry: 1 })
  assert.deepStrictEqual(said.at(-1), ['smelterNeedsPickaxe'])
  assert.ok(!said.some(([key]) => key === 'smelterNoOre' || key === 'smelterTrip'))
  assert.deepStrictEqual(behavior.followUps, [{ action: ACTIONS.SERVE_SMELTER, params: { waitMs: 120000, wornPickaxe: true } }])
  // the next look (without its 2 minutes' wait here)
  ;({ said, behavior } = await run(ServeSmelter, { bot, places: where }, { wornPickaxe: true }))
  assert.ok(!said.some(([key]) => key === 'smelterNeedsPickaxe'), 'said once')
  // a new pickaxe: the next look goes digging
  bot.inventory.items().find(i => i.name === 'iron_pickaxe').durabilityUsed = 0
  ;({ said, behavior } = await run(ServeSmelter, { bot, places: where }, { wornPickaxe: true }))
  assert.strictEqual(behavior.followUps[0].action, ACTIONS.COLLECT)
})
