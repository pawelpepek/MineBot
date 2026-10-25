const test = require('node:test')
const assert = require('node:assert')
const { itemsToGive, summarize, chatLines, polishPlural } = require('../src/inventory')
const { ReportInventory } = require('../src/behaviors/reportInventory')
const registry = require('prismarine-registry')('1.21.11')

const item = (name, count = 1, displayName = name) => ({ name, count, displayName })

test('"daj mi wszystko" keeps armor, shield, weapons, food and tools, gives the rest', () => {
  const items = [
    item('oak_log', 23), item('cobblestone', 64), item('raw_iron', 5), item('rotten_flesh', 3),
    item('iron_chestplate'), item('shield'), item('diamond_sword'), item('stone_axe'),
    item('bread', 6), item('cooked_beef', 2), item('iron_pickaxe'), item('wooden_shovel')
  ]
  const given = itemsToGive(items, registry).map(i => i.name)
  // rotten flesh is food in the game data, but the bot never eats it, so it goes too
  assert.deepStrictEqual(given, ['oak_log', 'cobblestone', 'raw_iron', 'rotten_flesh'])
})

test('stacks of the same item are counted together, most first', () => {
  const summary = summarize([item('dirt', 10, 'Dirt'), item('oak_log', 5, 'Oak Log'), item('dirt', 64, 'Dirt')])
  assert.deepStrictEqual(summary.map(e => `${e.count}× ${e.displayName}`), ['74× Dirt', '5× Oak Log'])
})

test('the list is split into lines that fit the chat', () => {
  const entries = Array.from({ length: 40 }, (_, i) => ({ displayName: `Some Long Item Name ${i}`, count: i + 2 }))
  const lines = chatLines('Mam: ', entries)
  assert.ok(lines.length > 1)
  assert.ok(lines.every(line => line.length <= 240))
  assert.ok(lines[0].startsWith('Mam: 2× Some Long Item Name 0'))
  assert.strictEqual(lines.join(', ').match(/×/g).length, 40, 'nothing lost between lines')
})

test('Polish plural after a number', () => {
  const forms = ['rodzaj', 'rodzaje', 'rodzajów']
  assert.deepStrictEqual([1, 2, 4, 5, 11, 12, 14, 21, 22, 25].map(n => polishPlural(n, forms)),
    ['rodzaj', 'rodzaje', 'rodzaje', 'rodzajów', 'rodzajów', 'rodzajów', 'rodzajów', 'rodzajów', 'rodzaje', 'rodzajów'])
})

test('"co masz?" says a summary and lists everything in chat', () => {
  const said = []
  const chat = []
  const slots = []
  slots[5] = item('iron_helmet', 1, 'Iron Helmet')
  const bot = {
    inventory: { items: () => [item('oak_log', 3, 'Oak Log'), item('bread', 2, 'Bread')], slots },
    getEquipmentDestSlot: slot => ({ head: 5, torso: 6, legs: 7, feet: 8, 'off-hand': 45 })[slot],
    chat: line => chat.push(line)
  }
  new ReportInventory({ bot, say: (key, arg) => said.push(`${key}:${arg}`) }).start()
  assert.deepStrictEqual(said, ['inventorySummary:2'])
  assert.deepStrictEqual(chat, ['Mam: 3× Oak Log, 2× Bread', 'Na sobie: Iron Helmet'])
})
