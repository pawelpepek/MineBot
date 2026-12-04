const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const registry = require('minecraft-data')('1.21.11')
const { Craft } = require('../src/behaviors/craft')

// A craft whose table and clicking are stubbed: what it would craft is recorded.
async function craft (items, params) {
  const said = []
  const crafted = []
  const bot = { registry, inventory: { items: () => items } }
  const behavior = new Craft({ bot, say: (...args) => said.push(args) }, params)
  behavior.nearestTable = () => ({ position: new Vec3(1, 64, 0) })
  behavior.goNear = async () => {}
  behavior.craftStep = async step => crafted.push(step.name)
  await behavior.run()
  return { said, crafted, behavior }
}

test('a pickaxe it already carries doesn\'t count: "zrób żelazny kilof" makes another', async () => {
  // Nov 4: with one in the pack it said "Robię…" and "Gotowe" at once, twice, and made nothing
  const { crafted } = await craft([{ name: 'iron_pickaxe', count: 1 }, { name: 'iron_ingot', count: 3 }, { name: 'stick', count: 2 }],
    { items: ['iron_pickaxe'], label: 'żelazny kilof' })
  assert.deepStrictEqual(crafted, ['iron_pickaxe'])
})

test('missing materials are said, and ask for a plan', async () => {
  const { said, crafted, behavior } = await craft([{ name: 'stick', count: 2 }], { items: ['iron_pickaxe'], label: 'żelazny kilof' })
  assert.deepStrictEqual(crafted, [])
  assert.strictEqual(said[0][0], 'missingForCraft')
  assert.match(behavior.needsPlan, /^zrób żelazny kilof; brakuje: /)
})

const { ItemNames, useItemNames } = require('../src/items/itemNames')
const { parseCommand } = require('../src/commands/chatParser')
const { mostCraftable } = require('../src/items/recipes')

const CRAFT_LANG = {
  'item.minecraft.bread': 'Chleb',
  'item.minecraft.wheat': 'Pszenica',
  'item.minecraft.minecart': 'Wagonik',
  'item.minecraft.chest_minecart': 'Wagonik ze skrzynią',
  'block.minecraft.chest': 'Skrzynia'
}

function craftCommand (t, text) {
  useItemNames(new ItemNames(registry, CRAFT_LANG))
  t.after(() => useItemNames(null))
  return parseCommand(text)
}

test('"zrób chleby ze swojej pszenicy": bread is made, wheat is what from, and as many as it can', t => {
  assert.deepStrictEqual(craftCommand(t, 'Zrób chleby ze swojej pszenicy.').params, { items: ['bread'], label: 'chleb', count: null, all: true })
})

test('one bread, a number, or no material: not "as many as it can"', t => {
  assert.strictEqual(craftCommand(t, 'zrób chleb ze swojej pszenicy').params.all, undefined)
  assert.deepStrictEqual(craftCommand(t, 'zrób 3 chleby z pszenicy').params, { items: ['bread'], label: 'chleb', count: 3 })
  assert.strictEqual(craftCommand(t, 'zrób chleby').params.all, undefined)
  assert.strictEqual(craftCommand(t, 'zrób wszystkie chleby').params.all, true)
})

test('a name with "ze" in it stays one item', t => {
  assert.deepStrictEqual(craftCommand(t, 'zrób wagonik ze skrzynią').params.items, ['chest_minecart'])
})

test('as many as what it carries makes, the rest of the wheat stays', () => {
  const have = new Map([['wheat', 10]])
  assert.strictEqual(mostCraftable(registry, ['bread'], have, { tableNearby: true }), 3)
  assert.strictEqual(mostCraftable(registry, ['bread'], new Map(), { tableNearby: true }), 0)
})

test('chleby from its own wheat: three from ten, the wheat counted as material', async () => {
  const steps = []
  const bot = { registry, inventory: { items: () => [{ name: 'wheat', count: 10 }] } }
  const behavior = new Craft({ bot, say () {} }, { items: ['bread'], label: 'chleb', count: null, all: true })
  behavior.nearestTable = () => ({ position: new Vec3(1, 64, 0) })
  behavior.goNear = async () => {}
  behavior.craftStep = async step => steps.push([step.name, step.times])
  await behavior.run()
  assert.deepStrictEqual(steps, [['bread', 3]])
})

test('"ze swojej pszenicy" with none: it says so and doesn\'t go off to get some', async () => {
  const { said, crafted, behavior } = await craft([], { items: ['bread'], label: 'chleb', count: null, all: true })
  assert.deepStrictEqual(crafted, [])
  assert.strictEqual(said[0][0], 'missingForCraft')
  assert.strictEqual(behavior.needsPlan, undefined)
})

test('a long craft goes in batches, each with a fresh look at the inventory', async () => {
  const { craftStep } = require('../src/behaviors/craft')
  const batches = []
  const bot = { registry, recipesFor: () => [{ id: 1 }], craft: async (recipe, times) => batches.push(times) }
  await craftStep(bot, { name: 'bread', times: 20, recipe: { result: { count: 1 } } }, {})
  assert.deepStrictEqual(batches, [8, 8, 4])
})

test('failing half-way it says how many it did make', async t => {
  t.mock.method(console, 'log', () => {})
  const items = [{ name: 'wheat', count: 30 }]
  const said = []
  const behavior = new Craft({ bot: { registry, inventory: { items: () => items } }, say: (...args) => said.push(args) }, { items: ['bread'], label: 'chleb', count: null, all: true })
  behavior.nearestTable = () => ({ position: new Vec3(1, 64, 0) })
  behavior.goNear = async () => {}
  behavior.craftStep = async () => {
    items.push({ name: 'bread', count: 8 })
    throw new Error('missing ingredient')
  }
  behavior.start()
  for (let i = 0; i < 50 && !behavior.done; i++) await new Promise(resolve => setImmediate(resolve))
  assert.deepStrictEqual(said.at(-1), ['craftedSome', 'chleb', 8])
})
