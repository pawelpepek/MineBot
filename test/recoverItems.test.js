const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { RecoverItems } = require('../src/behaviors/recoverItems')
const { recordDeath } = require('../src/deathSpot')

const DEATH_SPOT = new Vec3(100, 40, 100)

function item (id, x, y, z) {
  return { id, name: 'item', position: new Vec3(x, y, z), isValid: true }
}

// The pathfinder walks anywhere it's asked to; following an item picks it up.
function fakeBot ({ items = [], reachable = true, dimension = 'minecraft:overworld' } = {}) {
  const bot = new EventEmitter()
  const entity = { position: new Vec3(0, 64, 0) }
  Object.assign(bot, {
    entity,
    game: { dimension, minY: -64 },
    entities: Object.fromEntries(items.map(i => [i.id, i])),
    goals: [],
    pathfinder: {
      async goto (goal) {
        if (!reachable) throw new Error('No path')
        entity.position = new Vec3(goal.x, goal.y, goal.z)
      },
      setGoal (goal) {
        bot.goals.push(goal)
        const target = goal?.entity
        if (!target) return
        setImmediate(() => {
          entity.position = target.position.clone()
          target.isValid = false
          bot.emit('playerCollect', entity, target)
        })
      }
    }
  })
  return bot
}

function run (bot, lastDeath) {
  const said = []
  const ctx = { bot, lastDeath, say: (key, ...args) => said.push([key, ...args]) }
  const behavior = new RecoverItems(ctx)
  behavior.start()
  return new Promise(resolve => {
    const check = setInterval(() => {
      if (!behavior.done) return
      clearInterval(check)
      resolve({ said, ctx, bot })
    }, 5)
  })
}

const death = { position: DEATH_SPOT, dimension: 'overworld', lost: false }

test('walks back and picks up the items around the death spot, not ones far away', async () => {
  const near = [item(1, 101, 40, 100), item(2, 104, 45, 98)] // the second floated up and drifted
  const far = item(3, 160, 40, 100)
  const { said, ctx, bot } = await run(fakeBot({ items: [...near, far] }), death)
  assert.deepStrictEqual(said, [['goingForItems'], ['recovered', 2]])
  assert.ok(near.every(i => !i.isValid))
  assert.ok(far.isValid)
  assert.strictEqual(ctx.lastDeath, null, 'one trip is enough')
  assert.strictEqual(bot.goals.at(-1), null)
})

test('says so when nothing is left there', async () => {
  const { said } = await run(fakeBot(), death)
  assert.deepStrictEqual(said, [['goingForItems'], ['recoveredNothing', 0]])
})

test('gives up when the death spot cannot be reached', async () => {
  const { said, ctx } = await run(fakeBot({ reachable: false, items: [item(1, 101, 40, 100)] }), death)
  assert.deepStrictEqual(said, [['goingForItems'], ['cantReachDeathSpot']])
  assert.strictEqual(ctx.lastDeath, death, 'can try again later')
})

test('does not go when there is nothing to go for', async () => {
  assert.deepStrictEqual((await run(fakeBot(), null)).said, [['noDeathSpot']])
  assert.deepStrictEqual((await run(fakeBot(), { ...death, lost: true })).said, [['itemsLost']])
  assert.deepStrictEqual((await run(fakeBot({ dimension: 'minecraft:the_nether' }), death)).said, [['deathElsewhere']])
})

test('a death in lava or below the world loses the items', () => {
  const bot = fakeBot()
  bot.entity.position = new Vec3(5.5, 12, -3.2)
  assert.strictEqual(recordDeath(bot).lost, false)
  assert.strictEqual(recordDeath(bot).dimension, 'overworld')
  bot.entity.isInLava = true
  assert.strictEqual(recordDeath(bot).lost, true)
  bot.entity.isInLava = false
  bot.entity.position = new Vec3(5.5, -70, -3.2)
  assert.strictEqual(recordDeath(bot).lost, true)
})
