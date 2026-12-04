const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Vec3 } = require('vec3')
const { RecoverItems } = require('../src/behaviors/recoverItems')
const { recordDeath, DeathSpots } = require('../src/memory/deathSpot')
const { PortalPairs } = require('../src/memory/portalMemory')

const DEATH_SPOT = new Vec3(100, 40, 100)

function item (id, x, y, z) {
  return { id, name: 'item', position: new Vec3(x, y, z), isValid: true }
}

// The pathfinder walks anywhere it's asked to; following an item picks it up. Standing in one of
// `portals` (lit nether portal blocks) moves the bot to the other dimension at once.
function fakeBot ({ items = [], reachable = true, dimension = 'minecraft:overworld', portals = [] } = {}) {
  const bot = new EventEmitter()
  const entity = { position: new Vec3(0, 64, 0) }
  const isPortal = pos => portals.some(p => p.equals(new Vec3(pos.x, pos.y, pos.z).floored()))
  Object.assign(bot, {
    entity,
    game: { dimension, minY: -64 },
    registry: { blocksByName: { nether_portal: { id: 1 } } },
    entities: Object.fromEntries(items.map(i => [i.id, i])),
    // a flooded cave: water at y 30–34 under a stone ceiling, for x ≥ 200
    blockAt: pos => isPortal(pos)
      ? { name: 'nether_portal', boundingBox: 'empty' }
      : pos.x >= 200 && pos.y >= 30 && pos.y <= 35
        ? (pos.y === 35 ? { name: 'stone', boundingBox: 'block' } : { name: 'water', boundingBox: 'empty' })
        : { name: 'air', boundingBox: 'empty' },
    // the nearest portal block in sight
    findBlock: () => portals.length ? { position: portals[0] } : null,
    goals: [],
    pathfinder: {
      movements: {},
      // the whole way at once (src/movement/longWalk.js): straight to the goal, or none
      * getPathFromTo (movements, start, goal) {
        yield { result: reachable ? { status: 'success', path: [goal], time: 0, visitedNodes: 1 } : { status: 'noPath', path: [], time: 0, visitedNodes: 0 } }
      },
      async goto (goal) {
        if (!reachable) throw new Error('No path')
        entity.position = new Vec3(goal.x, goal.y, goal.z)
        if (isPortal(entity.position)) {
          bot.game.dimension = bot.game.dimension === 'minecraft:overworld' ? 'minecraft:the_nether' : 'minecraft:overworld'
          entity.position = new Vec3(0, 64, 0)
        }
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

// spots: the deaths it remembers, oldest first (each one added on top, as when it dies).
function run (bot, spots = [], { lastDeath = null, task = null, stopAfter = null, portals = new PortalPairs(null) } = {}) {
  const said = []
  const deaths = new DeathSpots(null)
  for (const spot of spots) deaths.add(spot)
  const movements = { companion: { enterPortals: false } }
  const ctx = { bot, deaths, lastDeath, portals, movements, say: (key, ...args) => said.push([key, ...args]) }
  const behavior = new RecoverItems(ctx)
  behavior.task = task
  behavior.start()
  if (stopAfter) stopAfter(behavior)
  return new Promise(resolve => {
    const check = setInterval(() => {
      if (!behavior.done) return
      clearInterval(check)
      resolve({ said, ctx, bot, deaths, portals, movements })
    }, 5)
  })
}

const death = { position: DEATH_SPOT, dimension: 'overworld', lost: false }

test('walks back and picks up the items around the death spot, not ones far away', async () => {
  const near = [item(1, 101, 40, 100), item(2, 104, 45, 98)] // the second floated up and drifted
  const far = item(3, 160, 40, 100)
  const { said, deaths, bot } = await run(fakeBot({ items: [...near, far] }), [death])
  assert.deepStrictEqual(said, [['goingForItems'], ['recovered', 2]])
  assert.ok(near.every(i => !i.isValid))
  assert.ok(far.isValid)
  assert.deepStrictEqual(deaths.all(), [], 'one trip is enough')
  assert.strictEqual(bot.goals.at(-1), null)
})

test('says so when nothing is left there', async () => {
  const { said } = await run(fakeBot(), [death])
  assert.deepStrictEqual(said, [['goingForItems'], ['recoveredNothing', 0]])
})

test('gives up when the death spot cannot be reached', async () => {
  const { said, deaths } = await run(fakeBot({ reachable: false, items: [item(1, 101, 40, 100)] }), [death])
  assert.deepStrictEqual(said, [['goingForItems'], ['cantReachDeathSpot', DEATH_SPOT], ['recoveredNothing', 0]])
  assert.strictEqual(deaths.all().length, 1, 'can try again later')
})

test('does not go when there is nothing to go for', async () => {
  assert.deepStrictEqual((await run(fakeBot())).said, [['noDeathSpot']])
  const lost = { ...death, lost: true }
  assert.deepStrictEqual((await run(fakeBot(), [lost], { lastDeath: lost })).said, [['itemsLost']])
  assert.deepStrictEqual((await run(fakeBot({ dimension: 'minecraft:the_nether' }), [death])).said, [['deathElsewhere']])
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

test('items in a flooded cave, with no air above them, are left there', async () => {
  const caveDeath = { position: new Vec3(205, 31, 100), dimension: 'overworld', lost: false }
  const drowned = item(1, 206, 31, 100)
  const { said } = await run(fakeBot({ items: [drowned] }), [caveDeath])
  assert.deepStrictEqual(said, [['goingForItems'], ['recoveredNothing', 0]])
  assert.ok(drowned.isValid)
})

test('an item it runs out of air going for is given up for the next one', async () => {
  const bot = fakeBot({ items: [item(1, 101, 40, 100), item(2, 103, 40, 100)] })
  const setGoal = bot.pathfinder.setGoal
  let first = true
  bot.pathfinder.setGoal = goal => {
    if (goal?.entity?.id === 1 && first) { // the water handler takes over on the way to it
      first = false
      setImmediate(() => bot.emit('waterEmergency', 'air'))
      return
    }
    setGoal(goal)
  }
  const { said } = await run(bot, [death])
  assert.deepStrictEqual(said.at(-1), ['recovered', 1])
  assert.ok(bot.entities[1].isValid, 'the first one stayed')
  assert.strictEqual(bot.listenerCount('waterEmergency'), 0)
})

test('two deaths: it goes for the things at both spots, newest first', async () => {
  // Oct 31: it died a second time on the way back, and the second spot replaced the first one,
  // where the good things lay.
  const first = { position: new Vec3(100, -28, 100), dimension: 'overworld', lost: false }
  const second = { position: new Vec3(-50, 22, 40), dimension: 'overworld', lost: false }
  const items = [item(1, 101, -28, 100), item(2, -50, 22, 41)]
  const bot = fakeBot({ items })
  const visited = []
  const goto = bot.pathfinder.goto
  bot.pathfinder.goto = goal => { visited.push(goal.y); return goto(goal) }
  const { said, deaths } = await run(bot, [first, second])
  assert.deepStrictEqual(visited, [22, -28])
  assert.deepStrictEqual(said, [['goingForItems'], ['recovered', 2]])
  assert.deepStrictEqual(deaths.all(), [])
})

test('a lost death does not hide an older spot with things still there', async () => {
  const lost = { position: new Vec3(0, 12, 0), dimension: 'overworld', lost: true }
  const { said } = await run(fakeBot({ items: [item(1, 101, 40, 100)] }), [death, lost], { lastDeath: lost })
  assert.deepStrictEqual(said, [['goingForItems'], ['recovered', 1]])
})

test('stopped on the way (fleeing), it says nothing; started again, it carries on without announcing it twice', async () => {
  const bot = fakeBot({ items: [item(1, 101, 40, 100)] })
  const goto = bot.pathfinder.goto
  let release
  bot.pathfinder.goto = () => new Promise((resolve, reject) => { release = reject })
  const task = {}
  const first = await run(bot, [death], {
    task,
    stopAfter: behavior => setImmediate(() => { behavior.stop(); release(new Error('The goal was changed before it could be completed!')) })
  })
  assert.deepStrictEqual(first.said, [['goingForItems']])
  assert.strictEqual(first.deaths.all().length, 1)

  bot.pathfinder.goto = goto
  const second = await run(bot, [death], { task })
  assert.deepStrictEqual(second.said, [['recovered', 1]])
})

test('death spots survive a restart, at most three, and a lost death adds none', () => {
  const file = path.join(os.tmpdir(), `deaths-${process.pid}.json`)
  try {
    const deaths = new DeathSpots(file)
    for (let i = 0; i < 4; i++) deaths.add({ position: new Vec3(i, 10, 0.5), dimension: 'overworld', lost: false })
    deaths.add({ position: new Vec3(9, 10, 0), dimension: 'overworld', lost: true })
    const again = new DeathSpots(file)
    assert.deepStrictEqual(again.all().map(s => s.position.x), [3, 2, 1])
  } finally {
    fs.rmSync(file, { force: true })
  }
})

// Both ends of a portal pair, as src/memory/portalMemory.js keeps them.
function rememberPortal (portals, overworld, nether) {
  portals.add({ dimension: 'overworld', position: overworld }, { dimension: 'the_nether', position: nether })
}

const netherDeath = { position: new Vec3(-82, 37, 53), dimension: 'the_nether', lost: false }

test('a death in the Nether: it goes through a portal it remembers and picks up its things there', async () => {
  // Nov 20: it died in the Nether right after crossing this portal, and said it could not get there.
  const overworldEnd = new Vec3(-525, 72, 228)
  const portals = new PortalPairs(null)
  rememberPortal(portals, overworldEnd, new Vec3(-62, 50, 39))
  const bot = fakeBot({ portals: [overworldEnd], items: [item(1, -81, 37, 53)] })
  const { said, deaths, movements } = await run(bot, [netherDeath], { portals })
  assert.deepStrictEqual(said, [['itemsThroughPortal', overworldEnd], ['recovered', 1]])
  assert.strictEqual(bot.game.dimension, 'minecraft:the_nether')
  assert.deepStrictEqual(deaths.all(), [])
  assert.strictEqual(movements.companion.enterPortals, false, 'paths go round portals again')
})

test('of the portals it remembers, it takes the one with the shortest walk in all', async () => {
  const near = new Vec3(10, 64, 0) // close to the bot, but comes out far from the death spot
  const right = new Vec3(-525, 72, 228)
  const portals = new PortalPairs(null)
  rememberPortal(portals, right, new Vec3(-62, 50, 39))
  rememberPortal(portals, near, new Vec3(400, 70, 400))
  const bot = fakeBot({ portals: [near, right] })
  const { said } = await run(bot, [netherDeath], { portals })
  assert.deepStrictEqual(said[0], ['itemsThroughPortal', right])
})

test('with none remembered, it takes a portal in sight', async () => {
  const portal = new Vec3(5, 64, 5)
  const { said, bot } = await run(fakeBot({ portals: [portal] }), [netherDeath])
  assert.deepStrictEqual(said, [['itemsThroughPortal', portal], ['recoveredNothing', 0]])
  assert.strictEqual(bot.game.dimension, 'minecraft:the_nether')
})

test('a remembered portal that is gone is forgotten, and the spot kept for another time', async () => {
  const at = new Vec3(-525, 72, 228)
  const portals = new PortalPairs(null)
  rememberPortal(portals, at, new Vec3(-62, 50, 39)) // broken: no portal block there now
  const { said, deaths, movements } = await run(fakeBot({ reachable: false }), [netherDeath], { portals })
  assert.deepStrictEqual(said, [['itemsThroughPortal', at], ['cantReachPortal', at]])
  assert.strictEqual(portals.pairs.length, 0)
  assert.strictEqual(deaths.all().length, 1)
  assert.strictEqual(movements.companion.enterPortals, false)
})
