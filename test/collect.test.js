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
      emptySlotCount: () => 30
    },
    blockAt: pos => world.get(`${pos.x},${pos.y},${pos.z}`) ?? block('air', pos.clone()),
    findBlocks: ({ matching }) => [...world.values()].filter(b => matching.includes(b.type)).map(b => b.position),
    pathfinder: { setMovements: m => bot.movementsSet.push(m) },
    collectBlock: {
      collect: async target => {
        if (bot.noPickaxe) throw Object.assign(new Error('Bot does not have a harvestable tool!'), { name: 'NoItem' })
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
