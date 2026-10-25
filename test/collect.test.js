const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { Collect, isNaturalTree } = require('../src/behaviors/collect')
const registry = require('prismarine-registry')('1.21.11')
const Block = require('prismarine-block')(registry)

function block (name, position, properties = {}) {
  const b = Block.fromProperties(name, properties, 0)
  b.position = position
  return b
}

// Logs at x = 0..9 along z = 0; a tree has natural leaves above it unless `house` is set.
function woodBot ({ house = false, logs = 10 } = {}) {
  const bot = new EventEmitter()
  const world = new Map()
  for (let x = 0; x < logs; x++) {
    world.set(`${x},64,0`, block('oak_log', new Vec3(x, 64, 0)))
    if (!house) world.set(`${x},67,0`, block('oak_leaves', new Vec3(x, 67, 0), { persistent: false }))
  }
  const inventory = []
  Object.assign(bot, {
    registry,
    entity: { position: new Vec3(0, 64, 2) },
    movementsSet: [],
    inventory: {
      items: () => inventory,
      emptySlotCount: () => 30,
      slots: []
    },
    players: {},
    heldItem: null,
    getEquipmentDestSlot: () => 5,
    tossStack: async stack => inventory.splice(inventory.indexOf(stack), 1),
    chat () {},
    blockAt: pos => world.get(`${pos.x},${pos.y},${pos.z}`) ?? block('air', pos.clone()),
    findBlocks: ({ matching }) => [...world.values()].filter(b => matching.includes(b.type)).map(b => b.position),
    pathfinder: { setMovements: m => bot.movementsSet.push(m) },
    collectBlock: {
      collect: async target => {
        if (bot.noPickaxe) throw Object.assign(new Error('Bot does not have a harvestable tool!'), { name: 'NoItem' })
        // collectblock quietly gives up on a block it won't break (next to water, gravel above, wrong tool)
        if (bot.skipped?.has(target.position.x)) return
        world.delete(target.position.toString().replace(/[() ]/g, ''))
        const stack = inventory.find(i => i.name === 'oak_log')
        if (stack) stack.count++
        else inventory.push({ name: 'oak_log', count: 1 })
      },
      cancelTask: async () => {}
    }
  })
  return bot
}

function run (bot, params) {
  const said = []
  const movements = { companion: 'companion', mining: { allowedTargets: new Set() } }
  const task = { params }
  const behavior = new Collect({ bot, say: (key, arg) => said.push(arg === undefined ? key : `${key}:${arg}`), movements }, task)
  behavior.start()
  return new Promise(resolve => {
    const check = setInterval(() => {
      if (!behavior.done) return
      clearInterval(check)
      resolve({ said, task, movements })
    }, 1)
  })
}

test('collects the requested amount, then switches back to no-dig movements', async () => {
  const bot = woodBot()
  const { said, task } = await run(bot, { resource: 'wood', count: 3 })
  assert.deepStrictEqual(said, ['collecting:drewna', 'collected:3'])
  assert.strictEqual(task.progress, 3)
  assert.strictEqual(bot.movementsSet.at(-1), 'companion')
})

test('a block collectblock quietly leaves alone is skipped, not retried forever', { timeout: 3000 }, async () => {
  // The first in-game "kop kamień" spun on one such block until Node ran out of memory.
  const bot = woodBot()
  bot.skipped = new Set([0, 1])
  const { said, task } = await run(bot, { resource: 'wood', count: 3 })
  assert.deepStrictEqual(said, ['collecting:drewna', 'collected:3'])
  assert.deepStrictEqual([...task.failed].sort(), ['(0, 64, 0)', '(1, 64, 0)'])
})

test('when every block is left alone, it gives up', { timeout: 3000 }, async () => {
  const bot = woodBot({ logs: 3 })
  bot.skipped = new Set([0, 1, 2])
  const { said } = await run(bot, { resource: 'wood', count: 3 })
  assert.deepStrictEqual(said, ['collecting:drewna', 'nothingToCollect:drewna'])
})

test('stops and says so when there is no more', async () => {
  const { said } = await run(woodBot({ logs: 2 }), { resource: 'wood', count: 5 })
  assert.deepStrictEqual(said, ['collecting:drewna', 'collectedSome:2'])
})

test('never takes logs from a house (no natural leaves)', async () => {
  const { said } = await run(woodBot({ house: true }), { resource: 'wood', count: 5 })
  assert.deepStrictEqual(said, ['collecting:drewna', 'nothingToCollect:drewna'])
})

test('asks for a pickaxe when it has no tool for the block', async () => {
  const bot = woodBot()
  bot.noPickaxe = true
  const { said } = await run(bot, { resource: 'wood', count: 3 })
  assert.deepStrictEqual(said, ['collecting:drewna', 'needTool'])
})

test('stone without a pickaxe: asks for one before trying', async () => {
  const bot = woodBot()
  const { said } = await run(bot, { resource: 'stone', count: 3 })
  assert.deepStrictEqual(said, ['needTool'])
})

test('diamonds with only a wooden pickaxe: asks for a better one', async () => {
  const bot = woodBot()
  bot.inventory.items().push({ name: 'wooden_pickaxe', count: 1 })
  const { said } = await run(bot, { resource: 'diamond', count: 1 })
  assert.deepStrictEqual(said, ['needBetterTool'])
})

test('asks what to collect when no resource was named', async () => {
  const { said } = await run(woodBot(), { resource: null, count: null })
  assert.deepStrictEqual(said, ['whatToCollect'])
})

test('tree detection: natural leaves nearby, placed (persistent) leaves do not count', () => {
  const tree = woodBot()
  assert.ok(isNaturalTree(tree, new Vec3(0, 64, 0)))
  const house = woodBot({ house: true })
  assert.ok(!isNaturalTree(house, new Vec3(0, 64, 0)))
})

test('digging stone with a full inventory: drops only junk, then stops — never blocks or gear', async () => {
  const bot = woodBot()
  bot.inventory.items().push({ name: 'wooden_pickaxe', count: 1 }, { name: 'gravel', count: 30 }, { name: 'poppy', count: 1 })
  bot.inventory.emptySlotCount = () => 0
  bot.findBlocks = () => []
  const { said } = await run(bot, { resource: 'stone', count: 5 })
  assert.deepStrictEqual(said, ['collecting:kamienia', 'droppingJunk', 'noRoomFor:kamienia'])
  const left = bot.inventory.items().map(i => i.name)
  assert.ok(!left.includes('poppy'), 'junk went')
  assert.ok(left.includes('gravel') && left.includes('wooden_pickaxe'), 'blocks and tools stayed')
})
