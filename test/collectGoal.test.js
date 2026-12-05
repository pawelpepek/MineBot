const test = require('node:test')
const assert = require('node:assert')
const registry = require('prismarine-registry')('1.21.11')
const { resolveResource, resolveOreGroup } = require('../src/world/resources')
const { collectGoal } = require('../src/behaviors/collect/goal')

function botWith (inventory) {
  return { registry, inventory: { items: () => inventory } }
}

const ids = names => names.map(name => registry.blocksByName[name].id)

test('one resource: counted from when the run began, against a count read afresh each round', () => {
  const inventory = [{ name: 'oak_log', count: 5 }]
  const task = { params: { resource: 'wood', count: 4 }, progress: 1 }
  const goal = collectGoal(botWith(inventory), task, resolveResource(registry, 'wood'))
  assert.deepStrictEqual(goal.round().collected, 1, 'what it carried before does not count')
  inventory[0].count = 7
  const round = goal.round()
  assert.strictEqual(round.collected, 3)
  assert.strictEqual(round.enough, false)
  assert.strictEqual(round.extras, null)
  task.params.count = 3 // the same command said again with another count
  assert.strictEqual(goal.round().enough, true)
})

test('shares: a kind that has its share is only taken beside the bot, and it is done when every share is', () => {
  const inventory = []
  const task = { params: { ores: ['coal', 'iron', 'copper'], each: { coal: 2, iron: 2 }, aside: ['copper'] } }
  const goal = collectGoal(botWith(inventory), task, resolveOreGroup(registry, ['coal', 'iron', 'copper']))
  let round = goal.round()
  assert.strictEqual(round.enough, false)
  assert.ok(ids(['coal_ore', 'iron_ore']).every(id => round.wanted.blockIds.includes(id)))
  assert.ok(!round.wanted.blockIds.includes(registry.blocksByName.copper_ore.id), 'copper is set aside')
  assert.ok(round.extras.blockIds.includes(registry.blocksByName.copper_ore.id))

  inventory.push({ name: 'coal', count: 3 })
  round = goal.round()
  assert.strictEqual(round.collected, 2, 'more coal than its share counts as the share')
  assert.ok(!round.wanted.blockIds.includes(registry.blocksByName.coal_ore.id), 'coal has its share')
  assert.ok(round.extras.blockIds.includes(registry.blocksByName.coal_ore.id), 'but is still taken right beside it')
  assert.ok(!round.active.blockIds.includes(registry.blocksByName.coal_ore.id))
  assert.deepStrictEqual(task.shares, [{ key: 'coal', got: 2, count: 2 }, { key: 'iron', got: 0, count: 2 }])

  inventory.push({ name: 'raw_iron', count: 2 })
  assert.strictEqual(goal.round().enough, true)
})

test('shares: enough ore dug ends the trip with a share still open', () => {
  const inventory = []
  const params = { ores: ['coal', 'gold'], each: { coal: 8, gold: 8 }, enough: { blocks: 10, full: ['coal'], anyFull: ['coal'] } }
  const task = { params }
  const goal = collectGoal(botWith(inventory), task, resolveOreGroup(registry, ['coal', 'gold']))
  assert.strictEqual(goal.round().enough, false)
  inventory.push({ name: 'coal', count: 8 })
  task.oreBlocks = 9
  assert.strictEqual(goal.round().enough, false, 'not yet enough blocks dug')
  task.oreBlocks = 10
  assert.strictEqual(goal.round().enough, true, 'gold 0 of 8, but the trip is done')
})

test('shares: a task that starts again goes on from what it got of each share', () => {
  const inventory = [{ name: 'coal', count: 8 }, { name: 'raw_iron', count: 1 }]
  const params = { ores: ['coal', 'iron'], each: { coal: 8, iron: 16 } }
  const task = { params, shares: [{ key: 'coal', got: 8, count: 8 }, { key: 'iron', got: 1, count: 16 }], progress: 9 }
  // after an escape's replan: a new goal for the same task, the coal and iron still carried
  const goal = collectGoal(botWith(inventory), task, resolveOreGroup(registry, ['coal', 'iron']))
  let round = goal.round()
  assert.deepStrictEqual(task.shares, [{ key: 'coal', got: 8, count: 8 }, { key: 'iron', got: 1, count: 16 }])
  assert.strictEqual(round.collected, 9, 'not counted twice')
  assert.ok(!round.wanted.blockIds.includes(registry.blocksByName.coal_ore.id), 'coal still has its share')
  inventory[1].count = 3
  round = goal.round()
  assert.deepStrictEqual(task.shares[1], { key: 'iron', got: 3, count: 16 })
  assert.strictEqual(round.collected, 11)
})

test('shares: coal used up on the way (torches) still counts as dug', () => {
  const inventory = [{ name: 'coal', count: 1 }]
  const task = { params: { ores: ['coal', 'iron'], each: { coal: 8, iron: 16 } } }
  const goal = collectGoal(botWith(inventory), task, resolveOreGroup(registry, ['coal', 'iron']))
  goal.round()
  inventory[0].count = 4 // dug 3
  goal.round()
  inventory[0].count = 1 // 3 made into torches
  goal.round()
  assert.deepStrictEqual(task.shares[0], { key: 'coal', got: 3, count: 8 }, 'not 0, and never below it')
  inventory[0].count = 3 // dug 2 more
  goal.round()
  assert.deepStrictEqual(task.shares[0], { key: 'coal', got: 5, count: 8 })
})

test('shares: one that comes first is all it looks for, not deep, until it has it or none is left', () => {
  const inventory = []
  const task = { params: { ores: ['coal', 'iron', 'gold'], each: { coal: 2, iron: 2, gold: 2 }, first: ['coal'] } }
  const goal = collectGoal(botWith(inventory), task, resolveOreGroup(registry, ['coal', 'iron', 'gold']))
  let round = goal.round()
  assert.strictEqual(round.deep, false)
  assert.deepStrictEqual(round.wanted.blockIds, ids(['coal_ore', 'deepslate_coal_ore']))
  assert.ok(round.extras.blockIds.includes(registry.blocksByName.iron_ore.id), 'iron right beside it is still taken')
  inventory.push({ name: 'coal', count: 2 })
  round = goal.round()
  assert.strictEqual(round.deep, true, 'coal done: down it goes')
  assert.ok(round.wanted.blockIds.includes(registry.blocksByName.deepslate_gold_ore.id))
  inventory[0].count = 1 // a fresh round with coal short again, but the coal up there is all dug
  const again = collectGoal(botWith(inventory), { params: task.params, firstPassed: true }, resolveOreGroup(registry, ['coal', 'iron', 'gold']))
  assert.strictEqual(again.round().deep, true)
})
