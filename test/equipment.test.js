const test = require('node:test')
const assert = require('node:assert')
const { upgrades, armorRank, weaponRank, armorPoints, isGear, equipBestWeapon } = require('../src/items/equipment')

const item = name => ({ name, count: 1 })
const nothingWorn = { head: null, torso: null, legs: null, feet: null, 'off-hand': null }
const plan = (items, worn = nothingWorn) => upgrades(items.map(item), worn).map(u => `${u.destination}:${u.item.name}`)

test('puts on the best piece for each slot', () => {
  assert.deepStrictEqual(
    plan(['leather_helmet', 'iron_helmet', 'diamond_chestplate', 'golden_boots', 'bread']),
    ['head:iron_helmet', 'torso:diamond_chestplate', 'feet:golden_boots'])
})

test('keeps what it wears when the inventory has nothing better', () => {
  const worn = { ...nothingWorn, head: item('diamond_helmet'), feet: item('leather_boots') }
  assert.deepStrictEqual(plan(['iron_helmet', 'iron_boots'], worn), ['feet:iron_boots'])
})

test('a shield goes into the free off-hand', () => {
  assert.deepStrictEqual(plan(['shield']), ['off-hand:shield'])
  assert.deepStrictEqual(plan(['shield'], { ...nothingWorn, 'off-hand': item('torch') }), [], 'never pushes out what the hand holds')
})

test('armor and weapon ranking', () => {
  assert.ok(armorRank(item('netherite_chestplate')) > armorRank(item('diamond_chestplate')))
  assert.ok(armorRank(item('turtle_helmet')) > armorRank(item('chainmail_helmet')))
  assert.ok(weaponRank(item('stone_sword')) > weaponRank(item('stone_axe')), 'a sword before an axe of the same material')
  assert.ok(weaponRank(item('iron_axe')) > weaponRank(item('stone_sword')))
  assert.strictEqual(weaponRank(item('diamond_pickaxe')), 0)
})

test('armor points of what it wears', () => {
  assert.strictEqual(armorPoints(nothingWorn), 0)
  assert.strictEqual(armorPoints({ ...nothingWorn, torso: item('iron_chestplate') }), 6)
  assert.strictEqual(armorPoints({ head: item('leather_helmet'), torso: item('leather_chestplate'), legs: item('leather_leggings'), feet: item('leather_boots') }), 7)
  assert.strictEqual(armorPoints({ ...nothingWorn, head: item('turtle_helmet'), feet: item('diamond_boots') }), 5)
  assert.strictEqual(armorPoints({ ...nothingWorn, head: item('carved_pumpkin') }), 0)
})

test('gear is recognized, so picking it up can trigger dressing', () => {
  for (const name of ['iron_helmet', 'shield', 'diamond_sword', 'copper_axe']) assert.ok(isGear(name), name)
  for (const name of ['bread', 'oak_log', 'iron_pickaxe']) assert.ok(!isGear(name), name)
})

test('takes the best weapon into the hand, once', async () => {
  const equipped = []
  const bot = {
    heldItem: item('oak_log'),
    inventory: { items: () => [item('wooden_sword'), item('iron_sword'), item('oak_log')] },
    equip: async (it, where) => { equipped.push(`${where}:${it.name}`); bot.heldItem = it }
  }
  assert.strictEqual(await equipBestWeapon(bot), true)
  assert.strictEqual(await equipBestWeapon(bot), false)
  assert.deepStrictEqual(equipped, ['hand:iron_sword'])
})
