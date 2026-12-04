const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { attachHotFloor } = require('../src/movement/hotFloor')

// A bot on a floor at y 37: magma under x 0 only, netherrack elsewhere.
function fakeBot () {
  const bot = new EventEmitter()
  const controls = { sneak: false }
  let moving = false
  Object.assign(bot, {
    entity: { position: new Vec3(0.5, 38, 0.5), onGround: true },
    pathfinder: { isMoving: () => moving },
    getControlState: control => controls[control],
    setControlState: (control, state) => { controls[control] = state },
    blockAt: pos => ({ name: pos.y === 37 ? (pos.x === 0 ? 'magma_block' : 'netherrack') : 'air' }),
    setMoving: state => { moving = state }
  })
  attachHotFloor(bot)
  return bot
}

test('standing still on magma, it sneaks: sneaking takes no damage', t => {
  t.mock.method(console, 'log', () => {})
  const bot = fakeBot()
  bot.emit('physicsTick')
  assert.strictEqual(bot.getControlState('sneak'), true)
})

test('it stops sneaking once it moves on or steps off', t => {
  t.mock.method(console, 'log', () => {})
  const bot = fakeBot()
  bot.emit('physicsTick')
  bot.setMoving(true)
  bot.emit('physicsTick')
  assert.strictEqual(bot.getControlState('sneak'), false, 'pathfinder moves it')

  bot.setMoving(false)
  bot.emit('physicsTick')
  assert.strictEqual(bot.getControlState('sneak'), true)
  bot.entity.position = new Vec3(2.5, 38, 0.5)
  bot.emit('physicsTick')
  assert.strictEqual(bot.getControlState('sneak'), false, 'off the magma')
})

test('on the edge of a magma block it sneaks too', t => {
  t.mock.method(console, 'log', () => {})
  const bot = fakeBot()
  bot.entity.position = new Vec3(1.2, 38, 0.5) // over netherrack, a corner over the magma at x 0
  bot.emit('physicsTick')
  assert.strictEqual(bot.getControlState('sneak'), true)
})

test('in the air or off magma nothing changes, and a sneak it did not start is kept', t => {
  t.mock.method(console, 'log', () => {})
  const bot = fakeBot()
  bot.entity.onGround = false
  bot.emit('physicsTick')
  assert.strictEqual(bot.getControlState('sneak'), false)

  bot.entity.onGround = true
  bot.entity.position = new Vec3(3.5, 38, 0.5)
  bot.setControlState('sneak', true) // some behavior's own sneak
  bot.emit('physicsTick')
  assert.strictEqual(bot.getControlState('sneak'), true)
})
