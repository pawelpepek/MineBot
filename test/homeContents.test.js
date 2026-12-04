const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { Vec3 } = require('vec3')
const { HomeContents, nearestHome, describeContents, NEAR_HOME } = require('../src/memory/homeContents')
const { SurveyHome } = require('../src/behaviors/surveyHome')
const { TakeFromChest } = require('../src/behaviors/takeFromChest')
const { Smelt } = require('../src/behaviors/smelt')
const { Craft } = require('../src/behaviors/craft')
const { PlanRunner } = require('../src/plans/planRunner')
const { describeForPlanning } = require('../src/plans/planner')
const { parseCommand, isIncomplete } = require('../src/commands/chatParser')
const { smeltsPerUnit } = require('../src/items/smelting')
const { ACTIONS } = require('../src/actions')
const registry = require('prismarine-registry')('1.21.11')

const HOME = new Vec3(100, 64, 0)
const FURNACE_AT = { x: 102, y: 64, z: 0 }
const TABLE_AT = { x: 98, y: 64, z: 0 }
const CHEST_AT = { x: 100, y: 64, z: 3 }

function homesWith (contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homes-'))
  const homes = new HomeContents(path.join(dir, 'homes.json'))
  if (contents) homes.set('home', contents)
  return homes
}

const places = { all: () => [{ name: 'home', position: HOME, dimension: 'overworld' }], get: () => ({ position: HOME, dimension: 'overworld' }) }

const stocked = () => ({
  furnaces: [{ ...FURNACE_AT, fuel: { name: 'coal', count: 12 } }],
  tables: [{ ...TABLE_AT }],
  chests: [{ ...CHEST_AT, items: [{ name: 'iron_ingot', count: 24 }] }]
})

// Blocks by position; windows give what `windows` holds for that block's name.
function world ({ at = new Vec3(90, 64, 0), blocks = [], items = [], windows = {} } = {}) {
  const placed = blocks.map(([name, { x, y, z }, properties = {}]) => ({ name, position: new Vec3(x, y, z), getProperties: () => properties }))
  const inventory = items.map(([name, count]) => ({ name, count, type: registry.itemsByName[name].id }))
  const walked = []
  const bot = {
    registry,
    game: { dimension: 'minecraft:overworld' },
    entity: { position: at },
    inventory: { items: () => inventory, slots: [] },
    findBlock: () => null,
    findBlocks: () => placed.map(block => block.position),
    blockAt: pos => placed.find(block => block.position.equals(pos)) ?? null,
    pathfinder: { goto: async goal => { walked.push(goal) }, setGoal () {} },
    openFurnace: async block => windows[block.name],
    openContainer: async block => windows[block.name]
  }
  return { bot, inventory, walked }
}

function furnaceWindow (fuel) {
  return {
    slots: [null, fuel, null],
    async putFuel (type, meta, count) { this.putFuelCount = count; this.slots[1] = { name: 'coal', type, count } },
    async putInput (type, meta, count) { this.slots[0] = { type, count }; this.slots[0] = null; this.slots[2] = null; this.inputCount = count },
    inputItem () { return this.slots[0] },
    fuelItem () { return this.slots[1] },
    outputItem () { return this.slots[2] },
    close () { this.closed = true }
  }
}

function chestWindow (items) {
  const held = items.map(([name, count]) => ({ name, count, type: registry.itemsByName[name].id }))
  return {
    containerItems: () => held.filter(item => item.count > 0),
    async withdraw (type, meta, count) { held.find(item => item.type === type).count -= count; this.took = count },
    close () {}
  }
}

async function finished (behavior) {
  behavior.start()
  for (let i = 0; i < 200 && !behavior.done; i++) await new Promise(resolve => setImmediate(resolve))
  assert.ok(behavior.done)
}

test('the home it is near, not one too far or in another dimension', () => {
  const homes = homesWith(stocked())
  const near = world({ at: HOME.offset(10, 0, 0) }).bot
  assert.strictEqual(nearestHome({ bot: near, places, homes }).key, 'home')
  assert.strictEqual(nearestHome({ bot: world({ at: HOME.offset(NEAR_HOME + 1, 0, 0) }).bot, places, homes }), null)
  const nether = { all: () => [{ name: 'home', position: HOME, dimension: 'the_nether' }] }
  assert.strictEqual(nearestHome({ bot: near, places: nether, homes }), null)
  assert.strictEqual(nearestHome({ bot: near, places, homes: homesWith() }), null, 'never looked through')
})

test('a furnace with coal is said as such, and the chests added up', () => {
  const contents = stocked()
  contents.furnaces.push({ x: 1, y: 1, z: 1, fuel: null })
  contents.chests.push({ x: 2, y: 2, z: 2, items: [{ name: 'iron_ingot', count: 6 }] })
  assert.strictEqual(describeContents(contents), 'piec (w środku 12× coal), piec (bez opału), stół rzemieślniczy; w skrzyniach: 30× iron_ingot')
})

test('"tu jest dom": looks into furnaces and chests, and the second half of a double chest counts once', async () => {
  const homes = homesWith()
  const { bot, walked } = world({
    blocks: [
      ['furnace', FURNACE_AT],
      ['crafting_table', TABLE_AT],
      ['chest', CHEST_AT, { type: 'left' }],
      ['chest', { ...CHEST_AT, z: 4 }, { type: 'right' }]
    ],
    windows: { furnace: { ...furnaceWindow({ name: 'coal', count: 12 }) }, chest: chestWindow([['iron_ingot', 20], ['iron_ingot', 4], ['bread', 2]]) }
  })
  const said = []
  await finished(new SurveyHome({ bot, places, homes, say: (...args) => said.push(args) }, { key: 'home' }))
  assert.deepStrictEqual(homes.get('home'), {
    furnaces: [{ ...FURNACE_AT, fuel: { name: 'coal', count: 12 } }],
    tables: [{ ...TABLE_AT }],
    chests: [{ ...CHEST_AT, items: [{ name: 'iron_ingot', count: 24 }, { name: 'bread', count: 2 }] }]
  })
  assert.strictEqual(walked.length, 2, 'walks to what it has to open; a table needs no opening')
  assert.strictEqual(said[0][0], 'homeSurveyed')
})

test('coming home it looks quietly; too far away it does not walk off to look', async () => {
  const homes = homesWith()
  const { bot } = world({ blocks: [['crafting_table', TABLE_AT]] })
  const said = []
  await finished(new SurveyHome({ bot, places, homes, say: (...args) => said.push(args) }, { key: 'home', quiet: true }))
  assert.deepStrictEqual(said, [])
  assert.strictEqual(homes.get('home').tables.length, 1)
  const far = homesWith()
  await finished(new SurveyHome({ bot: world({ at: HOME.offset(60, 0, 0) }).bot, places, homes: far, say () {} }, { key: 'home' }))
  assert.strictEqual(far.get('home'), null)
})

test('stopped half-way, the last look stands', async () => {
  const homes = homesWith(stocked())
  const { bot } = world({ blocks: [['furnace', FURNACE_AT]], windows: { furnace: furnaceWindow(null) } })
  const survey = new SurveyHome({ bot, places, homes, say () {} }, { key: 'home' })
  bot.pathfinder.goto = async () => survey.stop()
  await finished(survey)
  assert.deepStrictEqual(homes.get('home'), stocked())
})

test('no fuel on the bot: it walks to the home furnace with coal and smelts with that', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const homes = homesWith(stocked())
  const window = furnaceWindow({ name: 'coal', count: 12 })
  const { bot, walked } = world({ blocks: [['furnace', FURNACE_AT]], items: [['raw_iron', 5]], windows: { furnace: window } })
  const said = []
  const smelt = new Smelt({ bot, places, homes, say: (...args) => said.push(args) }, { metal: 'iron', label: 'żelaza' })
  smelt.start()
  for (let i = 0; i < 50 && !window.inputCount; i++) await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.tick(1000)
  for (let i = 0; i < 50 && !smelt.done; i++) await new Promise(resolve => setImmediate(resolve))
  assert.strictEqual(window.inputCount, 5)
  assert.strictEqual(window.putFuelCount, undefined, 'nothing added')
  assert.ok(walked.length >= 1)
  assert.ok(said.some(([key]) => key === 'smelted'))
  assert.ok(!said.some(([key]) => key === 'noFuel'))
})

test('fuel in the furnace is used up to what it covers; the same fuel tops it up', async () => {
  const smelt = (window, items) => {
    const { bot } = world({ items })
    return new Smelt({ bot, say () {} }, {}).loadFuel(window, items.length ? { name: 'coal', count: 3 } : null, 20)
  }
  assert.strictEqual(await smelt(furnaceWindow({ name: 'coal', count: 1 }), []), 8, 'one coal, eight items')
  const topped = furnaceWindow({ name: 'coal', count: 1 })
  assert.strictEqual(await smelt(topped, [['coal', 3]]), 20)
  assert.strictEqual(topped.putFuelCount, 2, '12 more items, 2 coal')
  assert.strictEqual(await smelt(furnaceWindow({ name: 'oak_planks', count: 2 }), [['coal', 3]]), 3, 'another fuel can\'t go on top')
  assert.strictEqual(await smelt(furnaceWindow(null), []), 0)
})

test('a home furnace that is gone: without fuel it says so, it doesn\'t build one', async () => {
  const homes = homesWith(stocked())
  const { bot } = world({ items: [['raw_iron', 5]] })
  const said = []
  await finished(new Smelt({ bot, places, homes, say: (...args) => said.push(args) }, { metal: 'iron' }))
  assert.deepStrictEqual(said.map(([key]) => key), ['noFuel'])
})

test('what burns: every fuel a furnace may hold, not ore', () => {
  assert.strictEqual(smeltsPerUnit('coal'), 8)
  assert.strictEqual(smeltsPerUnit('charcoal'), 8)
  assert.strictEqual(smeltsPerUnit('coal_block'), 80)
  assert.strictEqual(smeltsPerUnit('oak_planks'), 1.5)
  assert.strictEqual(smeltsPerUnit('raw_iron'), 0)
})

test('a recipe that needs a table uses the one at home instead of making a new one', async () => {
  const homes = homesWith(stocked())
  const { bot, walked } = world({ blocks: [['crafting_table', TABLE_AT]] })
  const craft = new Craft({ bot, places, homes, say () {} }, {})
  const table = await craft.tableAtHome(homes.get('home').tables[0])
  assert.strictEqual(table.name, 'crafting_table')
  assert.strictEqual(walked.length, 1)
  assert.strictEqual(await new Craft({ bot: world().bot, say () {} }, {}).tableAtHome(homes.get('home').tables[0]), null, 'gone: it makes one after all')
})

test('"weź 12 węgla ze skrzyni" is read as taking, not as digging or picking up', () => {
  const coal = parseCommand('weź 12 węgla ze skrzyni')
  assert.strictEqual(coal.action, ACTIONS.TAKE_FROM_CHEST)
  assert.strictEqual(coal.params.resource, 'coal')
  assert.strictEqual(coal.params.count, 12)
  assert.strictEqual(parseCommand('przynieś żelazo ze skrzyni').action, ACTIONS.TAKE_FROM_CHEST)
  assert.strictEqual(parseCommand('weź to').action, ACTIONS.PICK_UP)
  assert.strictEqual(isIncomplete(parseCommand('weź coś ze skrzyni')), true)
})

test('it takes what was asked from the chest and the record follows', async () => {
  const homes = homesWith(stocked())
  const window = chestWindow([['iron_ingot', 24]])
  const { bot } = world({ blocks: [['chest', CHEST_AT]], windows: { chest: window } })
  const said = []
  await finished(new TakeFromChest({ bot, places, homes, say: (...args) => said.push(args) }, { resource: 'iron', count: 10, label: 'żelaza' }))
  assert.strictEqual(window.took, 10)
  assert.deepStrictEqual(said, [['tookFromChest', 10, 'żelaza']])
  assert.deepStrictEqual(homes.get('home').chests[0].items, [{ name: 'iron_ingot', count: 14 }])
})

test('nothing of that in the chests, or no home near: said, and given to the plan as the reason', async () => {
  const homes = homesWith(stocked())
  const { bot } = world({ blocks: [['chest', CHEST_AT]], windows: { chest: chestWindow([]) } })
  const none = new TakeFromChest({ bot, places, homes, say () {} }, { resource: 'diamond', label: 'diamentów' })
  await finished(none)
  assert.strictEqual(none.failed, 'nie ma w skrzyniach: diamentów')
  const far = new TakeFromChest({ bot: world({ at: new Vec3(900, 64, 0) }).bot, places, homes, say () {} }, { resource: 'iron' })
  await finished(far)
  assert.strictEqual(far.failed, 'nie jestem przy domu ze skrzynią')
})

test('the planner is told what is in the home it is near', () => {
  const homes = homesWith(stocked())
  const { bot } = world()
  Object.assign(bot, { health: 20, food: 20, entities: {}, time: { isDay: true }, inventory: { items: () => [], slots: [] } })
  bot.entity.position = new Vec3(90, 64, 0)
  bot.entity.floored = undefined
  const state = describeForPlanning({ bot, places, homes })
  assert.match(state, /Dom \(10 bloków stąd\): piec \(w środku 12× coal\), stół rzemieślniczy; w skrzyniach: 24× iron_ingot\./)
  bot.entity.position = new Vec3(900, 64, 0)
  assert.doesNotMatch(describeForPlanning({ bot, places, homes }), /Dom /)
})

test('"zrób piec" on the way is skipped when the home has one, but not when it is the goal', () => {
  const homes = homesWith(stocked())
  const { bot } = world()
  const runner = new PlanRunner({ bot, places, homes, say () {} }, { all: () => [], get: () => null, save () {} })
  const furnace = { action: ACTIONS.CRAFT, params: { items: ['furnace'] } }
  assert.strictEqual(runner.isAtHome(furnace), true)
  assert.strictEqual(runner.isAtHome({ action: ACTIONS.CRAFT, params: { items: ['crafting_table'] } }), true)
  assert.strictEqual(runner.isAtHome({ action: ACTIONS.CRAFT, params: { items: ['furnace'], count: 2 } }), false, 'more than one was asked for')
  assert.strictEqual(runner.isAtHome({ action: ACTIONS.CRAFT, params: { items: ['bow'] } }), false)
  const plan = { id: 1, name: 'p', status: 'active', steps: [{ goal: 'zrób piec', ...furnace, status: 'pending', attempts: 0 }] }
  runner.store = { get: () => plan, all: () => [plan], save () {}, remove () {} }
  runner.activeId = 1
  const task = runner.next()
  assert.strictEqual(task.action, ACTIONS.CRAFT, 'the plan\'s last step is what the player asked for')
})
