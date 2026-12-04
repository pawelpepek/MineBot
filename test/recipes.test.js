const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const registry = require('minecraft-data')('1.21.11')
const { planCraft, chooseCraft, inventoryCounts } = require('../src/items/recipes')
const { Craft, describeMissing } = require('../src/behaviors/craft')

const inventory = items => new Map(Object.entries(items))
const stepNames = plan => plan.steps.map(s => `${s.name}×${s.times}`)

test('a pickaxe from logs: planks, sticks, a crafting table put down first', () => {
  const plan = planCraft(registry, 'wooden_pickaxe', 1, inventory({ oak_log: 3 }))
  assert.deepStrictEqual(plan.missing, [])
  assert.strictEqual(plan.placeTable, true)
  assert.deepStrictEqual(stepNames(plan), ['oak_planks×1', 'crafting_table×1', 'oak_planks×1', 'oak_planks×1', 'stick×1', 'wooden_pickaxe×1'])
  assert.deepStrictEqual(plan.steps.map(s => s.table), [false, false, false, false, false, true])
})

test('with a table nearby no table is made, and the wood is enough with less', () => {
  const plan = planCraft(registry, 'wooden_pickaxe', 1, inventory({ oak_log: 2 }), { tableNearby: true })
  assert.deepStrictEqual(plan.missing, [])
  assert.strictEqual(plan.placeTable, false)
  assert.ok(!stepNames(plan).some(s => s.startsWith('crafting_table')))
})

test('torches use the coal or charcoal it has, and sticks left over from earlier steps', () => {
  const plan = planCraft(registry, 'torch', 8, inventory({ charcoal: 2, birch_planks: 2 }))
  assert.deepStrictEqual(plan.missing, [])
  assert.deepStrictEqual(stepNames(plan), ['stick×1', 'torch×2'])
})

test('what it lacks: raw materials, not storage blocks or nuggets', () => {
  const plan = planCraft(registry, 'iron_pickaxe', 1, inventory({ oak_log: 3 }))
  assert.deepStrictEqual(plan.missing, [{ name: 'iron_ingot', count: 3 }])
})

test('"zrób kilof": the best pickaxe it can make, else the one it lacks least for', () => {
  const pickaxes = ['wooden_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'diamond_pickaxe']
  assert.strictEqual(chooseCraft(registry, pickaxes, null, inventory({ oak_log: 3, cobblestone: 3 })).name, 'stone_pickaxe')
  assert.strictEqual(chooseCraft(registry, pickaxes, null, inventory({ oak_log: 3 })).name, 'wooden_pickaxe')
  const nothing = chooseCraft(registry, pickaxes, null, inventory({}))
  assert.strictEqual(nothing.name, 'wooden_pickaxe')
  assert.ok(nothing.plan.missing.every(m => m.name.endsWith('_log')))
  assert.strictEqual(chooseCraft(registry, ['bedrock'], null, inventory({})), null, 'no recipe')
})

test('any wood will do, so missing logs are named as wood', () => {
  assert.strictEqual(describeMissing({ name: 'cherry_log', count: 2 }), 'drewno (2)')
  assert.strictEqual(describeMissing({ name: 'iron_ingot', count: 3 }), 'iron ingot (3)', 'no Polish names loaded in this test')
})

// A bot standing on grass with 3 oak logs; crafting moves items as the game would.
function fakeBot () {
  const items = new Map([['oak_log', 3]])
  const log = []
  const bot = {
    registry,
    entity: { position: new Vec3(0.5, 64, 0.5) },
    entities: {},
    inventory: { items: () => [...items].filter(([, n]) => n > 0).map(([name, count]) => ({ name, count })) },
    findBlock: () => null,
    blockAt: pos => pos.y < 64 ? { name: 'grass_block', boundingBox: 'block', position: pos } : { name: 'air', boundingBox: 'empty', position: pos },
    recipesFor: (id, meta, count, table) => {
      const name = registry.items[id].name
      const recipe = registry.recipes[id].find(r => (r.inShape ?? [r.ingredients]).flat().every(i => i === null || items.get(registry.items[i].name) > 0))
      return recipe ? [{ name, recipe, table }] : []
    },
    craft: async ({ name, recipe, table }, times) => {
      for (const id of (recipe.inShape ? recipe.inShape.flat() : recipe.ingredients).filter(i => i !== null)) {
        const used = registry.items[id].name
        items.set(used, items.get(used) - times)
      }
      items.set(name, (items.get(name) ?? 0) + recipe.result.count * times)
      log.push(`craft ${name}×${times}${table ? ' at table' : ''}`)
    },
    equip: async item => log.push(`hold ${item.name}`),
    placeBlock: async (ground, face) => {
      items.set('crafting_table', items.get('crafting_table') - 1)
      log.push(`place on ${ground.name} at ${ground.position.offset(face.x, face.y, face.z)}`)
    },
    pathfinder: { goto: async () => log.push('walk to table'), setGoal () {} }
  }
  return { bot, items, log }
}

test('crafts the chain, putting a table down when it needs one', async () => {
  const { bot, items, log } = fakeBot()
  const said = []
  const craft = new Craft({ bot, say: (...args) => said.push(args) }, { items: ['wooden_pickaxe'], label: 'drewniany kilof' })
  await craft.run()
  assert.deepStrictEqual(log, [
    'craft oak_planks×1', 'craft crafting_table×1', 'craft oak_planks×1', 'craft oak_planks×1', 'craft stick×1',
    'hold crafting_table', 'place on grass_block at (1, 64, 0)', 'walk to table', 'craft wooden_pickaxe×1 at table'
  ])
  assert.strictEqual(items.get('wooden_pickaxe'), 1)
  assert.deepStrictEqual(said, [['crafting', 'drewniany kilof'], ['crafted', 'drewniany kilof']])
})

test('names what it lacks instead of starting', async () => {
  const { bot, log } = fakeBot()
  const said = []
  await new Craft({ bot, say: (...args) => said.push(args) }, { items: ['iron_pickaxe'], label: 'żelazny kilof' }).run()
  assert.deepStrictEqual(log, [])
  assert.deepStrictEqual(said, [['missingForCraft', 'żelazny kilof', ['iron ingot (3)']]])
  assert.deepStrictEqual(inventoryCounts([{ name: 'stick', count: 2 }, { name: 'stick', count: 3 }]), new Map([['stick', 5]]))
})

test('a bed is wool and planks: no dyeing another bed, no white wool from bones and black wool', () => {
  // Nov 4: "zrób łóżko" asked for blue wool, "białe łóżko" for a bone and black wool
  const beds = Object.keys(registry.itemsByName).filter(name => name.endsWith('_bed'))
  const any = chooseCraft(registry, beds, null, inventory({}), { tableNearby: true })
  assert.strictEqual(any.name, 'white_bed')
  assert.deepStrictEqual(any.plan.missing.map(m => [m.name.endsWith('_log') ? 'log' : m.name, m.count]), [['white_wool', 3], ['log', 1]])
  const ready = chooseCraft(registry, beds, null, inventory({ white_wool: 3, oak_log: 1 }), { tableNearby: true })
  assert.deepStrictEqual(ready.plan.missing, [])
  assert.deepStrictEqual(stepNames(ready.plan), ['oak_planks×1', 'white_bed×1'])
})

test('dyeing stays where it is the only way: red wool', () => {
  const plan = planCraft(registry, 'red_wool', 1, inventory({}), { tableNearby: true })
  assert.ok(plan.steps.some(step => step.name === 'red_wool'))
})
