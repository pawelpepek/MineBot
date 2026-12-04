const test = require('node:test')
const assert = require('node:assert')
const EventEmitter = require('node:events')
const { Vec3 } = require('vec3')
const injectDigging = require('mineflayer/lib/plugins/digging')
const { attachDigTime } = require('../src/world/digTime')

const VERSION = '1.21.11'
const registry = require('prismarine-registry')(VERSION)
const Block = require('prismarine-block')(registry)
const Item = require('prismarine-item')(registry)

const HEAD_SLOT = 5

// An item as it comes off the wire on 1.21, enchantments in their component.
function item (name, enchantments = []) {
  const components = enchantments.length === 0
    ? []
    : [{ type: 'enchantments', data: { enchantments: enchantments.map(([enchant, level]) => ({ id: registry.enchantmentsByName[enchant].id, level })) } }]
  return Item.fromNotch({ itemId: registry.itemsByName[name].id, itemCount: 1, components, removeComponents: [] })
}

function fakeBot (heldItem, helmet) {
  const bot = Object.assign(new EventEmitter(), {
    registry,
    heldItem,
    game: { gameMode: 'survival' },
    entity: { position: new Vec3(0, 64, 0), eyeHeight: 1.62, onGround: true, effects: {} },
    inventory: { slots: { [HEAD_SLOT]: helmet } },
    getEquipmentDestSlot: () => HEAD_SLOT,
    blockAt: () => Block.fromProperties('air', {}, 0)
  })
  injectDigging(bot)
  return bot
}

const STONE = Block.fromProperties('stone', {}, 0)
const PICKAXE = [['efficiency', 5], ['unbreaking', 3]]

test('stock mineflayer throws on an enchanted tool with a helmet on', () => {
  const bot = fakeBot(item('diamond_pickaxe', PICKAXE), item('diamond_helmet'))
  assert.throws(() => bot.digTime(STONE), /concat is not a function/)
})

test('a dig with an enchanted tool and a helmet gets a time', () => {
  const bot = fakeBot(item('diamond_pickaxe', PICKAXE), item('diamond_helmet'))
  attachDigTime(bot)
  assert.ok(bot.digTime(STONE) > 0)
})

test('Efficiency makes the dig quicker, also with a helmet and on repeated digs', () => {
  const plain = fakeBot(item('diamond_pickaxe'), item('diamond_helmet'))
  const enchanted = fakeBot(item('diamond_pickaxe', PICKAXE), item('diamond_helmet'))
  attachDigTime(plain)
  attachDigTime(enchanted)
  const quick = enchanted.digTime(STONE)
  assert.ok(quick < plain.digTime(STONE))
  assert.strictEqual(enchanted.digTime(STONE), quick)
})

test('nothing in hand and no helmet still works', () => {
  const bot = fakeBot(null, null)
  attachDigTime(bot)
  assert.ok(bot.digTime(STONE) > 0)
})
