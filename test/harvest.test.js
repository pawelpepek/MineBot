const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { goals } = require('mineflayer-pathfinder')
const AStar = require('mineflayer-pathfinder/lib/astar')
const Move = require('mineflayer-pathfinder/lib/move')
const { parseCommand } = require('../src/commands/chatParser')
const { ACTIONS } = require('../src/actions')
const { CROPS, isRipe, isRipeBlock, seedFor, nextCrop, describeHarvest } = require('../src/world/farming')
const { CompanionMovements, FarmMovements } = require('../src/movement/movements')
const { Harvest } = require('../src/behaviors/harvest')
const { describeActivity } = require('../src/tasks/status')
const messages = require('../src/messages')

const VERSION = '1.21.11'
const registry = require('prismarine-registry')(VERSION)
const Block = require('prismarine-block')(registry)

const harvestPhrases = [
  'zbierz plony',
  'Pozbieraj jedzenie z grządek.',
  'zbierz zboże i posiej',
  'obrób grządki',
  'grządki obrób',
  'zbierz pszenicę',
  'wykop ziemniaki',
  'pozbieraj marchewki',
  'czas na żniwa',
  'posiej',
  'obrób pole'
]

for (const text of harvestPhrases) {
  test(`"${text}" → HARVEST`, () => {
    assert.deepStrictEqual(parseCommand(text), { action: ACTIONS.HARVEST, params: {} })
  })
}

test('crop words without a harvest verb stay with their own commands', () => {
  assert.strictEqual(parseCommand('daj mi pszenicę').action, ACTIONS.GIVE)
  assert.strictEqual(parseCommand('ile masz marchewek?').action, ACTIONS.REPORT_INVENTORY)
  assert.strictEqual(parseCommand('upiecz ziemniaki').action, ACTIONS.SMELT)
  assert.strictEqual(parseCommand('odłóż pszenicę do skrzyni').action, ACTIONS.STORE)
})

test('gathering without a crop or a plot is still collecting', () => {
  assert.strictEqual(parseCommand('zbierz drewno').action, ACTIONS.COLLECT)
  assert.deepStrictEqual(parseCommand('zbierz jedzenie').params.food, true) // hunting, not the farm
})

test('a negated harvest is no command', () => {
  assert.strictEqual(parseCommand('nie zbieraj plonów'), null)
})

test('only the last growth stage is ripe', () => {
  assert.ok(isRipe('wheat', 7))
  assert.ok(!isRipe('wheat', 6))
  assert.ok(isRipe('carrots', 7))
  assert.ok(isRipe('potatoes', '7')) // block properties may come as strings
  assert.ok(isRipe('beetroots', 3))
  assert.ok(!isRipe('beetroots', 2))
  assert.ok(!isRipe('farmland', 7))
  assert.ok(!isRipe('sweet_berry_bush', 3)) // not a farmland crop
})

test('ripe blocks are told apart by their state, as findBlocks sees them', () => {
  const crop = (name, age) => Block.fromProperties(name, { age }, 0)
  assert.ok(isRipeBlock(crop('wheat', 7)))
  assert.ok(!isRipeBlock(crop('wheat', 3)))
  assert.ok(isRipeBlock(crop('beetroots', 3)))
  assert.ok(!isRipeBlock(crop('carrots', 0)))
  assert.ok(!isRipeBlock(Block.fromProperties('farmland', { moisture: 7 }, 0)))
  assert.ok(!isRipeBlock(null))
})

test('each crop is replanted with what grows it', () => {
  assert.strictEqual(seedFor('wheat'), 'wheat_seeds')
  assert.strictEqual(seedFor('carrots'), 'carrot')
  assert.strictEqual(seedFor('potatoes'), 'potato')
  assert.strictEqual(seedFor('beetroots'), 'beetroot_seeds')
  assert.strictEqual(seedFor('stone'), null)
})

test('every crop and seed exists in the game', () => {
  for (const [name, crop] of Object.entries(CROPS)) {
    assert.ok(registry.blocksByName[name], name)
    assert.ok(registry.itemsByName[crop.seed], crop.seed)
    assert.ok(registry.itemsByName[crop.produce], crop.produce)
    assert.strictEqual(registry.blocksByName[name].states.find(s => s.name === 'age').num_values - 1, crop.ripeAge)
  }
})

test('the next crop is the nearest one not given up on', () => {
  const crops = [new Vec3(5, 64, 0), new Vec3(1, 64, 1), new Vec3(-3, 64, 0)]
  assert.deepStrictEqual(nextCrop(crops, new Vec3(0, 64, 0)), new Vec3(1, 64, 1))
  assert.deepStrictEqual(nextCrop(crops, new Vec3(0, 64, 0), new Set([new Vec3(1, 64, 1).toString()])), new Vec3(-3, 64, 0))
  assert.strictEqual(nextCrop([], new Vec3(0, 64, 0)), null)
})

test('the harvest is said in Polish', () => {
  assert.strictEqual(messages.harvested(describeHarvest({ wheat: 23 }), 20, 0), 'Zebrałem 23 pszenicy, posiałem 20.')
  assert.strictEqual(describeHarvest({ carrot: 1, wheat: 4, potato: 12 }), '4 pszenicy, 1 marchewkę, 12 ziemniaków')
  assert.strictEqual(describeHarvest({ beetroot: 3 }), '3 buraki')
  assert.strictEqual(describeHarvest({}, 5), '5 roślin')
  assert.strictEqual(messages.harvested('2 buraki', 1, 1), 'Zebrałem 2 buraki, posiałem 1. Zabrakło nasion na 1.')
})

test('"co robisz?" while harvesting', () => {
  const task = { id: 1, action: ACTIONS.HARVEST, params: {} }
  assert.strictEqual(describeActivity({ kind: 'TASK', task, base: ACTIONS.FOLLOW }), 'Zbieram plony z grządek.')
  task.harvest = { harvested: 12 }
  assert.strictEqual(describeActivity({ kind: 'TASK', task, base: ACTIONS.FOLLOW }), 'Zbieram plony, zebrałem już 12 roślin.')
})

// A field: farmland east of x 0, grass west of it, all at y 63 on stone; the bot stands on a grass
// block raised one above the field at (0, 64, 0).
function fieldBot () {
  const blocks = new Map()
  const set = (x, y, z, name, properties = {}) => {
    const block = Block.fromProperties(name, properties, 0)
    block.position = new Vec3(x, y, z)
    blocks.set(`${x},${y},${z}`, block)
  }
  for (let x = -5; x <= 5; x++) {
    for (let z = -5; z <= 5; z++) {
      set(x, 62, z, 'stone')
      if (x > 0) set(x, 63, z, 'farmland', { moisture: 7 })
      else set(x, 63, z, 'grass_block', { snowy: false })
    }
  }
  set(0, 64, 0, 'grass_block', { snowy: false })
  return {
    registry,
    version: VERSION,
    game: { minY: -64, height: 384 },
    entity: { position: new Vec3(0, 65, 0), height: 1.8, effects: {} },
    pathfinder: { bestHarvestTool: () => null },
    inventory: { items: () => [], slots: [] },
    blockAt: pos => blocks.get(`${pos.x},${pos.y},${pos.z}`) ?? Object.assign(Block.fromProperties('air', {}, 0), { position: pos.clone() })
  }
}

test('farm movements never drop down onto farmland: landing on it tramples it', () => {
  const start = new Move(0, 65, 0, 0, 0)
  const dropsTo = movements => movements.getNeighbors(start).filter(move => move.y < start.y).map(move => move.x)
  assert.ok(dropsTo(new CompanionMovements(fieldBot())).includes(1), 'the stock moves would drop onto the farmland')
  const farm = dropsTo(new FarmMovements(fieldBot()))
  assert.ok(!farm.some(x => x > 0), 'no drop onto farmland')
  assert.ok(farm.includes(-1), 'dropping onto grass is fine')
})

test('farm movements still reach the field, by walking onto it', () => {
  const movements = new FarmMovements(fieldBot())
  assert.strictEqual(movements.allowParkour, false)
  assert.strictEqual(movements.canDig, false)
  const result = new AStar(new Move(0, 65, 0, 0, 0), movements, new goals.GoalBlock(3, 64, 0), 2000).compute()
  assert.strictEqual(result.status, 'success')
  const nodes = [{ x: 0, y: 65, z: 0 }, ...result.path]
  for (let i = 1; i < nodes.length; i++) {
    if (nodes[i].y < nodes[i - 1].y) assert.ok(nodes[i].x <= 0, `dropped onto farmland at ${nodes[i].x},${nodes[i].z}`)
  }
})

// A row of farmland at y 63, x 0..n, with the given crops on it ([name, age] or null), and the
// owner standing at its start. The fake world drops what the game does and the bot catches it.
function farmBot (crops, inventory = []) {
  const bot = new EventEmitter()
  const world = new Map()
  const put = (name, position, properties) => world.set(position.toString(), Object.assign(Block.fromProperties(name, properties, 0), { position }))
  crops.forEach((crop, x) => {
    put('farmland', new Vec3(x, 63, 0), { moisture: 7 })
    if (crop) put(crop[0], new Vec3(x, 64, 0), { age: crop[1] })
  })
  const add = (name, count) => {
    const stack = inventory.find(item => item.name === name)
    if (stack) stack.count += count
    else inventory.push({ name, count })
  }
  const drops = { wheat: [['wheat', 1], ['wheat_seeds', 2]], carrots: [['carrot', 3]] }
  Object.assign(bot, {
    registry,
    entity: { position: new Vec3(0, 64, 2) },
    entities: {},
    players: { Owner: { entity: { position: new Vec3(0.5, 64, 1.5) } } },
    heldItem: null,
    placed: [],
    inventory: { items: () => inventory.filter(item => item.count > 0), emptySlotCount: () => 30, slots: [] },
    blockAt: pos => world.get(pos.toString()) ?? Object.assign(Block.fromProperties('air', {}, 0), { position: pos.clone() }),
    findBlocks: ({ matching, point, maxDistance }) => [...world.values()]
      .filter(b => (Array.isArray(matching) ? matching.includes(b.type) : matching(b)) && b.position.distanceTo(point) <= maxDistance)
      .map(b => b.position),
    findBlock: ({ matching, point, maxDistance }) => [...world.values()].find(b => matching.includes(b.type) && b.position.distanceTo(point) <= maxDistance) ?? null,
    canDigBlock: () => true,
    dig: async block => {
      world.delete(block.position.toString())
      for (const [name, count] of drops[block.name]) {
        add(name, count)
        bot.emit('playerCollect', bot.entity, { getDroppedItem: () => ({ name, count }) })
      }
    },
    equip: async item => { bot.heldItem = item },
    placeBlock: async (soil, face) => {
      const seed = bot.heldItem
      seed.count--
      const crop = Object.entries(CROPS).find(([, c]) => c.seed === seed.name)[0]
      put(crop, soil.position.plus(face), { age: 0 })
      bot.placed.push(`${crop}@${soil.position.x}`)
    },
    pathfinder: {
      setMovements () {},
      setGoal () {},
      goto: async goal => { bot.entity.position = new Vec3(goal.x + 0.5, goal.y, goal.z + 0.5) }
    }
  })
  return bot
}

function harvest (bot, task = { params: {} }, options = {}) {
  const said = []
  const say = (key, ...args) => said.push([key, ...args].join(':'))
  const behavior = new Harvest({ bot, owner: 'Owner', say, movements: { companion: 'companion', farm: 'farm' } }, task, options)
  behavior.start()
  return new Promise(resolve => {
    const check = setInterval(() => {
      if (!behavior.done) return
      clearInterval(check)
      resolve({ said, task })
    }, 1)
  })
}

test('harvests only the ripe crops and plants each back with its own seed', async () => {
  const bot = farmBot([['wheat', 7], ['wheat', 3], ['carrots', 7]])
  const { said, task } = await harvest(bot)
  assert.deepStrictEqual(bot.placed.sort(), ['carrots@2', 'wheat@0'])
  assert.strictEqual(Number(bot.blockAt(new Vec3(1, 64, 0)).getProperties().age), 3, 'the young wheat is left alone')
  assert.strictEqual(bot.blockAt(new Vec3(1, 63, 0)).name, 'farmland')
  assert.deepStrictEqual(said, ['harvesting', 'harvested:1 pszenicy, 3 marchewki:2:0'])
  assert.deepStrictEqual(task.harvest.replant, [])
})

test('nothing ripe, or no crops at all: says so and does nothing', async () => {
  const young = farmBot([['wheat', 5], ['beetroots', 2]])
  assert.deepStrictEqual((await harvest(young)).said, ['nothingRipe'])
  assert.deepStrictEqual(young.placed, [])
  assert.deepStrictEqual((await harvest(farmBot([null, null]))).said, ['noCrops'])
})

test('works its way along a long field until nothing ripe is left near it, but not far from where it was asked', async () => {
  const bot = farmBot(Array.from({ length: 41 }, () => ['wheat', 7]), [{ name: 'wheat_seeds', count: 64 }])
  const { said } = await harvest(bot, { params: {} }, { dropDelayMs: 0 })
  const harvested = x => Number(bot.blockAt(new Vec3(x, 64, 0)).getProperties().age) === 0
  assert.ok(harvested(0) && harvested(15) && harvested(31), 'well past the 10 blocks around where it started')
  assert.ok(!harvested(33) && !harvested(40), 'no further than 32 blocks from where the player asked')
  assert.match(said.at(-1), /^harvested:32 pszenicy:32:0$/)
})
