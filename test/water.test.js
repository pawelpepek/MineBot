const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { attachWaterHandler, nearestBank, isDeepWaterAt, isSubmerged } = require('../src/water')

// Tests must not write into the real logs/stuck.log: 98 of its entries came from this pool.
const QUIET = { logPath: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'water-')), 'stuck.log') }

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

// The bot's own air supply (0–300 ticks) lives in its metadata, index 1.
function setAir (bot, level) {
  bot.entity.metadata = [0, level * 15]
}

test('the nearest bank is the closest dry spot to stand on', () => {
  const bank = nearestBank(poolBot())
  assert.deepStrictEqual([bank.x, bank.y, bank.z], [3.5, 64, 0.5])
})

test('floats while waiting in water', () => {
  const bot = poolBot()
  attachWaterHandler(bot, QUIET)
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.jump, true)
})

test('swims to the bank when stuck, and lets go once out of the water', t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const bot = poolBot()
  bot.moving = true // pathfinder thinks it is going somewhere, but the bot doesn't get anywhere
  attachWaterHandler(bot, QUIET)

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

test('swims straight up when running out of air, even while pathfinder is in charge', () => {
  const bot = poolBot()
  bot.moving = true
  bot.entity.position = new Vec3(0.5, 62, 0.5) // head under
  setAir(bot, 5)
  attachWaterHandler(bot, QUIET)
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.jump, true)
  assert.strictEqual(bot.controls.forward, false, 'open water above: up, not sideways')

  setAir(bot, 12)
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.jump, true, 'keeps surfacing until the air is nearly full')
  setAir(bot, 20)
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.jump, false, 'then pathfinder takes over again')
})

test('a low air reading with the head out of the water is ignored', () => {
  const bot = poolBot()
  bot.moving = true // pathfinder is climbing out of the pit
  setAir(bot, -1) // stale: logs showed it for minutes while the bot floated at the surface
  attachWaterHandler(bot, QUIET)
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.jump, undefined, 'pathfinder stays in charge')
  assert.strictEqual(bot.controls.forward, undefined)
})

test('another entity\'s air is not the bot\'s', () => {
  const bot = poolBot()
  bot.moving = true
  bot.oxygenLevel = 0 // mineflayer sets it from whichever entity's metadata came last
  attachWaterHandler(bot, QUIET)
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.jump, undefined, 'pathfinder stays in charge')
})

test('out of air under a ceiling, heads for the bank', () => {
  const bot = poolBot()
  const pool = bot.blockAt
  bot.blockAt = pos => pos.x < 3 && pos.y === 64 ? { name: 'ice', boundingBox: 'block' } : pool(pos)
  bot.entity.position = new Vec3(0.5, 62, 0.5)
  setAir(bot, 5)
  attachWaterHandler(bot, QUIET)
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.forward, true)
  assert.strictEqual(bot.looked.x, 3.5)
})

test('gets out of lava to solid ground at once, and lets go once out', () => {
  const bot = poolBot()
  bot.moving = true
  Object.assign(bot.entity, { isInWater: false, isInLava: true })
  attachWaterHandler(bot, QUIET)
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.forward, true)
  assert.strictEqual(bot.controls.jump, true)
  assert.strictEqual(bot.looked.x, 3.5)

  bot.entity.isInLava = false
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.forward, false)
  assert.strictEqual(bot.controls.jump, false)
})

test('writes what it was stuck in to the stuck log', t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'water-'))
  const logPath = path.join(dir, 'stuck.log')
  const bot = poolBot()
  bot.moving = true
  attachWaterHandler(bot, { logPath })
  bot.emit('physicsTick')
  t.mock.timers.tick(2500)
  bot.emit('physicsTick')
  bot.emit('physicsTick')

  const lines = fs.readFileSync(logPath, 'utf8').trim().split('\n').map(JSON.parse)
  assert.strictEqual(lines.length, 1, 'one entry per takeover, not one per tick')
  assert.strictEqual(lines[0].reason, 'stuck in water')
  assert.deepStrictEqual(lines[0].bank, [3.5, 64, 0.5])
  assert.strictEqual(lines[0].layers[1].dy, 0)
  assert.strictEqual(lines[0].layers[1].rows[3], '~~~@~~#', 'the row through the bot, the bank at its end')
  fs.rmSync(dir, { recursive: true })
})

test('running out of air raises one alarm for the behaviors, not one per tick', () => {
  const bot = poolBot()
  bot.moving = true
  bot.entity.position = new Vec3(0.5, 62, 0.5) // head under water
  setAir(bot, 5)
  const alarms = []
  bot.on('waterEmergency', reason => alarms.push(reason))
  attachWaterHandler(bot, QUIET)
  bot.emit('physicsTick')
  bot.emit('physicsTick')
  assert.deepStrictEqual(alarms, ['air'])
})

test('deep water by a block, and items under a ceiling', () => {
  const bot = poolBot() // water at y 62–63 for x < 3
  assert.ok(isDeepWaterAt(bot, new Vec3(1, 61, 0)), 'the pool floor: two blocks of water above')
  assert.ok(isDeepWaterAt(bot, new Vec3(3, 61, 0)), 'beside the pool: the bot would stand in it')
  assert.ok(!isDeepWaterAt(bot, new Vec3(5, 62, 0)))
  assert.ok(!isSubmerged(bot, new Vec3(1.5, 62.2, 0.5)), 'open water: it floats up to the air')
  const pool = bot.blockAt
  bot.blockAt = pos => pos.x < 3 && pos.y === 64 ? { name: 'ice', boundingBox: 'block' } : pool(pos)
  assert.ok(isSubmerged(bot, new Vec3(1.5, 62.2, 0.5)), 'under ice it stays down')
})
