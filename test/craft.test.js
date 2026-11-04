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
  behavior.walkTo = async () => {}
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
