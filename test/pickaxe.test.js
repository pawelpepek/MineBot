const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { pickaxeUsesLeft, shutInWithoutPickaxe, hasPickaxe } = require('../src/items/pickaxe')

function bot (items, skyLight = 0) {
  return {
    inventory: { items: () => items },
    entity: { position: new Vec3(-446.5, -55, 187.5) },
    blockAt: () => ({ name: 'air', skyLight })
  }
}

test('uses left add up over every pickaxe; other tools do not count', () => {
  const items = [
    { name: 'iron_pickaxe', maxDurability: 250, durabilityUsed: 200 },
    { name: 'stone_pickaxe', maxDurability: 131, durabilityUsed: 131 },
    { name: 'iron_sword', maxDurability: 250, durabilityUsed: 0 }
  ]
  assert.strictEqual(pickaxeUsesLeft(bot(items)), 50)
  assert.strictEqual(pickaxeUsesLeft(bot([])), 0)
})

test('shut in: under rock with no pickaxe, but not under the sky or with one', () => {
  assert.strictEqual(shutInWithoutPickaxe(bot([{ name: 'coal' }])), true, 'Dec 4: deepslate pocket at y -55')
  assert.strictEqual(shutInWithoutPickaxe(bot([{ name: 'coal' }], 15)), false, 'out in the open it can walk')
  assert.strictEqual(shutInWithoutPickaxe(bot([{ name: 'wooden_pickaxe', maxDurability: 59, durabilityUsed: 0 }])), false)
  assert.strictEqual(hasPickaxe({}), false, 'no inventory yet')
})
