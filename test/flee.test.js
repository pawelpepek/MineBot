const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { goals } = require('mineflayer-pathfinder')
const AStar = require('mineflayer-pathfinder/lib/astar')
const Move = require('mineflayer-pathfinder/lib/move')
const { GoalAway, SAFE_DISTANCE } = require('../src/behaviors/flee')
const { FleeMovements } = require('../src/movement/movements')

const VERSION = '1.21.11'
const registry = require('prismarine-registry')(VERSION)
const Block = require('prismarine-block')(registry)

test('the old flee goal kept aiming at where the creeper had been; GoalAway follows it', () => {
  const creeper = { position: new Vec3(8, 64, 0) }
  const old = new goals.GoalInvert(new goals.GoalFollow(creeper, SAFE_DISTANCE))
  const away = new GoalAway(creeper, SAFE_DISTANCE)
  const spot = { x: 25, y: 64, z: 0 } // just over 16 blocks from where the creeper started

  creeper.position = new Vec3(20, 64, 0) // it walked 12 blocks after the bot
  assert.strictEqual(old.hasChanged(), false, 'GoalFollow waits for a 16-block move')
  assert.strictEqual(old.isEnd(spot), true, 'so the bot stops 5 blocks from the creeper')
  assert.strictEqual(away.hasChanged(), true)
  assert.strictEqual(away.isEnd(spot), false, 'still far too close')
})

test('small shuffles of the threat don\'t make it re-plan', () => {
  const creeper = { position: new Vec3(8.2, 64, 0.3) }
  const away = new GoalAway(creeper, SAFE_DISTANCE)
  creeper.position = new Vec3(9.1, 64, 0.8)
  assert.strictEqual(away.hasChanged(), false)
})

test('on open ground the planned path ends more than 16 blocks from where the threat is now', () => {
  const blocks = new Map()
  for (let x = -30; x <= 30; x++) {
    for (let z = -30; z <= 30; z++) blocks.set(`${x},63,${z}`, 'stone')
  }
  const bot = {
    registry,
    version: VERSION,
    game: { minY: -64, height: 384 },
    entity: { position: new Vec3(0, 64, 0), height: 1.8, effects: {} },
    pathfinder: { bestHarvestTool: () => null },
    inventory: { items: () => [], slots: [] },
    blockAt: pos => {
      const block = Block.fromProperties(blocks.get(`${pos.x},${pos.y},${pos.z}`) ?? 'air', {}, 0)
      block.position = pos.clone()
      return block
    }
  }
  const creeper = { position: new Vec3(-6, 64, 0) }
  const goal = new GoalAway(creeper, SAFE_DISTANCE)
  creeper.position = new Vec3(4, 64, 0) // it got round to the other side
  assert.strictEqual(goal.hasChanged(), true)
  const astar = new AStar(new Move(0, 64, 0, 0, 0), new FleeMovements(bot), goal, 2000)
  let result = astar.compute()
  while (result.status === 'partial') result = astar.compute() // it works in slices of tickTimeout ms
  assert.strictEqual(result.status, 'success')
  const end = result.path[result.path.length - 1]
  assert.ok(new Vec3(end.x, end.y, end.z).distanceTo(creeper.position) > SAFE_DISTANCE)
  assert.ok(end.x < 0, 'away from where the creeper is, not from where it was')
})
