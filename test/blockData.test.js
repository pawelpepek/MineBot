const test = require('node:test')
const assert = require('node:assert')
const registry = require('prismarine-registry')('1.21.11')
const Block = require('prismarine-block')(registry)
const { fixPickaxeMaterials } = require('../src/world/blockData')

const digTime = (block, tool) => Block.fromProperties(block, {}, 0).digTime(registry.itemsByName[tool].id, false, false, false, [], [])

test('ores are dug at the speed of the pickaxe held, as in the game', () => {
  // the data as shipped: any pickaxe digs deepslate iron ore at bare-hand speed
  assert.strictEqual(digTime('deepslate_iron_ore', 'diamond_pickaxe'), digTime('deepslate_iron_ore', 'stone_pickaxe'))
  assert.ok(fixPickaxeMaterials(registry) > 100)
  // vanilla: hardness × 1.5 / tool speed, rounded up to whole ticks
  assert.strictEqual(digTime('deepslate_iron_ore', 'stone_pickaxe'), 1700)
  assert.strictEqual(digTime('deepslate_iron_ore', 'iron_pickaxe'), 1150)
  assert.strictEqual(digTime('iron_ore', 'stone_pickaxe'), 1150)
  assert.strictEqual(digTime('diamond_ore', 'iron_pickaxe'), 750)
  assert.strictEqual(digTime('obsidian', 'diamond_pickaxe'), 9400)
  // a wooden pickaxe still can't harvest iron: the slow no-drop time stays
  assert.ok(digTime('iron_ore', 'wooden_pickaxe') > 5000)
  // stone was right all along, and running it again changes nothing
  assert.strictEqual(digTime('deepslate', 'stone_pickaxe'), 1150)
  assert.strictEqual(fixPickaxeMaterials(registry), 0)
})
