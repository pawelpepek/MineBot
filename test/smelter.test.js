const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { SetSmelter } = require('../src/behaviors/setSmelter')
const { ServeSmelter } = require('../src/behaviors/serveSmelter')
const { coalNeeded, smelterSlot } = require('../src/smelter')
const { parseCommand } = require('../src/commands/chatParser')
const { normalize } = require('../src/commands/normalize')
const { ACTIONS } = require('../src/actions')
const registry = require('prismarine-registry')('1.21.11')

const IRON = new Vec3(0, 67, 0)
const COPPER = new Vec3(2, 67, 0)
const GOLD = new Vec3(4, 67, 0)
const COAL = new Vec3(-1, 67, 1)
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
  const positions = { iron: IRON, copper: COPPER, gold: GOLD, fuel: COAL, home: HOME_CHEST }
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
  assert.deepStrictEqual(said, [['smelterChestSet', 'złoto']])
  ;({ said } = await run(SetSmelter, { bot, owner: 'Owner', places: where }, { slot: 'iron' }))
  assert.deepStrictEqual(said, [['smelterChestSet', 'żelazo']])
  assert.ok(where.get('smelter_iron').position.equals(IRON))
  assert.strictEqual(where.get('smelter_gold'), null, 'shown again, the chest is for iron now')
})

test('a smelter chest that was its own chest is its own no more', async () => {
  const where = places({ chest: { position: IRON, dimension: OVERWORLD } })
  const bot = { registry, findBlock: () => ({ name: 'chest', position: IRON }), players: { Owner: { entity: { position: new Vec3(0, 64, -1) } } }, game: { dimension: 'minecraft:overworld' } }
  const { said } = await run(SetSmelter, { bot, owner: 'Owner', places: where }, { slot: 'iron' })
  assert.deepStrictEqual(said, [['smelterChestSet', 'żelazo'], ['smelterTookMyChest']])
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
  // 41 ores waiting: 6 coal, one of them was already there
  assert.strictEqual(total(contents.get('fuel'), 'coal'), 6)
  assert.strictEqual(total(inventory, 'coal'), 5)
  assert.strictEqual(total(inventory, 'cobblestone'), 30)
  assert.deepStrictEqual(said, [['smelterFilled', [['żelazo', 20], ['miedź', 3], ['złoto', 6], ['węgiel', 5]]]])
})

test('too little coal: it puts in what it has and says how much is missing', async () => {
  const { bot } = smelterBot([['raw_iron', 64], ['coal', 3]], { iron: [], fuel: [] })
  const { said } = await run(ServeSmelter, { bot, places: places(smelter({ iron: IRON, fuel: COAL })) })
  assert.deepStrictEqual(said, [['smelterFilled', [['żelazo', 64], ['węgiel', 3]]], ['smelterLowOnCoal', 5]])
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
  assert.deepStrictEqual(said, [['smelterFilled', [['żelazo', 16], ['węgiel', 2]]], ['smelterLowOnCoal', 1]])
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
