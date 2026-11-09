const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { dropSource, isSourceOf } = require('../src/animalDrops')
const { HuntForDrops, searchSpots, DEFAULT_COUNT } = require('../src/behaviors/huntForDrops')
const { stepDoable } = require('../src/plans/planner')
const { ACTIONS } = require('../src/actions')
const registry = require('prismarine-registry')('1.21.11')

const animal = (name, metadata = [], id = 1, position = new Vec3(5, 64, 0)) => ({ id, name, metadata, position })

test('"skóra" is read with all things of leather, but it is leather that comes off animals', () => {
  assert.strictEqual(dropSource(['leather_helmet', 'leather', 'rabbit_hide']), 'leather')
  assert.strictEqual(dropSource(['leather_helmet']), null)
  assert.strictEqual(dropSource(undefined), null)
})

test('cows and wild horses, never a named animal, a calf or a tamed horse', () => {
  assert.ok(isSourceOf(animal('cow'), 'leather'))
  assert.ok(isSourceOf(animal('mooshroom'), 'leather'))
  const wild = []
  wild[17] = 0
  assert.ok(isSourceOf(animal('horse', wild), 'leather'))
  const tamed = []
  tamed[17] = 0x02
  assert.ok(!isSourceOf(animal('horse', tamed), 'leather'), 'somebody\'s horse')
  const named = []
  named[2] = { text: 'Mućka' }
  assert.ok(!isSourceOf(animal('cow', named), 'leather'))
  const calf = []
  calf[16] = true
  assert.ok(!isSourceOf(animal('cow', calf), 'leather'))
  assert.ok(!isSourceOf(animal('pig'), 'leather'))
  assert.ok(!isSourceOf(animal('donkey'), 'leather'))
})

test('the search goes round in widening rings', () => {
  const spots = searchSpots(new Vec3(100, 64, 100))
  assert.strictEqual(spots.length, 40)
  const distance = spot => Math.hypot(spot.x - 100, spot.z - 100)
  assert.ok(Math.abs(distance(spots[0]) - 40) < 2)
  assert.ok(Math.abs(distance(spots[39]) - 200) < 2)
  assert.ok(spots.every((spot, i) => i === 0 || distance(spot) >= distance(spots[i - 1]) - 2), 'nearest first')
})

function hunter ({ entities = {}, inventory = [], params = { resource: null, count: 3, items: ['leather'], label: 'skóra' }, plan } = {}) {
  const items = [...inventory]
  const said = []
  const bot = {
    registry,
    entity: { position: new Vec3(0, 64, 0) },
    entities,
    inventory: { items: () => items },
    pathfinder: { goal: null, setGoal (goal) { this.goal = goal }, goto: async () => {} }
  }
  const task = { params, plan }
  const behavior = new HuntForDrops({ bot, owner: 'Owner', say: (...args) => said.push(args) }, task)
  behavior.brought = 0
  behavior.bringToOwner = async () => { behavior.brought++ }
  return { behavior, items, said, task, bot }
}

test('it kills until it has what was asked for, and brings it', async () => {
  const { behavior, items, said } = hunter({ entities: { 1: animal('cow') } })
  behavior.kill = async () => { items.push({ name: 'leather', count: 1 }) }
  await behavior.run()
  assert.strictEqual(items.length, 3)
  assert.strictEqual(behavior.brought, 1)
  assert.deepStrictEqual(said, [['huntingForDrops', 'krów i koni', 'skóry']])
})

test('what it carried before doesn\'t count towards the number asked for', async () => {
  const { behavior, items } = hunter({ entities: { 1: animal('cow') }, inventory: [{ name: 'leather', count: 5 }] })
  behavior.kill = async () => { items.push({ name: 'leather', count: 1 }) }
  await behavior.run()
  assert.strictEqual(items.length, 4, 'three more')
})

test('with no animal in sight it walks the rings, and says when there are none', async () => {
  const { behavior, said } = hunter()
  const walked = []
  behavior.walkTowards = async spot => walked.push(spot)
  await behavior.run()
  assert.strictEqual(walked.length, 40)
  assert.strictEqual(behavior.brought, 0)
  assert.deepStrictEqual(said.at(-1), ['noAnimalsFound', 'krów i koni'])
  assert.strictEqual(behavior.failed, 'nie znalazłem w okolicy krów i koni')
})

test('finding fewer it says so and brings what it has', async () => {
  const { behavior, items, bot, said } = hunter()
  let walks = 0
  behavior.walkTowards = async () => { if (++walks === 1) bot.entities[1] = animal('cow') }
  behavior.kill = async () => {
    items.push({ name: 'leather', count: 1 })
    delete bot.entities[1]
  }
  await behavior.run()
  assert.deepStrictEqual(said.at(-1), ['foundOnly', 'skóry', 1])
  assert.strictEqual(behavior.brought, 1)
})

test('in a plan it keeps the leather for the next step', async () => {
  const { behavior, items } = hunter({ entities: { 1: animal('cow') }, plan: 1 })
  behavior.kill = async () => { items.push({ name: 'leather', count: 1 }) }
  await behavior.run()
  assert.strictEqual(behavior.brought, 0)
})

test('interrupted and started again, it goes on from where it was', async () => {
  const { behavior, items, task, said } = hunter({ entities: { 1: animal('cow') } })
  behavior.kill = async () => {
    items.push({ name: 'leather', count: 1 })
    behavior.stopped = true
  }
  await behavior.run()
  assert.strictEqual(behavior.brought, 0, 'stopped: nothing brought yet')
  const again = new HuntForDrops(behavior.ctx, task)
  again.bringToOwner = async () => { again.brought = true }
  again.kill = async () => { items.push({ name: 'leather', count: 1 }) }
  await again.run()
  assert.strictEqual(items.length, 3, 'three in all')
  assert.strictEqual(again.brought, true)
  assert.strictEqual(said.filter(([key]) => key === 'huntingForDrops').length, 1, 'announced once')
})

test('default count, and plans may ask for leather', () => {
  assert.strictEqual(DEFAULT_COUNT, 8)
  assert.strictEqual(stepDoable(registry, { action: ACTIONS.COLLECT, params: { items: ['leather_helmet', 'leather'] } }), true)
})
