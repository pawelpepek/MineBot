const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { lightUp } = require('../src/world/torches')
const registry = require('prismarine-registry')('1.21.11')

// A corridor at y 20: stone floor, air above it, as dark as `light` (and `skyLight`) say.
function caveBot ({ light = 0, skyLight = 0, items = [] } = {}) {
  const inventory = items.map(([name, count]) => ({ name, count }))
  const bot = {
    registry,
    entity: { position: new Vec3(5.5, 20, 5.5) },
    inventory: { items: () => inventory },
    placed: [],
    equipped: null,
    blockAt: pos => pos.y < 20
      ? { name: 'stone', boundingBox: 'block', position: pos, light: 0, skyLight: 0 }
      : { name: 'air', boundingBox: 'empty', position: pos, light, skyLight },
    equip: async item => { bot.equipped = item.name },
    placeBlock: async (reference, face) => { bot.placed.push(reference.position.plus(face)) },
    recipesFor: () => [{}],
    craft: async () => { // one coal and a stick → four torches
      for (const name of ['coal', 'stick']) {
        const stack = inventory.find(i => i.name === name)
        if (--stack.count === 0) inventory.splice(inventory.indexOf(stack), 1)
      }
      inventory.push({ name: 'torch', count: 4 })
    }
  }
  return bot
}

test('in the dark it puts a torch down where it stands', async () => {
  const bot = caveBot({ items: [['torch', 10]] })
  assert.strictEqual(await lightUp(bot), true)
  assert.strictEqual(bot.equipped, 'torch')
  assert.deepStrictEqual(bot.placed.map(p => p.toArray()), [[5, 20, 5]])
})

test('no torch where it is light enough, or under the open sky', async () => {
  for (const light of [{ light: 9 }, { light: 0, skyLight: 15 }]) {
    const bot = caveBot({ ...light, items: [['torch', 10]] })
    assert.strictEqual(await lightUp(bot), false)
    assert.deepStrictEqual(bot.placed, [])
  }
})

test('without torches it makes some from coal and a stick', async () => {
  const bot = caveBot({ items: [['coal', 3], ['stick', 2]] })
  assert.strictEqual(await lightUp(bot), true)
  assert.ok(bot.inventory.items().some(i => i.name === 'torch'))
  assert.strictEqual(bot.placed.length, 1)
})

test('with nothing to make them from it goes on in the dark', async () => {
  const bot = caveBot({ items: [['cobblestone', 64]] })
  assert.strictEqual(await lightUp(bot), false)
  assert.deepStrictEqual(bot.placed, [])
})
