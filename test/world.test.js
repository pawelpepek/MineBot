const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { isThrownBy, isHostile, isExplosive, isMelee, inSight } = require('../src/world/world')

const player = { position: new Vec3(10.3, 64, -5.7) }
const at = (x, y, z) => ({ position: new Vec3(x, y, z) })

test('an item appearing at the player\'s eye height is thrown by them', () => {
  assert.ok(isThrownBy(at(10.3, 65.3, -5.7), player))
})

test('a block the player mined is not a gift', () => {
  assert.ok(!isThrownBy(at(11.5, 64.5, -5.5), player), 'block in front at feet level')
  assert.ok(!isThrownBy(at(11.5, 65.5, -5.5), player), 'block in front at head level')
  assert.ok(!isThrownBy(at(10.5, 63.5, -5.5), player), 'block underneath')
})

test('hostile filter skips neutral mobs and golems', () => {
  assert.ok(isHostile({ name: 'zombie', type: 'hostile' }))
  assert.ok(isHostile({ name: 'slime', type: 'mob' }))
  assert.ok(!isHostile({ name: 'enderman', type: 'hostile' }))
  assert.ok(!isHostile({ name: 'iron_golem', type: 'mob' }))
  assert.ok(!isHostile({ name: 'warden', type: 'hostile' }))
})

test('a creeper is never a mob to fight, only one to run from', () => {
  assert.ok(!isHostile({ name: 'creeper', type: 'hostile' }))
  assert.ok(isExplosive({ name: 'creeper', type: 'hostile' }))
  assert.ok(!isExplosive({ name: 'zombie', type: 'hostile' }))
})

test('mobs that hurt from afar or explode are kept away from; the rest fight hand to hand', () => {
  for (const name of ['zombie', 'spider', 'cave_spider', 'husk', 'drowned', 'slime']) assert.ok(isMelee({ name }), name)
  for (const name of ['skeleton', 'stray', 'witch', 'creeper', 'pillager']) assert.ok(!isMelee({ name }), name)
})

test('a mob behind a wall is out of sight; one seen over a low wall is not', () => {
  // A wall at x = 3, up to the given height: a ray is stopped where it crosses it below the top.
  const wallUpTo = top => ({
    raycast (from, dir, range) {
      if (dir.x <= 0) return null
      const t = (3 - from.x) / dir.x
      if (t < 0 || t > range) return null
      return from.y + dir.y * t < top ? { name: 'stone' } : null
    }
  })
  const bot = { entity: { position: new Vec3(0, 64, 0), eyeHeight: 1.62 }, world: wallUpTo(70) }
  const creeper = { name: 'creeper', height: 1.7, position: new Vec3(7, 64, 0) }
  assert.ok(!inSight(bot, creeper))
  bot.world = wallUpTo(65) // its head shows over the wall
  assert.ok(inSight(bot, creeper))
  assert.ok(inSight(bot, { name: 'creeper', height: 1.7, position: new Vec3(-7, 64, 0) }), 'nothing on that side')
})
