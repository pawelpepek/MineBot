const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { goals } = require('mineflayer-pathfinder')
const { walkFar, climbFirst, GoalAbove, LEG_NODES, CLIMB_FROM, CLIMB_LEG } = require('../src/movement/longWalk')

// A pathfinder whose search takes `slices` slices (partial first, as pathfinder answers), then gives
// `path`; goto records each leg's goal.
function fakeBot ({ path, slices = 3, status = 'success' }) {
  const legs = []
  const bot = {
    entity: { position: new Vec3(0, 21, 0) },
    pathfinder: {
      movements: {},
      * getPathFromTo () {
        for (let i = 1; i < slices; i++) yield { result: { status: 'partial', path: [], time: i * 40, visitedNodes: i * 100 } }
        yield { result: { status, path: status === 'success' ? path : [], time: slices * 40, visitedNodes: slices * 100 } }
      },
      async goto (goal) { legs.push([goal.x, goal.y, goal.z]) }
    }
  }
  return { bot, legs }
}

test('the whole way is found first, then walked in short legs', async () => {
  const path = Array.from({ length: 20 }, (_, i) => new Vec3(-i, 21 + i, 0))
  const { bot, legs } = fakeBot({ path })
  const planned = []
  assert.strictEqual(await walkFar(bot, new goals.GoalBlock(-19, 40, 0), { onPlanned: p => planned.push(p.length) }), true)
  assert.deepStrictEqual(planned, [20])
  assert.strictEqual(LEG_NODES, 8)
  assert.deepStrictEqual(legs, [[-7, 28, 0], [-15, 36, 0], [-19, 40, 0]])
})

test('with no way found it takes no step', async () => {
  const { bot, legs } = fakeBot({ path: [], status: 'noPath' })
  assert.strictEqual(await walkFar(bot, new goals.GoalBlock(0, 50, 0)), false)
  assert.deepStrictEqual(legs, [])
})

test('stopped while finding the way, it takes no step', async () => {
  const { bot, legs } = fakeBot({ path: [new Vec3(0, 50, 0)], slices: 5 })
  let stop = false
  const walking = walkFar(bot, new goals.GoalBlock(0, 50, 0), { stopped: () => stop })
  stop = true
  assert.strictEqual(await walking, false)
  assert.deepStrictEqual(legs, [])
})

// A pathfinder that finds a way straight up to whatever height a GoalAbove asks, and walks it.
function climbingBot (y) {
  const searched = []
  const bot = {
    entity: { position: new Vec3(0.5, y, 0.5) },
    pathfinder: {
      movements: {},
      * getPathFromTo (movements, from, goal) {
        searched.push(goal.y)
        const path = []
        for (let up = Math.floor(from.y) + 1; up <= goal.y; up++) path.push(new Vec3(0, up, 0))
        yield { result: { status: 'success', path, time: 1, visitedNodes: path.length } }
      },
      async goto (goal) { bot.entity.position = new Vec3(0.5, goal.y, 0.5) }
    }
  }
  return { bot, searched }
}

test('a spot not far above needs no climb', async () => {
  const { bot, searched } = climbingBot(50)
  assert.strictEqual(await climbFirst(bot, 50 + CLIMB_FROM), true)
  assert.deepStrictEqual(searched, [])
})

test('far below the goal, it climbs to its height first, a leg at a time', async () => {
  const { bot, searched } = climbingBot(-25)
  assert.strictEqual(await climbFirst(bot, 63.2), true)
  assert.strictEqual(CLIMB_LEG, 16)
  assert.deepStrictEqual(searched, [-9, 7, 23, 39, 55, 63])
  assert.strictEqual(Math.floor(bot.entity.position.y), 63)
})

test('a leg with no way up ends the climb', async () => {
  const { bot } = climbingBot(-25)
  bot.pathfinder.getPathFromTo = function * () { yield { result: { status: 'noPath', path: [], time: 1, visitedNodes: 1 } } }
  assert.strictEqual(await climbFirst(bot, 63), false)
})

// Solid rock (stone, deepslate below y 0) with a two-block pocket for the bot at y -25.
function rockBot () {
  const registry = require('prismarine-registry')('1.21.11')
  const Block = require('prismarine-block')(registry)
  const pocket = new Set(['0,-25,0', '0,-24,0'])
  return {
    registry,
    version: '1.21.11',
    game: { minY: -64, height: 384 },
    entity: { position: new Vec3(0, -25, 0), height: 1.8, effects: {} },
    pathfinder: { bestHarvestTool: () => ({ type: registry.itemsByName.iron_pickaxe.id, nbt: null }) },
    inventory: { items: () => [], slots: [] },
    blockAt (pos) {
      const at = pos.floored()
      const name = pocket.has(`${at.x},${at.y},${at.z}`) || at.y > 63 ? 'air' : at.y > 0 ? 'stone' : 'deepslate'
      const block = Block.fromProperties(name, {}, 0)
      block.position = at
      return block
    }
  }
}

test('the climbing search heads up through the rock instead of spreading through it', () => {
  const AStar = require('mineflayer-pathfinder/lib/astar')
  const Move = require('mineflayer-pathfinder/lib/move')
  const { CompanionMovements } = require('../src/movement/movements')
  const movements = new CompanionMovements(rockBot())
  // 88 blocks up: weighed by the distance alone this took over 200 000 nodes and never ended (Dec 5)
  const result = new AStar(new Move(0, -25, 0, 0, 0), movements, new GoalAbove(63), 5000, 5000, -1, 0).compute()
  assert.strictEqual(result.status, 'success')
  assert.ok(result.visitedNodes < 1000, `${result.visitedNodes} nodes`)
  assert.strictEqual(result.path.at(-1).y, 63)
})
