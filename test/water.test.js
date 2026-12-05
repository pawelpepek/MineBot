const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { attachWaterHandler } = require('../src/movement/water')
const { nearestBank, isDeepWaterAt, isSubmerged } = require('../src/world/waterBlocks')
const { routeToAir, rockAbove, breathLeftMs } = require('../src/movement/airRoute')

// Tests must not write into the real logs/stuck.log: 98 of its entries came from this pool.
const LOG_EVERY = 4000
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
  assert.strictEqual(bot.controls.forward, true, 'out of the water mid-jump is not out yet')

  bot.entity.onGround = true
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.forward, false)
  assert.strictEqual(bot.controls.jump, false)
})

test('bobbing out of the water at every jump does not restart the stuck clock', t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const bot = poolBot()
  attachWaterHandler(bot, QUIET)
  for (let i = 0; i < 6; i++) { // 3 s of bobbing, half of it above the surface
    bot.entity.isInWater = i % 2 === 0
    bot.emit('physicsTick')
    t.mock.timers.tick(500)
  }
  bot.entity.isInWater = true
  bot.emit('physicsTick')
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.forward, true, 'swims to the bank')
})

// A flooded shaft: water at y 60–62 in the column x = 0, z = 0, walls up to y 65, air above. No bank
// within a jump of the water. The wall at x = 1 is stone (natural), the others cobblestone (built);
// `wall` changes the stone one, `behind` puts something behind it.
function shaftBot ({ wall = 'stone', behind = 'stone' } = {}) {
  const bot = poolBot()
  const block = (name, boundingBox, position) => ({ name, boundingBox, position })
  const dug = new Set()
  bot.entity.position = new Vec3(0.5, 62.3, 0.5)
  bot.blockAt = pos => {
    const at = pos.clone()
    if (dug.has(at.toString())) return block('air', 'empty', at)
    if (pos.y <= 59) return block('stone', 'block', at)
    if (pos.x === 0 && pos.z === 0) return pos.y <= 62 ? block('water', 'empty', at) : block('air', 'empty', at)
    if (pos.y > 65) return block('air', 'empty', at)
    if (pos.x === 1 && pos.z === 0) return block(wall, wall === 'water' ? 'empty' : 'block', at)
    if (pos.x === 2 && pos.z === 0) return block(behind, behind === 'water' ? 'empty' : 'block', at)
    return block('cobblestone', 'block', at)
  }
  bot.dug = []
  bot.dig = async target => {
    bot.dug.push(target.position.toString())
    dug.add(target.position.toString())
  }
  return bot
}

const settle = () => new Promise(resolve => setImmediate(resolve))

test('in a flooded shaft, digs a step into the natural wall and swims into it', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const bot = shaftBot()
  attachWaterHandler(bot, QUIET)
  bot.emit('physicsTick')
  t.mock.timers.tick(2500)
  bot.emit('physicsTick')
  assert.notStrictEqual(bot.controls.forward, true, 'no bank to swim to yet')
  for (let i = 0; i < 4; i++) await settle()
  assert.deepStrictEqual(bot.dug, ['(1, 63, 0)', '(1, 64, 0)'], 'feet and head of the step, not the built walls')
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.jump, true, 'floats meanwhile')

  t.mock.timers.tick(2500)
  bot.emit('physicsTick')
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.forward, true, 'swims into the step')
  assert.deepStrictEqual([bot.looked.x, bot.looked.y, bot.looked.z], [1.5, 63, 0.5])
})

test('in a shaft of built walls, or with water behind the natural one, it digs nothing and floats', async t => {
  for (const options of [{ wall: 'cobblestone' }, { behind: 'water' }]) {
    t.mock.timers.enable({ apis: ['Date'] })
    const bot = shaftBot(options)
    attachWaterHandler(bot, QUIET)
    bot.emit('physicsTick')
    t.mock.timers.tick(2500)
    bot.emit('physicsTick')
    await settle()
    assert.deepStrictEqual(bot.dug, [], JSON.stringify(options))
    assert.strictEqual(bot.controls.jump, true)
    t.mock.timers.reset()
  }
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

// The spot the bot drowned in on Nov 9 (logs/stuck.log), at round numbers: the bot at feet (0, 54, 0)
// in a corridor of water two high (y 54–55), stone over it at y 56, air over that at y 57 and in a
// pocket at y 56 to the west, behind the wall. What is open to the east is set by `opening`.
function floodedBot ({ opening = false, ceiling = 'stone' } = {}) {
  const bot = new EventEmitter()
  const block = (name, boundingBox, pos) => ({ name, boundingBox, position: pos })
  const at = pos => {
    const { x, y, z } = pos
    if (z !== 0 || x < -3 || x > 8 || y < 53 || y > 60) return block('stone', 'block', pos)
    if (x <= -1 && y === 56) return block('air', 'empty', pos) // the pocket with the ledge it went for
    if (x <= -1 && y === 57) return block('air', 'empty', pos)
    if (x < 0) return block('stone', 'block', pos)
    if (y === 53) return block('stone', 'block', pos)
    if (y <= 55) return block('water', 'empty', pos)
    if (opening && x === 6) return y <= 57 ? block('water', 'empty', pos) : block('air', 'empty', pos)
    if (y === 56) return block(ceiling, 'block', pos)
    if (y === 57 && x === 0) return block('air', 'empty', pos)
    return block('stone', 'block', pos)
  }
  Object.assign(bot, {
    health: 20,
    entity: { position: new Vec3(0.5, 54.2, 0.5), isInWater: true, metadata: [0, 5 * 15] },
    controls: {},
    looked: null,
    dug: [],
    pathfinder: { isMoving: () => true },
    setControlState (control, state) { this.controls[control] = state },
    lookAt (target) { this.looked = target },
    blockAt: at,
    dig (target) { this.dug.push(target); return new Promise(resolve => { this.finishDig = resolve }) }
  })
  return bot
}

test('the ledge it drowned going for is out of reach, and no route to air in the water', () => {
  assert.strictEqual(routeToAir(floodedBot()), null)
})

test('a way through the water to air is found, with room for the whole body', () => {
  const route = routeToAir(floodedBot({ opening: true }))
  assert.ok(route, 'there is one')
  const last = route[route.length - 1]
  assert.deepStrictEqual([last.x, last.z], [6, 0])
  assert.ok(route.every(cell => cell.y >= 54))
  assert.strictEqual(last.y, 57, 'head in the air above the water')
})

test('it digs only natural rock, with air right above', () => {
  assert.strictEqual(rockAbove(floodedBot()).name, 'stone')
  assert.strictEqual(rockAbove(floodedBot({ ceiling: 'oak_planks' })), null, 'not a build')
})

test('breath counts air first, then what health will buy', () => {
  const bot = floodedBot()
  assert.strictEqual(breathLeftMs(bot), 5 * 750 + 19 * 500)
  bot.entity.metadata = [0, -15]
  bot.health = 1
  assert.strictEqual(breathLeftMs(bot), 0)
})

test('out of air with no way through the water, it digs up once and bobs under the hole', async () => {
  const bot = floodedBot()
  attachWaterHandler(bot, QUIET)
  bot.emit('physicsTick')
  bot.emit('physicsTick')
  bot.emit('physicsTick')
  await new Promise(resolve => setImmediate(resolve))
  assert.strictEqual(bot.dug.length, 1, 'one dig at a time')
  assert.deepStrictEqual([bot.dug[0].position.x, bot.dug[0].position.y], [0, 56])
  assert.strictEqual(bot.controls.jump, true)
  assert.strictEqual(bot.controls.forward, false)
})

test('out of air with a way through the water, it swims it and digs nothing', () => {
  const bot = floodedBot({ opening: true })
  attachWaterHandler(bot, QUIET)
  bot.emit('physicsTick')
  assert.deepStrictEqual(bot.dug, [])
  assert.strictEqual(bot.controls.forward, true)
  assert.ok(bot.looked.x > 0.5, 'towards the opening')
})

test('getting nowhere along the way, it digs instead', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const bot = floodedBot({ opening: true })
  attachWaterHandler(bot, QUIET)
  bot.emit('physicsTick')
  t.mock.timers.tick(3000)
  bot.emit('physicsTick')
  bot.emit('physicsTick')
  await new Promise(resolve => setImmediate(resolve))
  assert.strictEqual(bot.dug.length, 1)
})

test('with a build overhead and no way out it still tries for the bank', () => {
  const bot = floodedBot({ ceiling: 'oak_planks' })
  attachWaterHandler(bot, QUIET)
  bot.emit('physicsTick')
  assert.deepStrictEqual(bot.dug, [])
  assert.strictEqual(bot.controls.jump, true)
})

// The spot the bot drowned in on Nov 20 (logs/stuck.log), at round numbers: the bot at feet (0, 42, 0)
// in water two high under rock; the way to air goes down to y 41, north under a wall to z -2 and up
// into a shaft open from y 43. A bank two blocks east is behind a gap one block high.
function underWallBot () {
  const bot = new EventEmitter()
  const water = new Set(['0,42,0', '0,43,0', '0,41,0', '0,41,-1', '0,42,-1', '0,41,-2', '0,42,-2', '1,42,0'])
  const at = pos => {
    const key = `${pos.x},${pos.y},${pos.z}`
    const block = (name, boundingBox) => ({ name, boundingBox, position: pos })
    if (water.has(key)) return block('water', 'empty')
    if (pos.x === 0 && pos.z === -2 && pos.y >= 43) return block('air', 'empty')
    if (pos.x === 2 && pos.z === 0 && (pos.y === 43 || pos.y === 44)) return block('air', 'empty')
    return block('stone', 'block')
  }
  Object.assign(bot, {
    health: 7,
    entity: { position: new Vec3(0.5, 42.2, 0.5), isInWater: true, metadata: [0, 5 * 15] },
    controls: {},
    looked: null,
    dug: [],
    pathfinder: { isMoving: () => true },
    setControlState (control, state) { this.controls[control] = state },
    getControlState (control) { return Boolean(this.controls[control]) },
    lookAt (target) { this.looked = target },
    blockAt: at,
    dig (target) { this.dug.push(target); return new Promise(() => {}) }
  })
  return bot
}

test('the way to air under a wall goes down first', () => {
  const route = routeToAir(underWallBot())
  assert.deepStrictEqual(route.map(c => [c.x, c.y, c.z]), [[0, 41, 0], [0, 41, -1], [0, 41, -2], [0, 42, -2]])
})

test('out of air, it dives under the wall, swims along at that level and comes up into the air', () => {
  const bot = underWallBot()
  attachWaterHandler(bot, QUIET)
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.jump, false, 'sinks: the way goes down, holding jump kept it under the ceiling')
  assert.strictEqual(bot.controls.forward, false, 'straight down')

  bot.entity.position = new Vec3(0.5, 41.15, 0.5)
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.forward, true)
  assert.ok(bot.looked.z < 0, 'north, under the wall')
  assert.strictEqual(bot.controls.jump, false, 'at the level of the way: rising would hit the wall')

  bot.entity.position = new Vec3(0.5, 40.95, 0.5)
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.jump, true, 'sunk below it: back up')

  bot.entity.position = new Vec3(0.5, 41.05, -1.5)
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.jump, true, 'under the shaft: up')
  assert.strictEqual(bot.controls.forward, false)
  assert.deepStrictEqual(bot.dug, [])
})

test('the stuck log says which controls were held', t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'water-'))
  const logPath = path.join(dir, 'stuck.log')
  const bot = underWallBot()
  bot.entity.position = new Vec3(0.5, 41.15, 0.5)
  attachWaterHandler(bot, { logPath })
  bot.emit('physicsTick')
  t.mock.timers.tick(LOG_EVERY)
  bot.emit('physicsTick')
  const lines = fs.readFileSync(logPath, 'utf8').trim().split('\n').map(JSON.parse)
  assert.deepStrictEqual(lines[lines.length - 1].controls, { forward: true })
  fs.rmSync(dir, { recursive: true })
})
