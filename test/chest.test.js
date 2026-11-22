const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { Store, chestByHome } = require('../src/behaviors/store')
const { SetChest } = require('../src/behaviors/setChest')
const { parseCommand } = require('../src/commands/chatParser')
const { ACTIONS } = require('../src/actions')
const registry = require('prismarine-registry')('1.21.11')

const CHEST = new Vec3(10, 64, 0)

function places (initial = {}) {
  const map = new Map(Object.entries(initial))
  return { get: name => map.get(name) ?? null, set: (name, position, dimension) => map.set(name, { position, dimension }), remove: name => map.delete(name), map }
}

// A chest at x 10 holding at most `room` kinds of item.
function chestBot (items, { room = 99 } = {}) {
  const inventory = items.map(([name, count]) => ({ name, count, type: registry.itemsByName[name].id }))
  const deposited = []
  const window = {
    async deposit (type, meta, count) {
      if (deposited.length >= room) throw new Error('destination full')
      deposited.push(registry.items[type].name)
    },
    close () { this.closed = true }
  }
  const bot = {
    registry,
    game: { dimension: 'minecraft:overworld' },
    entity: { position: new Vec3(0, 64, 0) },
    inventory: { items: () => inventory },
    pathfinder: { goto: async () => {}, setGoal () {} },
    blockAt: pos => pos.equals(CHEST) ? { name: 'chest', position: CHEST } : { name: 'air', position: pos },
    openContainer: async () => window,
    findBlock: ({ point }) => point.distanceTo(CHEST) <= 5 ? { name: 'chest', position: CHEST } : null,
    players: { Owner: { entity: { position: new Vec3(9, 64, 1) } } }
  }
  return { bot, deposited, window }
}

async function run (Behavior, ctx, params) {
  const said = []
  const behavior = new Behavior({ say: (...args) => said.push(args), ...ctx }, params)
  behavior.start()
  for (let i = 0; i < 50 && !behavior.done; i++) await new Promise(resolve => setImmediate(resolve))
  return said
}

test('the chest commands', () => {
  assert.deepStrictEqual(parseCommand('Odłóż rzeczy do skrzyni.'), { action: ACTIONS.STORE, params: {} })
  assert.deepStrictEqual(parseCommand('schowaj wszystko do skrzyni'), { action: ACTIONS.STORE, params: { all: true } })
  assert.deepStrictEqual(parseCommand('włóż kamień do skrzyni'), { action: ACTIONS.STORE, params: { resource: 'stone' } })
  assert.deepStrictEqual(parseCommand('Tu jest twoja skrzynia.'), { action: ACTIONS.SET_CHEST, params: {} })
  assert.deepStrictEqual(parseCommand('zapomnij skrzynię'), { action: ACTIONS.SET_CHEST, params: { clear: true } })
})

test('"tu jest twoja skrzynia" remembers the chest the owner stands at', async () => {
  const { bot } = chestBot([])
  const where = places()
  const said = await run(SetChest, { bot, owner: 'Owner', places: where }, {})
  assert.deepStrictEqual(said, [['chestSet']])
  assert.ok(where.get('chest').position.equals(CHEST))
})

test('it puts in what it gathered, but not its gear, food, torches or plain blocks', async () => {
  const { bot, deposited, window } = chestBot([
    ['raw_iron', 5], ['diamond', 2], ['oak_log', 12], ['cobblestone', 64], ['dirt', 20],
    ['iron_pickaxe', 1], ['iron_sword', 1], ['bread', 4], ['torch', 10]
  ])
  const said = await run(Store, { bot, places: places({ chest: { position: CHEST, dimension: 'overworld' } }) }, {})
  assert.deepStrictEqual(deposited.sort(), ['diamond', 'oak_log', 'raw_iron'])
  assert.deepStrictEqual(said, [['stored', 3]])
  assert.ok(window.closed)
})

test('"odłóż wszystko" puts the blocks in too; a named item goes in alone', async () => {
  const items = [['raw_iron', 5], ['cobblestone', 64], ['iron_pickaxe', 1]]
  const chest = { chest: { position: CHEST, dimension: 'overworld' } }
  let { bot, deposited } = chestBot(items)
  await run(Store, { bot, places: places(chest) }, { all: true })
  assert.deepStrictEqual(deposited.sort(), ['cobblestone', 'raw_iron'])
  ;({ bot, deposited } = chestBot(items))
  await run(Store, { bot, places: places(chest) }, { resource: 'stone' })
  assert.deepStrictEqual(deposited, ['cobblestone'])
})

test('no chest shown, or a full one: it says so', async () => {
  const { bot } = chestBot([['raw_iron', 5]])
  assert.deepStrictEqual(await run(Store, { bot, places: places() }, {}), [['noChest']])
  const full = chestBot([['raw_iron', 5], ['diamond', 1], ['gold_ingot', 2]], { room: 1 })
  const said = await run(Store, { bot: full.bot, places: places({ chest: { position: CHEST, dimension: 'overworld' } }) }, {})
  assert.deepStrictEqual(said, [['chestFull', 1]])
})

test('back home it puts in everything but gear, tools, food, torches, bow, arrows and plain blocks', async () => {
  const { bot, deposited } = chestBot([
    ['raw_iron', 5], ['oak_log', 12], ['cobblestone', 64], ['stone', 20], ['dirt', 20], ['andesite', 8], ['string', 3],
    ['iron_pickaxe', 1], ['iron_shovel', 1], ['iron_sword', 1], ['iron_axe', 1], ['shield', 1], ['iron_helmet', 1],
    ['bread', 4], ['torch', 10], ['bow', 1], ['arrow', 32]
  ])
  const said = await run(Store, { bot, places: places({ chest: { position: CHEST, dimension: 'overworld' } }) }, { home: true })
  assert.deepStrictEqual(deposited.sort(), ['oak_log', 'raw_iron', 'string'])
  assert.deepStrictEqual(said, [['storingAtHome'], ['stored', 3]])
})

test('back home with nothing to put in, it says nothing', async () => {
  const { bot } = chestBot([['iron_sword', 1], ['bread', 2]])
  assert.deepStrictEqual(await run(Store, { bot, places: places({ chest: { position: CHEST, dimension: 'overworld' } }) }, { home: true }), [])
})

test('only a chest by the home is emptied into after coming home', () => {
  const home = { position: new Vec3(0, 64, 0), dimension: 'overworld' }
  assert.ok(chestByHome(places({ home, chest: { position: CHEST, dimension: 'overworld' } })))
  assert.ok(!chestByHome(places({ home, chest: { position: new Vec3(200, 64, 0), dimension: 'overworld' } })))
  assert.ok(!chestByHome(places({ home, chest: { position: CHEST, dimension: 'the_nether' } })))
  assert.ok(!chestByHome(places({ home })))
  assert.ok(!chestByHome(places({ chest: { position: CHEST, dimension: 'overworld' } })))
})

test('after coming to home 2, only a chest by home 2 is emptied into', () => {
  const near = { position: new Vec3(0, 64, 0), dimension: 'overworld' }
  const far = { position: new Vec3(500, 64, 0), dimension: 'overworld' }
  const chest = { position: CHEST, dimension: 'overworld' }
  assert.ok(chestByHome(places({ home: far, home2: near, chest }), 'home2'))
  assert.ok(!chestByHome(places({ home: near, home2: far, chest }), 'home2'))
})
