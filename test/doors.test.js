const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { pathfinder, goals } = require('mineflayer-pathfinder')
const { CompanionMovements } = require('../src/movement/movements')
const { attachDoorHandler } = require('../src/movement/doors')
const registry = require('prismarine-registry')('1.21.11')
const Block = require('prismarine-block')(registry)

const xyz = v => [v.x, v.y, v.z]

// The house from the game, shrunk: a 5×5 cobblestone hut on stone with a spruce door in the west
// wall at (-2, 64, 0), facing east — closed, its panel lies on the west (outer) edge of the doorway.
function houseBot (open = false) {
  const blocks = new Map()
  const set = (x, y, z, name, properties = {}) => {
    const block = Block.fromProperties(name, properties, 0)
    block.position = new Vec3(x, y, z)
    blocks.set(`${x},${y},${z}`, block)
  }
  for (let x = -6; x <= 6; x++) {
    for (let z = -6; z <= 6; z++) set(x, 63, z, 'stone')
  }
  for (let x = -2; x <= 2; x++) {
    for (let z = -2; z <= 2; z++) {
      const wall = Math.abs(x) === 2 || Math.abs(z) === 2
      for (let y = 64; y <= 66; y++) if (wall || y === 66) set(x, y, z, 'cobblestone')
    }
  }
  set(-2, 64, 0, 'spruce_door', { half: 'lower', open, facing: 'east', hinge: 'left' })
  set(-2, 65, 0, 'spruce_door', { half: 'upper', open, facing: 'east', hinge: 'left' })

  const bot = new EventEmitter()
  Object.assign(bot, {
    registry,
    version: '1.21.11',
    game: { minY: -64, height: 384 },
    entity: { position: new Vec3(0.5, 64, 0.5), height: 1.8, width: 0.6, onGround: true, effects: {} },
    entities: {},
    controlState: {},
    inventory: { items: () => [], slots: [] },
    clicks: [],
    supportFeature: () => false,
    setBlock: set,
    clearControlStates () {},
    setControlState () {},
    activateBlock (block, face) {
      this.clicks.push({ at: block.position, half: block.getProperties().half, face })
      return Promise.resolve()
    },
    blockAt (pos) {
      const cell = pos.floored()
      const block = blocks.get(`${cell.x},${cell.y},${cell.z}`)
      if (block) return block
      const air = Block.fromProperties('air', {}, 0)
      air.position = cell
      return air
    }
  })
  return bot
}

function ticks (bot, n) {
  for (let i = 0; i < n; i++) bot.emit('physicsTick')
}

test('pathfinder puts the door node on top of the closed panel; the door handler moves it back into the doorway', () => {
  const bot = houseBot()
  attachDoorHandler(bot)
  pathfinder(bot)
  const movements = new CompanionMovements(bot)
  const result = bot.pathfinder.getPathTo(movements, new goals.GoalBlock(-5, 64, 0))
  assert.strictEqual(result.status, 'success')
  const raised = result.path.find(node => Math.floor(node.x) === -2)
  assert.deepStrictEqual(xyz(raised), [-1.703125, 65, 0.5], 'what pathfinder does: unreachable, a block up')

  bot.emit('path_update', result)
  assert.deepStrictEqual(xyz(raised), [-1.5, 64, 0.5])
})

test('standing in a closed doorway with the path beyond it, the bot opens the door', () => {
  const bot = houseBot()
  attachDoorHandler(bot)
  bot.entity.position = new Vec3(-1.51, 64, 0.5) // pressed against the panel, as in the game
  bot.emit('path_update', { path: [{ x: -2.5, y: 64, z: 0.5 }, { x: -3.5, y: 64, z: 0.5 }] })
  ticks(bot, 4)
  assert.strictEqual(bot.clicks.length, 1)
  assert.deepStrictEqual(xyz(bot.clicks[0].at), [-2, 64, 0])
  assert.strictEqual(bot.clicks[0].half, 'lower')
})

test('without a path it leaves a door it stands in alone', () => {
  const bot = houseBot()
  attachDoorHandler(bot)
  bot.entity.position = new Vec3(-1.51, 64, 0.5)
  ticks(bot, 8)
  assert.strictEqual(bot.clicks.length, 0)
})

test('it doesn\'t click the door again before the server has answered', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const bot = houseBot()
  attachDoorHandler(bot)
  bot.entity.position = new Vec3(-0.5, 64, 0.5)
  bot.emit('path_update', { path: [{ x: -1.5, y: 64, z: 0.5 }, { x: -2.5, y: 64, z: 0.5 }] })
  ticks(bot, 4)
  await new Promise(resolve => setImmediate(resolve)) // the click settles
  ticks(bot, 8)
  assert.strictEqual(bot.clicks.length, 1, 'a second click would shut it again')
  t.mock.timers.tick(1000)
  ticks(bot, 4)
  assert.strictEqual(bot.clicks.length, 2, 'still closed a second later: try again')
})

test('it closes the door it opened once it has walked on past it', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const bot = houseBot()
  attachDoorHandler(bot)
  bot.entity.position = new Vec3(-0.5, 64, 0.5)
  bot.emit('path_update', { path: [{ x: -1.5, y: 64, z: 0.5 }, { x: -2.5, y: 64, z: 0.5 }] })
  ticks(bot, 4)
  await new Promise(resolve => setImmediate(resolve))
  for (const [y, half] of [[64, 'lower'], [65, 'upper']]) { // the server's answer
    bot.setBlock(-2, y, 0, 'spruce_door', { half, open: true, facing: 'east', hinge: 'left' })
  }
  t.mock.timers.tick(2000)

  bot.entity.position = new Vec3(-2.5, 64, 0.5)
  bot.emit('path_update', { path: [{ x: -1.5, y: 64, z: 0.5 }, { x: -2.5, y: 64, z: 0.5 }] })
  ticks(bot, 40)
  assert.strictEqual(bot.clicks.length, 1, 'not while the door is on its path')

  bot.emit('path_reset')
  bot.entity.position = new Vec3(-5.5, 64, 0.5)
  ticks(bot, 40)
  assert.strictEqual(bot.clicks.length, 2)
  assert.deepStrictEqual(xyz(bot.clicks[1].face), [-1, 0, 0])
})
