const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const registry = require('prismarine-registry')('1.21.11')
const Block = require('prismarine-block')(registry)
const { otherHalf, chestBlocks } = require('../src/world/chests')
const { avoidBlocks } = require('../src/movement/movements')

function block (name, position, properties = {}) {
  const b = Block.fromProperties(name, properties, 0)
  b.position = position
  return b
}

function botWith (blocks) {
  const world = new Map(blocks.map(b => [b.position.toString(), b]))
  return {
    registry,
    blockAt: pos => world.get(pos.toString()) ?? block('air', pos),
    findBlocks: ({ matching }) => blocks.filter(b => matching.includes(b.type)).map(b => b.position)
  }
}

test('a double chest: the other half found, and only one half listed', () => {
  const left = block('chest', new Vec3(0, 64, 0), { type: 'left', facing: 'north' })
  const right = block('chest', new Vec3(1, 64, 0), { type: 'right', facing: 'north' })
  const single = block('chest', new Vec3(5, 64, 0), { type: 'single', facing: 'north' })
  const turned = block('chest', new Vec3(-1, 64, 0), { type: 'right', facing: 'south' }) // another chest's half
  const bot = botWith([left, right, single, turned])
  assert.strictEqual(otherHalf(bot, left), right)
  assert.strictEqual(otherHalf(bot, right), left)
  assert.strictEqual(otherHalf(bot, single), null)
  assert.deepStrictEqual(chestBlocks(bot, 96).map(t => t.position.x), [0, 5])
})

test('blocks avoided for a while: only those added are let go of again', () => {
  const bot = { registry }
  const plate = registry.blocksByName.stone_pressure_plate.id
  const wire = registry.blocksByName.tripwire.id
  const companion = { blocksToAvoid: new Set([wire]) }
  const undo = avoidBlocks(bot, [companion, null, {}], ['stone_pressure_plate', 'tripwire'])
  assert.deepStrictEqual([...companion.blocksToAvoid].sort(), [plate, wire].sort())
  undo()
  assert.deepStrictEqual([...companion.blocksToAvoid], [wire], 'the one it avoided before stays')
})
