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
