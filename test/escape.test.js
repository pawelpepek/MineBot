const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const AStar = require('mineflayer-pathfinder/lib/astar')
const Move = require('mineflayer-pathfinder/lib/move')
const { MiningMovements, CompanionMovements } = require('../src/movement/movements')
const { Escape, GoalOpenSky, GoalOpenSpot } = require('../src/behaviors/escape')

const VERSION = '1.21.11'
const registry = require('prismarine-registry')(VERSION)
const Block = require('prismarine-block')(registry)

// Stone from y 40 to 63 with a pocket of air at (0, 50..51, 0); open sky above y 63.
// With `cave`, a 1-high tunnel runs from the pocket east to x 5 (a spot to step out to).
function pocketBot ({ cave = false } = {}) {
  const blocks = new Map()
  const set = (x, y, z, name) => {
    const block = Block.fromProperties(name, {}, 0)
    block.position = new Vec3(x, y, z)
    blocks.set(`${x},${y},${z}`, block)
  }
  for (let x = -8; x <= 8; x++) {
    for (let z = -8; z <= 8; z++) {
      for (let y = 40; y <= 63; y++) {
        const pocket = x === 0 && z === 0 && (y === 50 || y === 51)
        const tunnel = cave && z === 0 && x > 0 && x <= 5 && (y === 50 || y === 51)
        if (!pocket && !tunnel) set(x, y, z, 'stone')
      }
    }
  }
  return {
    registry,
    version: VERSION,
    game: { minY: -64, height: 384 },
    entity: { position: new Vec3(0.5, 50, 0.5), height: 1.8, effects: {} },
    pathfinder: { bestHarvestTool: () => null },
    inventory: { items: () => [], slots: [] },
    blockAt: pos => {
      const block = blocks.get(`${pos.x},${pos.y},${pos.z}`)
      if (block) return block
      const air = Block.fromProperties('air', {}, 0)
      air.position = new Vec3(pos.x, pos.y, pos.z)
      air.skyLight = pos.y > 63 ? 15 : 0
      return air
    }
  }
}

function complete (astar) {
  let result = astar.compute()
  while (result.status === 'partial') result = astar.compute()
  return result
}

test('dig up: from a pocket in the rock, the way goes up until the head is under the sky', () => {
  // Dec 4: the bot sat in such a pocket 60 blocks down for two weeks
  const bot = pocketBot()
  const result = complete(new AStar(new Move(0, 50, 0, 0, 0), new MiningMovements(bot), new GoalOpenSky(bot), 20000))
  assert.strictEqual(result.status, 'success')
  const end = result.path.at(-1)
  assert.ok(end.y >= 63, `ends at y ${end.y}`)
  assert.ok(result.path.some(node => node.toBreak.length > 0), 'digs its way')
  assert.ok(!result.path.some((node, i) => i > 0 && node.y < result.path[i - 1].y), 'never goes down')
})

test('under the house: no way up while walking, but escaping digs home ground too', () => {
  // Dec 4: Follow led the bot up an old tunnel under the house into a dead end; the dig-up rung
  // kept to home ground's no-dig rule and found no way (logs/stuck.log)
  const { HomeGround } = require('../src/movement/homeGround')
  const bot = pocketBot()
  bot.game.dimension = 'minecraft:overworld'
  const places = { all: () => [{ name: 'home', position: new Vec3(10, 64, 10), dimension: 'overworld' }] }
  const search = escaping => {
    const movements = new MiningMovements(bot)
    movements.homeGround = new HomeGround(bot, places)
    movements.escaping = escaping
    return complete(new AStar(new Move(0, 50, 0, 0, 0), movements, new GoalOpenSky(bot), 20000))
  }
  assert.strictEqual(search(false).status, 'noPath')
  assert.strictEqual(search(true).status, 'success')
})

test('a safe spot: the nearest place to stand at least 3 blocks away, along the tunnel', () => {
  const bot = pocketBot({ cave: true })
  const from = new Vec3(0, 50, 0)
  const result = complete(new AStar(new Move(0, 50, 0, 0, 0), new CompanionMovements(bot), new GoalOpenSpot(bot, from, 3), 5000))
  assert.strictEqual(result.status, 'success')
  const end = result.path.at(-1)
  assert.deepStrictEqual([end.x, end.y, end.z], [3, 50, 0])
})

// An Escape with a fake bot: what it did to the controls and the pathfinder, and that it hands back.
function escapeCtx (bot) {
  const held = []
  const escaped = []
  const set = []
  Object.assign(bot, {
    controls: {},
    setControlState (name, on) { this.controls[name] = on },
    clearControlStates () { this.controls = {} },
    lookAt: async () => {}
  })
  const movements = { companion: { name: 'companion', escaping: false }, mining: { name: 'mining', escaping: false } }
  const escapingDuringWalk = []
  bot.pathfinder = {
    ...bot.pathfinder,
    setGoal () {},
    setMovements: m => { set.push(m.name); bot.pathfinder.movements = m },
    movements: movements.companion,
    getPathFromTo: function * (movements, from, goal) {
      escapingDuringWalk.push(movements.escaping)
      yield { result: { status: 'success', path: [new Vec3(0, 64, 0)], time: 1, visitedNodes: 1 } }
    },
    goto: async goal => { bot.entity.position = new Vec3(0.5, 64, 0.5) }
  }
  const say = () => {}
  say.holdRepeats = ms => held.push(ms)
  const ctx = { bot, say, movements, stuckWatch: { escaped: () => escaped.push(true) } }
  return { ctx, held, escaped, set, escapingDuringWalk }
}

async function runEscape (ctx, pending) {
  const escape = new Escape(ctx, pending)
  escape.start()
  while (!escape.done) await new Promise(resolve => setImmediate(resolve))
  return escape
}

test('dig up with a pickaxe: walks out with mining movements, then back to the companion ones', async () => {
  const bot = pocketBot()
  bot.inventory.items = () => [{ name: 'iron_pickaxe', maxDurability: 250, durabilityUsed: 0 }]
  const { ctx, held, escaped, set, escapingDuringWalk } = escapeCtx(bot)
  await runEscape(ctx, { rung: 'digUp', cause: 'noPath' })
  assert.deepStrictEqual(set, ['mining', 'companion'])
  assert.deepStrictEqual(escapingDuringWalk, [true], 'home ground may be dug on the way out')
  assert.strictEqual(ctx.movements.mining.escaping, false, 'and not afterwards')
  assert.strictEqual(bot.entity.position.y, 64)
  assert.deepStrictEqual(escaped, [true], 'the watch starts its clock again')
  assert.strictEqual(held.length, 1, 'the behavior starting again does not repeat itself')
})

test('dig up without a pickaxe is skipped: it would only stand there', async () => {
  const bot = pocketBot()
  const { ctx, escaped, set } = escapeCtx(bot)
  await runEscape(ctx, { rung: 'digUp', cause: 'noPickaxe' })
  assert.deepStrictEqual(set, [])
  assert.strictEqual(bot.entity.position.y, 50)
  assert.deepStrictEqual(escaped, [true])
})

test('backing off: walks back and jumps for a moment, then lets go of the keys', async () => {
  const bot = pocketBot()
  const { ctx } = escapeCtx(bot)
  const pressed = []
  const setControl = bot.setControlState
  bot.setControlState = function (name, on) { if (on) pressed.push(name); setControl.call(this, name, on) }
  await runEscape(ctx, { rung: 'backOff', heading: new Vec3(5, 50, 0) })
  assert.deepStrictEqual(pressed, ['back', 'jump'])
  assert.deepStrictEqual(bot.controls, {})
})

test('stopped (a creeper, say): it lets go and hands back at once', async () => {
  const bot = pocketBot()
  const { ctx, escaped } = escapeCtx(bot)
  const escape = new Escape(ctx, { rung: 'backOff' })
  escape.start()
  escape.stop()
  assert.strictEqual(escape.done, true)
  assert.deepStrictEqual(bot.controls, {})
  assert.deepStrictEqual(escaped, [true])
})

test('GoalOpenSky ends only where the head has the sky', () => {
  const bot = pocketBot()
  const goal = new GoalOpenSky(bot)
  assert.strictEqual(goal.isEnd(new Vec3(0, 50, 0)), false)
  assert.strictEqual(goal.isEnd(new Vec3(0, 64, 0)), true)
})

test('GoalOpenSky: bright at the head under an overhang is not out yet', () => {
  // Dec 4: dug up into a ditch beside the house, lit from the side under a block of grass
  const bot = pocketBot()
  const blockAt = bot.blockAt
  bot.blockAt = pos => {
    const block = blockAt(pos)
    if (pos.x === 0 && pos.z === 0 && pos.y === 66) {
      const grass = Block.fromProperties('grass_block', {}, 0)
      grass.position = pos
      return grass
    }
    return block
  }
  const goal = new GoalOpenSky(bot)
  assert.strictEqual(goal.isEnd(new Vec3(0, 64, 0)), false, 'grass one block over the head')
  assert.strictEqual(goal.isEnd(new Vec3(1, 64, 0)), true)
})
