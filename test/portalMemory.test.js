const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { PortalPairs, attachPortalMemory } = require('../src/memory/portalMemory')

const end = (dimension, x, y, z) => ({ dimension, position: new Vec3(x, y, z) })

test('the nearest remembered portal leading to the other dimension is chosen', () => {
  const pairs = new PortalPairs(null)
  pairs.add(end('overworld', 100, 64, 0), end('the_nether', 12, 70, 0))
  pairs.add(end('overworld', -400, 70, 300), end('the_nether', -50, 40, 37))

  const fromHome = pairs.nearest('overworld', new Vec3(80, 64, 10), 'the_nether')
  assert.deepStrictEqual(fromHome.position, new Vec3(100, 64, 0))
  assert.deepStrictEqual(fromHome.exit, { position: new Vec3(12, 70, 0), dimension: 'the_nether' })
  assert.deepStrictEqual(pairs.nearest('the_nether', new Vec3(-40, 40, 30), 'overworld').position, new Vec3(-50, 40, 37))
  assert.strictEqual(pairs.nearest('the_end', new Vec3(0, 64, 0), 'overworld'), null)
})

test('crossing a portal again, or one relinked, replaces its pair', () => {
  const pairs = new PortalPairs(null)
  pairs.add(end('overworld', 100, 64, 0), end('the_nether', 12, 70, 0))
  pairs.add(end('the_nether', 13, 70, 0), end('overworld', 101, 64, 0)) // back the same way, another block of it
  assert.strictEqual(pairs.pairs.length, 1)

  pairs.add(end('overworld', 100, 64, 1), end('the_nether', 30, 70, 30)) // a new portal built in the Nether
  assert.deepStrictEqual(pairs.pairs, [{ overworld: { x: 100, y: 64, z: 1 }, the_nether: { x: 30, y: 70, z: 30 } }])

  pairs.forget('the_nether', new Vec3(30, 70, 30))
  assert.deepStrictEqual(pairs.pairs, [])
})

// The world as seen from the bot: nether portal blocks at the given floored positions, per dimension.
function crossingBot (portalBlocks) {
  const bot = new EventEmitter()
  bot.entity = { position: new Vec3(0, 64, 0) }
  bot.game = { dimension: 'minecraft:overworld' }
  bot.blockAt = pos => {
    const key = `${bot.game.dimension} ${pos.floored()}`
    return { name: portalBlocks.has(key) ? 'nether_portal' : 'air' }
  }
  const moveTo = (dimension, position) => {
    bot.game.dimension = dimension
    bot.emit('respawn')
    bot.entity.position = position
    bot.emit('forcedMove')
  }
  return { bot, moveTo }
}

test('going through a portal remembers both of its ends', () => {
  const portalBlocks = new Set(['minecraft:overworld (100, 64, 0)', 'minecraft:the_nether (12, 70, 0)'])
  const { bot, moveTo } = crossingBot(portalBlocks)
  const pairs = new PortalPairs(null)
  attachPortalMemory(bot, pairs)

  bot.entity.position = new Vec3(100.5, 64, 0.3)
  bot.emit('physicsTick')
  moveTo('minecraft:the_nether', new Vec3(12.5, 70, 0.5))
  assert.deepStrictEqual(pairs.pairs, [{ overworld: { x: 100, y: 64, z: 0 }, the_nether: { x: 12, y: 70, z: 0 } }])
})

test('dying, or respawning without standing in a portal, remembers nothing', () => {
  const portalBlocks = new Set(['minecraft:the_nether (12, 70, 0)'])
  const { bot, moveTo } = crossingBot(portalBlocks)
  const pairs = new PortalPairs(null)
  attachPortalMemory(bot, pairs)

  bot.game.dimension = 'minecraft:the_nether'
  bot.entity.position = new Vec3(12.5, 70, 0.5)
  bot.emit('physicsTick')
  bot.emit('death') // burnt in the portal: respawned at the world spawn
  moveTo('minecraft:overworld', new Vec3(0, 64, 0))
  assert.deepStrictEqual(pairs.pairs, [])

  bot.entity.position = new Vec3(5, 64, 5) // not in a portal: /tp or a respawn
  bot.emit('physicsTick')
  moveTo('minecraft:the_nether', new Vec3(12.5, 70, 0.5))
  assert.deepStrictEqual(pairs.pairs, [])
})

test('with a target on the far side, the portal with the shortest walk in all wins', () => {
  const pairs = new PortalPairs(null)
  pairs.add({ dimension: 'overworld', position: new Vec3(10, 64, 0) }, { dimension: 'the_nether', position: new Vec3(400, 70, 400) })
  pairs.add({ dimension: 'overworld', position: new Vec3(-500, 70, 200) }, { dimension: 'the_nether', position: new Vec3(-60, 50, 40) })
  const from = new Vec3(0, 64, 0)
  assert.deepStrictEqual(pairs.nearest('overworld', from, 'the_nether').position, new Vec3(10, 64, 0))
  assert.deepStrictEqual(pairs.nearest('overworld', from, 'the_nether', new Vec3(-80, 37, 50)).position, new Vec3(-500, 70, 200))
})

test('choosePortal: a remembered portal first, one in sight first when following the owner', () => {
  const { choosePortal } = require('../src/movement/portals')
  const pairs = new PortalPairs(null)
  pairs.add(end('overworld', 300, 64, 0), end('the_nether', 37, 64, 0))
  const inSight = new Vec3(5, 64, 0)
  const bot = {
    game: { dimension: 'minecraft:overworld' },
    entity: { position: new Vec3(0, 64, 0) },
    registry: { blocksByName: { nether_portal: { id: 1 } } },
    blockAt: () => null,
    findBlock: () => ({ position: inSight })
  }
  assert.deepStrictEqual(choosePortal(bot, pairs, 'the_nether'), { position: new Vec3(300, 64, 0), seen: false })
  assert.deepStrictEqual(choosePortal(bot, pairs, 'the_nether', { inSight: true }), { position: inSight, seen: true })
  assert.deepStrictEqual(choosePortal(bot, null, 'the_nether'), { position: inSight, seen: true }, 'none remembered')
  assert.strictEqual(choosePortal(bot, pairs, 'the_end'), null, 'no nether portal goes there')
  bot.findBlock = () => null
  assert.deepStrictEqual(choosePortal(bot, pairs, 'the_nether', { inSight: true }), { position: new Vec3(300, 64, 0), seen: false })
})
