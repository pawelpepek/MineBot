const test = require('node:test')
const assert = require('node:assert')
const registry = require('prismarine-registry')('1.21.11')
const { ACTIONS } = require('../src/actions')
const { untilFor, targetOf, alreadyHas, standsAtHome } = require('../src/plans/stepTargets')

const items = [{ name: 'oak_log', count: 2 }, { name: 'bow', count: 1 }]

test('a step is done at what it gathers or makes more than now; others once their task ran', () => {
  const collect = { action: ACTIONS.COLLECT, params: { resource: 'wood', count: 6 } }
  assert.deepStrictEqual(untilFor(collect, items, registry), { anyOf: [{ resource: 'wood', count: 8 }] })
  assert.deepStrictEqual(untilFor({ action: ACTIONS.CRAFT, params: { items: ['bow'] } }, items, registry), { anyOf: [{ items: ['bow'], count: 2 }] })
  assert.deepStrictEqual(untilFor({ action: ACTIONS.SMELT, params: { metal: 'iron' } }, items, registry), { anyOf: [{ items: ['iron_ingot'], count: 1 }] })
  assert.strictEqual(untilFor({ action: ACTIONS.GO_HOME, params: {} }, items, registry), null)
})

test('a collect or craft asks only for what its target still lacks; a chest without a number takes all', () => {
  const collect = { action: ACTIONS.COLLECT, params: { resource: 'wood' }, until: { anyOf: [{ resource: 'wood', count: 8 }] } }
  assert.deepStrictEqual(targetOf(collect), { resource: 'wood', count: 8 })
  const other = { action: ACTIONS.COLLECT, params: { resource: 'stone' }, until: collect.until }
  assert.strictEqual(targetOf(other), null, 'a target for something else')
  const take = { action: ACTIONS.TAKE_FROM_CHEST, params: { resource: 'iron' }, until: { anyOf: [{ resource: 'iron', count: 1 }] } }
  assert.strictEqual(targetOf(take), null)
})

test('nothing to make: one already carried, or a furnace or table at home', () => {
  assert.strictEqual(alreadyHas({ action: ACTIONS.CRAFT, params: { items: ['bow'] } }, items, registry), true)
  assert.strictEqual(alreadyHas({ action: ACTIONS.CRAFT, params: { items: ['bow'], count: 2 } }, items, registry), false, 'more were asked for')
  const home = { furnaces: [{}], tables: [] }
  assert.strictEqual(standsAtHome({ action: ACTIONS.CRAFT, params: { items: ['furnace'] } }, home), true)
  assert.strictEqual(standsAtHome({ action: ACTIONS.CRAFT, params: { items: ['crafting_table'] } }, home), false)
  assert.strictEqual(standsAtHome({ action: ACTIONS.CRAFT, params: { items: ['furnace'] } }, null), false, 'no home near')
})
