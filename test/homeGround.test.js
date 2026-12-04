const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { HomeGround, NO_DIG_RADIUS } = require('../src/movement/homeGround')

test('home ground: round any home, at any depth; not by a mine, not in another dimension', () => {
  const bot = { game: { dimension: 'minecraft:overworld' } }
  const spots = [
    { name: 'home2', position: new Vec3(100, 70, 100), dimension: 'overworld' },
    { name: 'home', position: new Vec3(0, 64, 0), dimension: 'the_nether' },
    { name: 'mine', position: new Vec3(110, 64, 100), dimension: 'overworld' }
  ]
  const places = { all: () => spots }
  const ground = new HomeGround(bot, places)
  assert.ok(ground.protects(new Vec3(100 - NO_DIG_RADIUS, -50, 100)))
  assert.ok(!ground.protects(new Vec3(100 - NO_DIG_RADIUS - 1, 64, 100)))
  assert.ok(!ground.protects(new Vec3(105, 40, 100)), 'by the mine')
  assert.ok(!ground.protects(new Vec3(0, 60, 0)), 'that home is in the Nether')
})
