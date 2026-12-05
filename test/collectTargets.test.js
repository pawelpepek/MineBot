const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { TargetFinder } = require('../src/behaviors/collect/targets')

// Ores at x 1, 2 and 3 along a tunnel, nearest first; nothing else around.
function finderWith (refusals) {
  const ores = [1, 2, 3].map(x => ({ name: 'coal_ore', type: 1, position: new Vec3(x, 20, 0) }))
  const bot = {
    entity: { position: new Vec3(0, 20, 0) },
    findBlocks: () => ores.map(ore => ore.position),
    blockAt: position => ores.find(ore => ore.position.equals(position)) ?? { name: 'stone', position }
  }
  const mining = { breakRefusal: block => refusals[block.position.x] ?? null }
  return new TargetFinder({ bot, movements: { mining } }, new Set())
}

test('the finder skips ore pathfinder will not let it break, before walking there', () => {
  const resource = { blockIds: [1], ore: true }
  assert.strictEqual(finderWith({}).next(resource).position.x, 1)
  assert.strictEqual(finderWith({ 1: 'water beside it', 2: 'gravel over it' }).next(resource).position.x, 3)
  assert.strictEqual(finderWith({ 1: 'lava beside it', 2: 'x', 3: 'y' }).next(resource), null)
})

test('the rest of a vein skips such ore too', () => {
  const resource = { blockIds: [1] }
  const mined = [new Vec3(0, 20, 0)] // the ore it just took, gone from the world
  assert.strictEqual(finderWith({ 1: 'water beside it', 2: 'gravel over it' }).inVein(resource, mined), null, 'x 3 is too far from it')
  assert.strictEqual(finderWith({ 1: 'water beside it' }).inVein(resource, mined).position.x, 2)
})
