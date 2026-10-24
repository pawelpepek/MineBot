const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { attachWaterHandler, nearestBank } = require('../src/water')

// A pool: water at y 62–63 for x < 3, a grass bank at y 63 (one higher than the pool floor) from x = 3.
function poolBot () {
  const bot = new EventEmitter()
  const block = (name, boundingBox) => ({ name, boundingBox })
  Object.assign(bot, {
    entity: { position: new Vec3(0.5, 63, 0.5), isInWater: true },
    controls: {},
    looked: null,
    moving: false,
    pathfinder: { isMoving: () => bot.moving },
    setControlState (control, state) { this.controls[control] = state },
    lookAt (target) { this.looked = target },
    blockAt (pos) {
      if (pos.x >= 3) return pos.y <= 63 ? block('grass_block', 'block') : block('air', 'empty')
      if (pos.y <= 61) return block('stone', 'block')
      return pos.y <= 63 ? block('water', 'empty') : block('air', 'empty')
    }
  })
  return bot
}

test('the nearest bank is the closest dry spot to stand on', () => {
  const bank = nearestBank(poolBot())
  assert.deepStrictEqual([bank.x, bank.y, bank.z], [3.5, 64, 0.5])
})

test('floats while waiting in water', () => {
  const bot = poolBot()
  attachWaterHandler(bot)
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.jump, true)
})

test('swims to the bank when stuck, and lets go once out of the water', t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const bot = poolBot()
  bot.moving = true // pathfinder thinks it is going somewhere, but the bot doesn't get anywhere
  attachWaterHandler(bot)

  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.forward, undefined, 'pathfinder is still in charge')

  t.mock.timers.tick(2500)
  bot.emit('physicsTick')
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.forward, true)
  assert.strictEqual(bot.controls.jump, true)
  assert.strictEqual(bot.looked.x, 3.5)

  bot.entity.isInWater = false
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.forward, false)
  assert.strictEqual(bot.controls.jump, false)
})
