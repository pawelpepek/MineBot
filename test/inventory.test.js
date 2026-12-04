const test = require('node:test')
const assert = require('node:assert')
const { itemsToGive, summarize, polishPlural } = require('../src/items/inventory')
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

test('Polish plural after a number', () => {
  const forms = ['rodzaj', 'rodzaje', 'rodzajów']
  assert.deepStrictEqual([1, 2, 4, 5, 11, 12, 14, 21, 22, 25].map(n => polishPlural(n, forms)),
    ['rodzaj', 'rodzaje', 'rodzaje', 'rodzajów', 'rodzajów', 'rodzajów', 'rodzajów', 'rodzajów', 'rodzaje', 'rodzajów'])
})

function reportBot (items) {
  const slots = []
  slots[5] = item('iron_helmet', 1, 'Iron Helmet')
  return {
    registry,
    inventory: { items: () => items, slots },
    getEquipmentDestSlot: slot => ({ head: 5, torso: 6, legs: 7, feet: 8, 'off-hand': 45 })[slot],
    chat () {}
  }
}

function report (category) {
  const said = []
  const bot = reportBot([
    item('oak_log', 3, 'Oak Log'), item('bread', 2, 'Bread'), item('raw_iron', 5, 'Raw Iron'),
    item('diamond_sword', 1, 'Diamond Sword'), item('cobblestone', 64, 'Cobblestone'),
    item('poppy', 4, 'Poppy'), item('wheat_seeds', 9, 'Wheat Seeds')
  ])
  const sent = []
  bot.chat = line => sent.push(line)
  new ReportInventory({ bot, owner: 'Owner', say: (key, arg) => said.push(`${key}:${arg}`) }, { category }).start()
  return { said, lines: sent.map(plainText), sent }
}

test('"co masz?": what it carries, coloured, to the owner only — no junk, nothing it wears', () => {
  const { said, lines, sent } = report(undefined)
  assert.deepStrictEqual(said, ['inventoryAll:5'])
  assert.ok(sent.every(command => command.startsWith('/tellraw Owner ')), 'only the owner sees it')
  const list = lines.slice(0, -1).join(', ') // colours make the list long enough to need two commands
  assert.strictEqual(list, 'Mam: 64× Cobblestone, 5× Raw Iron, 3× Oak Log, 2× Bread, Diamond Sword')
  assert.ok(!lines.some(line => /Iron Helmet|Poppy|Seeds/.test(line)))
  assert.match(lines.at(-1), /sprzęt/, 'a legend comes last')
})

test('"jakie masz rudy?" lists ores and other valuables', () => {
  const { said, lines } = report('valuable')
  assert.deepStrictEqual([said, lines], [['inventoryValuable:1'], ['Mam: 5× Raw Iron']])
})

test('"masz jedzenie?" lists food', () => {
  const { said, lines } = report('food')
  assert.deepStrictEqual([said, lines], [['inventoryFood:1'], ['Mam: 2× Bread']])
})

test('"jakie masz inne przedmioty?" lists the rest, without gear, ores, food or junk', () => {
  const { said, lines } = report('other')
  assert.deepStrictEqual([said, lines], [['inventoryOther:2'], ['Mam: 64× Cobblestone, 3× Oak Log']])
})

test('nothing of the kind: a spoken "no", no list', () => {
  const said = []
  const sent = []
  const bot = reportBot([item('oak_log', 3)])
  bot.chat = line => sent.push(line)
  new ReportInventory({ bot, owner: 'Owner', say: (key, arg) => said.push(`${key}:${arg}`) }, { category: 'food' }).start()
  assert.deepStrictEqual([said, sent], [['inventoryFood:0'], []])
})

test('"ile masz żelaza?" counts raw iron, iron ore and ingots, and only says it', () => {
  const said = []
  const sent = []
  const bot = reportBot([item('raw_iron', 5), item('iron_ingot', 3), item('deepslate_iron_ore', 1), item('raw_gold', 7)])
  bot.chat = line => sent.push(line)
  const ask = resource => new ReportInventory({ bot, owner: 'Owner', say: (...args) => said.push(args.join(':')) }, { resource }).start()
  ask('iron')
  ask('diamond')
  assert.deepStrictEqual([said, sent], [['inventoryCount:9:żelaza', 'inventoryCount:0:diamentów'], []])
})

function plainText (command) {
  const parts = JSON.parse(command.replace(/^\/tellraw \S+ /, ''))
  return parts.map(part => (typeof part === 'string' ? part : part.text)).join('')
}

const { surplusFood } = require('../src/items/inventory')
const { Give } = require('../src/behaviors/give')

test('"daj mi wszystko": food above 16 goes, all kinds together, the most filling stays', () => {
  assert.deepStrictEqual(surplusFood([item('bread', 40)], registry), [{ name: 'bread', count: 24 }])
  assert.deepStrictEqual(surplusFood([item('bread', 10), item('cooked_beef', 10)], registry), [{ name: 'bread', count: 4 }], 'beef fills more')
  assert.deepStrictEqual(surplusFood([item('bread', 16)], registry), [], 'exactly 16 stays')
  assert.deepStrictEqual(surplusFood([item('rotten_flesh', 30), item('oak_log', 30)], registry), [], 'only food it would eat')
})

function giveBot (items) {
  const thrown = []
  const bot = {
    registry,
    players: { Owner: { entity: { position: { x: 1, y: 64, z: 0, offset: () => ({}) }, height: 1.8 } } },
    inventory: { items: () => items },
    pathfinder: { goto: async () => {}, setGoal () {} },
    lookAt: async () => {},
    tossStack: async stack => thrown.push(['stack', stack.name]),
    toss: async (type, meta, count) => thrown.push(['toss', registry.items[type].name, count])
  }
  return { bot, thrown }
}

test('giving everything throws the rest whole and only the surplus of the food', async () => {
  const { bot, thrown } = giveBot([item('cobblestone', 20), item('bread', 40), item('diamond_sword')])
  const said = []
  await new Give({ bot, owner: 'Owner', say: key => said.push(key) }, { resource: null, all: true }).run()
  assert.deepStrictEqual(thrown, [['stack', 'cobblestone'], ['toss', 'bread', 24]])
  assert.deepStrictEqual(said, ['giving'])
})

test('with only surplus food it still gives; with 16 or less it says it keeps them', async () => {
  const some = giveBot([item('bread', 20)])
  await new Give({ bot: some.bot, owner: 'Owner', say () {} }, { resource: null, all: true }).run()
  assert.deepStrictEqual(some.thrown, [['toss', 'bread', 4]])
  const none = giveBot([item('bread', 16)])
  const said = []
  await new Give({ bot: none.bot, owner: 'Owner', say: key => said.push(key) }, { resource: null, all: true }).run()
  assert.deepStrictEqual(said, ['keepingFood'])
})

test('asked for a thing by name, the food limit doesn\'t apply', async () => {
  const { bot, thrown } = giveBot([item('bread', 40), item('oak_log', 3)])
  await new Give({ bot, owner: 'Owner', say () {} }, { resource: null, items: ['oak_log'], label: 'drewno' }).run()
  assert.deepStrictEqual(thrown, [['stack', 'oak_log']])
})
