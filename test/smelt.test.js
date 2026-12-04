const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { inputsFor, chooseFuel } = require('../src/items/smelting')
const { Smelt } = require('../src/behaviors/smelt')
const registry = require('prismarine-registry')('1.21.11')

test('what goes in for a metal, food or charcoal', () => {
  assert.deepStrictEqual(inputsFor({ metal: 'iron' }).sort(), ['deepslate_iron_ore', 'iron_ore', 'raw_iron'])
  assert.ok(inputsFor({ food: true }).includes('porkchop'))
  assert.ok(inputsFor({ charcoal: true }).includes('oak_log'))
  assert.deepStrictEqual(inputsFor({ names: ['glass'] }).sort(), ['red_sand', 'sand'], 'named by what comes out')
})

test('fuel: coal first, planks next, never the logs being turned into charcoal', () => {
  const have = items => new Map(items)
  assert.deepStrictEqual(chooseFuel(have([['coal', 3], ['oak_planks', 20]]), 10, []), { name: 'coal', count: 2 })
  assert.deepStrictEqual(chooseFuel(have([['oak_planks', 20]]), 10, []), { name: 'oak_planks', count: 7 })
  assert.strictEqual(chooseFuel(have([['oak_log', 5]]), 4, inputsFor({ charcoal: true })), null)
  assert.strictEqual(chooseFuel(have([['diamond', 5]]), 4, []), null)
})

// A furnace 3 blocks away that smelts instantly: each poll moves the whole input to the output.
function furnaceBot (items) {
  const inventory = items.map(([name, count]) => ({ name, count }))
  const furnace = { name: 'furnace', position: new Vec3(3, 64, 0) }
  const window = {
    slots: [null, null, null],
    async putFuel (type, meta, count) { this.slots[1] = { type, count } },
    async putInput (type, meta, count) { this.slots[0] = { type, count } },
    inputItem () { return this.slots[0] },
    fuelItem () { return this.slots[1] },
    outputItem () { return this.slots[2] },
    async takeOutput () { inventory.push({ name: 'iron_ingot', count: this.slots[2].count }); this.slots[2] = null },
    close () { this.closed = true }
  }
  const bot = new EventEmitter()
  Object.assign(bot, {
    registry,
    inventory: { items: () => inventory },
    findBlock: () => furnace,
    pathfinder: { goto: async () => {}, setGoal () {} },
    openFurnace: async () => window
  })
  return { bot, window }
}

test('iron goes into the nearest furnace with coal, and the ingots come out', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const { bot, window } = furnaceBot([['raw_iron', 5], ['coal', 2]])
  const said = []
  const smelt = new Smelt({ bot, say: (...args) => said.push(args) }, { metal: 'iron', label: 'żelaza' })
  smelt.start()
  for (let i = 0; i < 20 && !window.slots[0]; i++) await new Promise(resolve => setImmediate(resolve))
  assert.deepStrictEqual(window.slots[0], { type: registry.itemsByName.raw_iron.id, count: 5 })
  assert.deepStrictEqual(window.slots[1], { type: registry.itemsByName.coal.id, count: 1 })
  window.slots[2] = { count: 5 }
  window.slots[0] = null
  t.mock.timers.tick(1000)
  for (let i = 0; i < 20 && !smelt.done; i++) await new Promise(resolve => setImmediate(resolve))
  assert.ok(smelt.done)
  assert.ok(window.closed)
  assert.deepStrictEqual(said.at(-1).slice(0, 1).concat(said.at(-1).slice(2)), ['smelted', 5])
})

test('stopped while crafting a furnace, the craft stops too', async () => {
  const table = { name: 'crafting_table', position: new Vec3(1, 64, 0) }
  const inventory = [{ name: 'raw_iron', count: 5 }, { name: 'coal', count: 2 }, { name: 'cobblestone', count: 8 }]
  const walk = { arrive: null }
  let crafts = 0
  const bot = new EventEmitter()
  Object.assign(bot, {
    registry,
    inventory: { items: () => inventory },
    findBlock: ({ matching }) => matching === registry.blocksByName.crafting_table.id ? table : null,
    pathfinder: { goto: () => new Promise(resolve => { walk.arrive = resolve }), setGoal () {} },
    recipesFor: () => [{}],
    craft: async () => { crafts++ }
  })
  const smelt = new Smelt({ bot, say () {} }, { metal: 'iron', label: 'żelaza' })
  smelt.start()
  for (let i = 0; i < 20 && !walk.arrive; i++) await new Promise(resolve => setImmediate(resolve))
  assert.ok(walk.arrive, 'on its way to the crafting table')
  smelt.stop() // a fight pre-empts it
  walk.arrive()
  for (let i = 0; i < 20 && !smelt.done; i++) await new Promise(resolve => setImmediate(resolve))
  assert.ok(smelt.done)
  assert.strictEqual(crafts, 0, 'nothing is crafted after the stop')
})

test('nothing to smelt, or nothing to burn: it says so and does nothing', async () => {
  for (const [items, expected] of [[[['coal', 2]], 'nothingToSmelt'], [[['raw_iron', 5]], 'noFuel']]) {
    const { bot } = furnaceBot(items)
    const said = []
    const smelt = new Smelt({ bot, say: (...args) => said.push(args[0]) }, { metal: 'iron', label: 'żelaza' })
    smelt.start()
    for (let i = 0; i < 20 && !smelt.done; i++) await new Promise(resolve => setImmediate(resolve))
    assert.deepStrictEqual(said, [expected])
  }
})
