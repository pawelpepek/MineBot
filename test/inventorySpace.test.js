const test = require('node:test')
const assert = require('node:assert')
const { dropPlan, isJunk, makeSpace, tierOf, TIER } = require('../src/items/inventorySpace')
const registry = require('prismarine-registry')('1.21.11')

const item = (name, count = 1) => ({ name, count })
const nothingWorn = { head: null, torso: null, legs: null, feet: null, 'off-hand': null, hand: null }
const plan = (items, options = {}) => dropPlan(items, { worn: nothingWorn, free: 0, registry, ...options }).map(i => i.name)

test('with free room nothing is dropped', () => {
  assert.deepStrictEqual(plan([item('cobweb'), item('dirt', 64)], { free: 3 }), [])
})

test('junk goes first, then common blocks, smallest stacks first', () => {
  const items = [item('diamond', 3), item('gravel', 40), item('andesite', 5), item('cobweb', 2), item('poppy'), item('oak_log', 30)]
  assert.deepStrictEqual(plan(items), ['cobweb', 'poppy', 'andesite', 'gravel'])
})

test('only as many stacks as needed to get room back', () => {
  const items = [item('cobweb'), item('wheat_seeds'), item('dandelion'), item('red_tulip'), item('rotten_flesh'), item('bone')]
  assert.strictEqual(plan(items, { free: 2 }).length, 2)
})

test('one stack of dirt or cobblestone is kept for pillaring out of holes', () => {
  const items = [item('dirt', 64), item('dirt', 20), item('cobblestone', 64)]
  assert.deepStrictEqual(plan(items), ['dirt', 'cobblestone'], 'the biggest stack stays')
})

test('never what it is collecting, never food it eats, never valuables', () => {
  const items = [item('cobblestone', 64), item('cobblestone', 64), item('bread', 5), item('raw_iron', 9), item('diamond', 2)]
  assert.deepStrictEqual(plan(items, { keep: new Set(['cobblestone']) }), [])
})

test('then gear that what it wears or carries outclasses, worst first', () => {
  const worn = { ...nothingWorn, head: item('iron_helmet'), hand: item('diamond_sword') }
  const items = [
    item('leather_helmet'), item('diamond_helmet'), item('wooden_sword'), item('iron_sword'),
    item('wooden_pickaxe'), item('stone_pickaxe'), item('iron_axe'), item('shield'), item('shield')
  ]
  // shield (spare), leather helmet, wooden pickaxe, wooden sword — capped at the 4 slots needed
  assert.deepStrictEqual(plan(items, { worn }), ['shield', 'leather_helmet', 'wooden_sword', 'wooden_pickaxe'])
})

test('the only pickaxe or axe is never dropped, nor armor better than what it wears', () => {
  const worn = { ...nothingWorn, head: item('iron_helmet') }
  const items = [item('stone_pickaxe'), item('iron_axe'), item('diamond_helmet'), item('wooden_sword')]
  // the iron axe hits harder than the wooden sword, so only the sword is outclassed
  assert.deepStrictEqual(plan(items, { worn }), ['wooden_sword'])
})

test('flowers, seeds and saplings are junk', () => {
  for (const name of ['poppy', 'pink_tulip', 'sunflower', 'wheat_seeds', 'oak_sapling', 'cobweb']) assert.ok(isJunk(name), name)
  for (const name of ['oak_log', 'diamond', 'string']) assert.ok(!isJunk(name), name)
})

test('room for stone costs only junk — never blocks or gear', () => {
  const worn = { ...nothingWorn, head: item('iron_helmet') }
  const items = [item('poppy'), item('gravel', 30), item('leather_helmet'), item('oak_log', 20)]
  assert.deepStrictEqual(plan(items, { worn, forTier: TIER.common }), ['poppy'])
  assert.deepStrictEqual(plan(items, { worn }), ['poppy', 'gravel', 'leather_helmet'], 'room for ore may cost more')
})

test('worth tiers', () => {
  assert.strictEqual(tierOf('cobblestone'), TIER.common)
  assert.strictEqual(tierOf('cobweb'), TIER.junk)
  assert.strictEqual(tierOf('raw_iron'), TIER.valuable)
})

test('what it drops is listed in chat', async () => {
  const chat = []
  const tossed = []
  const stacks = [
    { name: 'gravel', displayName: 'Gravel', count: 12 }, { name: 'poppy', displayName: 'Poppy', count: 1 },
    { name: 'diamond', displayName: 'Diamond', count: 2 }
  ]
  const bot = {
    registry,
    entity: { position: { x: 0, y: 64, z: 0 } },
    players: {},
    heldItem: null,
    inventory: { items: () => stacks, emptySlotCount: () => 1, slots: [] },
    getEquipmentDestSlot: () => 5,
    tossStack: async stack => tossed.push(stack.name),
    look: async (yaw, pitch) => { looked.push([yaw, pitch]) },
    chat: line => chat.push(line)
  }
  const looked = []
  const dropped = await makeSpace(bot, { owner: 'Owner' })
  assert.deepStrictEqual(tossed, ['poppy', 'gravel'])
  assert.ok(looked.length === 1 && looked[0][1] > 0, 'it looks a little up, never at its feet')
  assert.deepStrictEqual(dropped.map(d => d.name), ['poppy', 'gravel'])
  assert.strictEqual(chat.length, 1)
  assert.ok(chat[0].startsWith('/tellraw Owner '))
  const parts = JSON.parse(chat[0].replace(/^\/tellraw \S+ /, ''))
  assert.strictEqual(parts.map(p => (typeof p === 'string' ? p : p.text)).join(''), 'Wyrzucam: 12× Gravel, Poppy')
})

test('dropping with the owner far above, it throws away from them sideways, not at its own feet', async () => {
  const looked = []
  const bot = {
    registry,
    entity: { position: { x: 0, y: -50, z: 0 }, yaw: 0 },
    players: { Owner: { entity: { position: { x: 0, y: 63, z: 10 } } } },
    heldItem: null,
    inventory: { items: () => [{ name: 'poppy', displayName: 'Poppy', count: 1 }], emptySlotCount: () => 1, slots: [] },
    getEquipmentDestSlot: () => 5,
    tossStack: async () => {},
    look: async (yaw, pitch) => { looked.push([yaw, pitch]) },
    chat: () => {}
  }
  await makeSpace(bot, { owner: 'Owner' })
  const [[yaw, pitch]] = looked
  // the owner north of it (+z): it faces -z, which is mineflayer's yaw 0
  assert.ok(Math.abs(yaw) < 1e-9, `yaw ${yaw}`)
  assert.ok(pitch > 0)
})
