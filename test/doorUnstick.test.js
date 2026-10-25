const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Vec3 } = require('vec3')
const { attachDoorUnstick, passagePoints, pathBeyond } = require('../src/doorUnstick')
const registry = require('prismarine-registry')('1.21.11')
const Block = require('prismarine-block')(registry)

const door = new Vec3(10, 64, 20) // a door facing north: the passage runs along z

const xyz = v => [v.x, v.y, v.z]

test('passes a north-facing door along z, from the bot\'s side to the far side', () => {
  const [near, far] = passagePoints(door, 'north', new Vec3(10.2, 64, 22))
  assert.deepStrictEqual([xyz(near), xyz(far)], [[10.5, 64, 21.5], [10.5, 64, 19.5]])
})

test('an east-facing door is passed along x', () => {
  const [near, far] = passagePoints(door, 'east', new Vec3(8, 64, 20.9))
  assert.deepStrictEqual([xyz(near), xyz(far)], [[9.5, 64, 20.5], [11.5, 64, 20.5]])
})

test('stuck in the middle of the doorway, it carries on towards the path, not back', () => {
  const insideBit = new Vec3(10.5, 64, 20.4) // a hair on the north half, but heading south
  const [, far] = passagePoints(door, 'north', insideBit, new Vec3(10.5, 64, 24.5))
  assert.deepStrictEqual(xyz(far), [10.5, 64, 21.5])
})

test('the way on is the first path node clear of the doorway', () => {
  const nodes = [{ x: 10, y: 64, z: 20 }, { x: 10, y: 64, z: 21 }, { x: 10, y: 64, z: 22 }]
  const doorBlock = { position: door }
  assert.deepStrictEqual(xyz(pathBeyond(nodes, doorBlock)), [10.5, 64, 22.5])
})

test('pathing without progress next to a door: steers through it and logs the situation', t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const logPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'minebot-')), 'stuck.log')
  const doorBlock = Block.fromProperties('spruce_door', { facing: 'north', half: 'lower', open: true, hinge: 'left' }, 0)
  doorBlock.position = door
  const bot = new EventEmitter()
  Object.assign(bot, {
    entity: { position: new Vec3(10.2, 64, 21.1), height: 1.8 },
    controls: {},
    looked: null,
    pathfinder: { isMoving: () => true },
    setControlState (control, state) { this.controls[control] = state },
    lookAt (target) { this.looked = target },
    blockAt: pos => (pos.equals(door) ? doorBlock : null)
  })
  attachDoorUnstick(bot, logPath)
  bot.emit('path_update', { path: [{ x: 10, y: 64, z: 21 }, { x: 10, y: 64, z: 20 }, { x: 10, y: 64, z: 19 }, { x: 10, y: 64, z: 18 }] })

  bot.emit('physicsTick')
  t.mock.timers.tick(1000)
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.forward, undefined, 'not stuck yet')

  t.mock.timers.tick(1000)
  bot.emit('physicsTick') // stuck: starts the maneuver
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.forward, true)
  assert.deepStrictEqual(xyz(bot.looked), [10.5, 64 + 1.8, 21.5], 'first lines up in front of the door')

  bot.entity.position = new Vec3(10.5, 64, 21.5)
  bot.emit('physicsTick')
  assert.deepStrictEqual(xyz(bot.looked), [10.5, 64 + 1.8, 19.5], 'then goes straight through')

  bot.entity.position = new Vec3(10.5, 64, 19.5)
  bot.emit('physicsTick')
  assert.strictEqual(bot.controls.forward, false, 'done: pathfinder takes over again')

  const [entry] = fs.readFileSync(logPath, 'utf8').trim().split('\n').map(JSON.parse)
  assert.strictEqual(entry.door.name, 'spruce_door')
  assert.strictEqual(entry.door.open, true)
})
