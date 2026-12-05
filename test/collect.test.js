const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { Collect } = require('../src/behaviors/collect')
const { isNaturalTree } = require('../src/world/trees')
const { PortalPairs } = require('../src/memory/portalMemory')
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
    look: async () => {},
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

function run (bot, params, { quiet = false, started = () => {} } = {}) {
  const said = []
  const movements = { companion: 'companion', mining: { allowedTargets: new Set() } }
  const task = { params, quiet: quiet || undefined }
  const behavior = new Collect({ bot, say: (key, arg) => said.push(arg === undefined ? key : `${key}:${arg}`), movements }, task)
  behavior.start()
  started(task)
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

test('a collect stopped mid-block leaves alone what the behavior after it has set up', { timeout: 3000 }, async () => {
  const bot = woodBot()
  let blockDone
  const onItsWay = new Promise(resolve => {
    bot.collectBlock.collect = () => {
      resolve()
      return new Promise(resolve => { blockDone = resolve })
    }
  })
  const movements = { companion: 'companion', flee: 'flee', mining: { allowedTargets: new Set() } }
  const ctx = { bot, say () {}, movements }
  const interrupted = new Collect(ctx, { params: { resource: 'wood', count: 3 } })
  interrupted.start()
  await onItsWay

  // what the task manager does in one tick: stops it and starts what comes next
  interrupted.stop()
  bot.pathfinder.setMovements(movements.flee)
  ctx.collecting = new Set(['the next collect\'s item'])
  movements.mining.allowedTargets = new Set(['the next collect\'s block'])

  blockDone()
  while (!interrupted.done) await new Promise(resolve => setImmediate(resolve))
  assert.strictEqual(bot.movementsSet.at(-1), 'flee')
  assert.deepStrictEqual([...ctx.collecting], ['the next collect\'s item'])
  assert.deepStrictEqual([...movements.mining.allowedTargets], ['the next collect\'s block'])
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

test('a house beam is not a tree, even with a tree right next to the house', () => {
  const bot = woodBot()
  const blockAt = bot.blockAt
  // the beam at x = 2 rests on a cobblestone wall; the leaves above are the tree's
  bot.blockAt = pos => pos.equals(new Vec3(2, 63, 0)) ? block('cobblestone', pos.clone()) : blockAt(pos)
  assert.ok(!isNaturalTree(bot, new Vec3(2, 64, 0)))
  assert.ok(isNaturalTree(bot, new Vec3(5, 64, 0)), 'the tree itself, on its own')
  bot.blockAt = pos => pos.equals(new Vec3(5, 63, 0)) ? block('grass_block', pos.clone()) : blockAt(pos)
  assert.ok(isNaturalTree(bot, new Vec3(5, 64, 0)), 'standing on grass')
})

test('digging stone with a full inventory: drops only junk, then stops — never blocks or gear', async () => {
  const bot = woodBot()
  bot.inventory.items().push({ name: 'wooden_pickaxe', count: 1 }, { name: 'gravel', count: 30 }, { name: 'poppy', count: 1 })
  bot.inventory.emptySlotCount = () => 0
  bot.findBlocks = () => []
  const { said } = await run(bot, { resource: 'stone', count: 5 })
  assert.deepStrictEqual(said, ['collecting:kamienia', 'noTorches', 'droppingJunk', 'noRoomFor:kamienia'])
  const left = bot.inventory.items().map(i => i.name)
  assert.ok(!left.includes('poppy'), 'junk went')
  assert.ok(left.includes('gravel') && left.includes('wooden_pickaxe'), 'blocks and tools stayed')
})

test('blocks under deep water are left alone: it would mine them with its head under water', async () => {
  const bot = woodBot()
  const flood = new Map()
  for (let x = 0; x < 5; x++) {
    for (const y of [65, 66]) flood.set(`${x},${y},0`, block('water', new Vec3(x, y, 0)))
  }
  const dry = bot.blockAt
  bot.blockAt = pos => flood.get(`${pos.x},${pos.y},${pos.z}`) ?? dry(pos)
  await run(bot, { resource: 'wood', count: 3 })
  const left = x => bot.blockAt(new Vec3(x, 64, 0)).name === 'oak_log'
  assert.ok([0, 1, 2, 3, 4].every(left), 'the flooded ones stay')
  assert.ok(left(5), 'and the one beside them: the bot would stand in that water')
  assert.ok(!left(6) && !left(7) && !left(8))
})

test('out of air on the way to a block, that block is given up', async () => {
  const bot = woodBot()
  const collect = bot.collectBlock.collect
  bot.collectBlock.collect = target => {
    if (target.position.x !== 0) return collect(target)
    return new Promise((resolve, reject) => {
      bot.collectBlock.cancelTask = async () => reject(new Error('Cancelled'))
      bot.emit('waterEmergency', 'air') // the water handler takes over on the way there
    })
  }
  const { task } = await run(bot, { resource: 'wood', count: 2 })
  assert.ok(task.failed.has('(0, 64, 0)'))
  assert.strictEqual(bot.blockAt(new Vec3(0, 64, 0)).name, 'oak_log')
  assert.strictEqual(bot.listenerCount('waterEmergency'), 0)
})

// Pathfinder resetting its path as 'stuck' while the bot is on the way to log x 0, standing at `spots`.
function stuckBot (spots) {
  const bot = woodBot()
  const collect = bot.collectBlock.collect
  bot.collectBlock.collect = target => {
    if (target.position.x !== 0) return collect(target)
    let cancelled = false
    return new Promise((resolve, reject) => {
      bot.collectBlock.cancelTask = async () => { cancelled = true; reject(new Error('Cancelled')) }
      for (const spot of spots) {
        bot.entity.position = spot
        bot.emit('path_reset', 'stuck')
      }
      bot.collectBlock.cancelTask = async () => {}
      if (!cancelled) collect(target).then(resolve) // it got there after all
    })
  }
  return bot
}

test('stuck three times in one spot on the way to a block, that block is given up', async () => {
  // Oct 31: the bot stood for minutes in a nook under the mine entrance, saying "mam już 6 z 64".
  const nook = new Vec3(5, 64, 2)
  const bot = stuckBot([nook, nook.offset(0.2, 0, 0), nook.offset(-0.2, 0, 0)])
  const { said, task } = await run(bot, { resource: 'wood', count: 2 })
  assert.deepStrictEqual(said, ['collecting:drewna', 'collected:2'])
  assert.ok(task.failed.has('(0, 64, 0)'))
  assert.strictEqual(bot.blockAt(new Vec3(0, 64, 0)).name, 'oak_log')
  assert.strictEqual(bot.listenerCount('path_reset'), 0)
})

test('stuck now and then while getting somewhere, it keeps going', async () => {
  const bot = stuckBot([new Vec3(5, 64, 2), new Vec3(8, 64, 2), new Vec3(11, 64, 2)])
  const { task } = await run(bot, { resource: 'wood', count: 2 })
  assert.ok(!task.failed.has('(0, 64, 0)'))
})

// Diamond ore just under the bot: a vein of three at x 10–11, one more far away at x 20. The bot has a pickaxe.
function oreBot () {
  const bot = woodBot({ logs: 0 })
  const world = new Map()
  for (const [x, y] of [[10, 60], [11, 60], [11, 61], [20, 60]]) world.set(`${x},${y},0`, block('diamond_ore', new Vec3(x, y, 0)))
  const inventory = [{ name: 'iron_pickaxe', count: 1 }]
  bot.inventory.items = () => inventory
  bot.blockAt = pos => world.get(`${pos.x},${pos.y},${pos.z}`) ?? block('air', pos.clone())
  bot.findBlocks = ({ matching }) => [...world.values()].filter(b => matching.includes(b.type)).map(b => b.position)
  bot.collectBlock.collect = async target => {
    world.delete(`${target.position.x},${target.position.y},${target.position.z}`)
    const stack = inventory.find(i => i.name === 'diamond')
    if (stack) stack.count++
    else inventory.push({ name: 'diamond', count: 1 })
  }
  return { bot, world }
}

test('two diamonds asked for: it finishes the vein it is in, but leaves ore elsewhere', async () => {
  const { bot, world } = oreBot()
  const { said, task } = await run(bot, { resource: 'diamond', count: 2 })
  assert.deepStrictEqual(said, ['collecting:diamentów', 'noTorches', 'collected:3'], 'no tree near to make torches from')
  assert.strictEqual(task.progress, 3)
  assert.ok(world.has('20,60,0'), 'the far one stays')
})

test('a trip that makes no torches (for the smelter) fetches nothing for them and keeps its coal', async () => {
  const { bot, world } = oreBot()
  world.set('2,64,0', block('oak_log', new Vec3(2, 64, 0)))
  world.set('2,67,0', block('oak_leaves', new Vec3(2, 67, 0), { persistent: false }))
  bot.inventory.items().push({ name: 'coal', count: 2 }, { name: 'stick', count: 2 })
  let crafted = 0
  bot.recipesFor = () => [{}]
  bot.craft = async () => { crafted++ }
  const { said } = await run(bot, { resource: 'diamond', count: 1, torches: false })
  assert.strictEqual(crafted, 0, 'no torches made')
  assert.ok(!said.some(key => key.startsWith('preparingTorches') || key === 'noTorches'), said.join(', '))
  assert.match(said.at(-1), /^collected:/)
  assert.strictEqual(bot.inventory.items().find(i => i.name === 'coal').count, 2)
})

test('"szukaj wszystkich rud" mines any ore', async () => {
  const { bot } = oreBot()
  const { said } = await run(bot, { resource: null, ores: 'all', count: 1 })
  assert.strictEqual(said[0], 'collecting:rud')
  assert.match(said.at(-1), /^collected:/)
})

test('no torches before mining: it fetches wood from a tree nearby, makes torches, then mines', async () => {
  const { bot, world } = oreBot()
  world.set('2,64,0', block('oak_log', new Vec3(2, 64, 0)))
  world.set('2,67,0', block('oak_leaves', new Vec3(2, 67, 0), { persistent: false }))
  const inventory = bot.inventory.items()
  inventory.push({ name: 'coal', count: 2 })
  const fetched = []
  const original = Collect.prototype.fetch
  Collect.prototype.fetch = async function (params) { // the nested collect: three logs
    fetched.push(params.resource)
    inventory.push({ name: 'oak_log', count: 3 })
  }
  bot.recipesFor = () => [{}]
  bot.craft = async () => { // planks → sticks → torches, as the plan goes; the end result is what matters
    if (!inventory.some(i => i.name === 'torch')) inventory.push({ name: 'torch', count: 4 })
  }
  try {
    const { said } = await run(bot, { resource: 'diamond', count: 1 })
    assert.deepStrictEqual(fetched, ['wood'])
    assert.ok(inventory.some(i => i.name === 'torch'))
    assert.deepStrictEqual(said.slice(0, 2), ['collecting:diamentów', 'preparingTorches:diamentów'])
    assert.match(said.at(-1), /^collected:/)
  } finally {
    Collect.prototype.fetch = original
  }
})

// Diamond ore at y -58, the bot at 63 with a pickaxe and torches; pathfinder finds every stretch of
// the way at once (or never, with `noWay`) and goto takes the bot there.
function deepBot ({ ores = [[6, -58], [7, -58]], noWay = false } = {}) {
  const bot = woodBot({ logs: 0 })
  bot.entity.position = new Vec3(0, 63, 0)
  const world = new Map()
  for (const [x, y] of ores) world.set(`${x},${y},0`, block('diamond_ore', new Vec3(x, y, 0)))
  const inventory = [{ name: 'diamond_pickaxe', count: 1 }, { name: 'torch', count: 16 }]
  const legs = []
  bot.inventory.items = () => inventory
  bot.blockAt = pos => world.get(`${pos.x},${pos.y},${pos.z}`) ?? block('air', pos.clone())
  bot.findBlocks = ({ matching, maxDistance, point }) => {
    const from = point ?? bot.entity.position
    return [...world.values()].filter(b => matching.includes(b.type) && b.position.distanceTo(from) <= maxDistance)
      .map(b => b.position).sort((a, b) => a.distanceTo(from) - b.distanceTo(from))
  }
  bot.pathfinder.getPathFromTo = function * (movements, from, goal) {
    yield { result: { status: noWay ? 'noPath' : 'success', path: noWay ? [] : [new Vec3(goal.x, goal.y, goal.z)], time: 1, visitedNodes: 1 } }
  }
  bot.pathfinder.goto = async goal => {
    legs.push(new Vec3(goal.x, goal.y, goal.z))
    bot.entity.position = new Vec3(goal.x, goal.y, goal.z)
  }
  bot.collectBlock.collect = async target => {
    world.delete(`${target.position.x},${target.position.y},${target.position.z}`)
    bot.entity.position = target.position.clone()
    inventory.push({ name: 'diamond', count: 1 })
  }
  return { bot, legs }
}

test('diamonds far below: found where they lie, dug down to in short stretches, then mined', async () => {
  // Nov 20: from y 63 a search 64 blocks round never reached them — "Nie widzę tu diamentów."
  const { bot, legs } = deepBot()
  const { said } = await run(bot, { resource: 'diamond', count: 2 })
  assert.deepStrictEqual(said, ['collecting:diamentów', 'diggingDown:diamentów', 'collected:2'])
  assert.ok(legs.length >= 9, `${legs.length} stretches for 113 blocks down`)
  let from = new Vec3(0, 63, 0)
  for (const leg of legs) {
    assert.ok(leg.distanceTo(from) <= 13, `a stretch from ${from} to ${leg}`)
    from = leg
  }
  assert.ok(legs.at(-1).y - -58 <= 8, 'the last stretch ends close above the ore')
})

test('the last pickaxe wearing down deep in the mine: it stops and walks back up while it can dig', async () => {
  // Nov 22: the pickaxe broke 60 blocks down and the bot stayed shut in deepslate until Dec 4
  const { bot, legs } = deepBot({ ores: [[6, -58], [7, -58], [8, -58], [9, -58]] })
  const pickaxe = bot.inventory.items()[0]
  Object.assign(pickaxe, { maxDurability: 100, durabilityUsed: 0 })
  const mine = bot.collectBlock.collect
  bot.collectBlock.collect = async target => {
    await mine(target)
    pickaxe.durabilityUsed += 30
  }
  const { said, task } = await run(bot, { resource: 'diamond', count: 4 })
  assert.deepStrictEqual(said, ['collecting:diamentów', 'diggingDown:diamentów', 'pickaxeWornOutLeaving', 'outOfMine'])
  assert.strictEqual(task.progress, 3, 'three dug, the fourth left for a new pickaxe')
  assert.ok(bot.entity.position.distanceTo(new Vec3(0, 63, 0)) <= 4, `back by where it began, at ${bot.entity.position}`)
  assert.ok(legs.length > 0)
})

test('a pickaxe nearly worn out at the start: it asks for a new one instead of going down', async () => {
  const { bot } = deepBot()
  Object.assign(bot.inventory.items()[0], { maxDurability: 1561, durabilityUsed: 1550 })
  const { said, task } = await run(bot, { resource: 'diamond', count: 2 })
  assert.deepStrictEqual(said, ['pickaxeAlmostBroken'])
  assert.ok(!task.progress)
})

test('down in the mine, the ore nearest the bot comes before the one nearest the entrance', async () => {
  // Nov 22: at y 35 by the mine it climbed to iron under the home, nearest the entrance, and failed there
  const { bot } = deepBot({ ores: [] })
  const world = new Map()
  bot.entity.position = new Vec3(0, 35, 0)
  for (const [x, y] of [[4, 60], [20, 35]]) world.set(`${x},${y}`, block('iron_ore', new Vec3(x, y, 0)))
  bot.blockAt = pos => world.get(`${pos.x},${pos.y}`) ?? block('air', pos.clone())
  bot.findBlocks = ({ matching, maxDistance, point }) => {
    const from = point ?? bot.entity.position
    return [...world.values()].filter(b => matching.includes(b.type) && b.position.distanceTo(from) <= maxDistance)
      .map(b => b.position).sort((a, b) => a.distanceTo(from) - b.distanceTo(from))
  }
  const dug = []
  bot.collectBlock.collect = async target => {
    world.delete(`${target.position.x},${target.position.y}`)
    dug.push(target.position.toString())
    bot.inventory.items().push({ name: 'raw_iron', count: 1 })
  }
  bot.game = { dimension: 'minecraft:overworld' }
  const places = { get: name => name === 'mine' ? { position: new Vec3(0, 63, 0), dimension: 'overworld' } : null }
  const said = []
  const behavior = new Collect({ bot, places, say: key => said.push(key), movements: { companion: 'c', mining: { allowedTargets: new Set() } } }, { params: { resource: 'iron', count: 1 } })
  behavior.start()
  while (!behavior.done) await new Promise(resolve => setImmediate(resolve))
  assert.deepStrictEqual(dug.slice(0, 1), ['(20, 35, 0)'], 'the iron 20 blocks along the tunnel, not the one 25 up by the entrance')
})

test('a trip with a level to go down to looks there first, past ore nearer the surface', async () => {
  // Nov 22: "ważne, żeby schodził na poziom, gdzie są diamenty i złoto"
  const { bot } = deepBot({ ores: [[9, 55], [6, -54]] })
  const { task } = await run(bot, { ores: ['diamond'], each: { diamond: 1 }, deep: -54, count: 1, label: 'rud dla huty' })
  assert.deepStrictEqual(bot.entity.position, new Vec3(6, -54, 0), 'it went down and mined the deep one')
  assert.deepStrictEqual(task.shares, [{ key: 'diamond', got: 1, count: 1 }])
})

// deepBot with these ore blocks ([name, x, y]); a mined block drops its item ('coal_ore' → 'coal').
function tripBot (ores) {
  const { bot } = deepBot({ ores: [] })
  const world = new Map(ores.map(([name, x, y]) => [`${x},${y},0`, block(name, new Vec3(x, y, 0))]))
  const dug = []
  bot.blockAt = pos => world.get(`${pos.x},${pos.y},${pos.z}`) ?? block('air', pos.clone())
  bot.findBlocks = ({ matching, maxDistance, point }) => {
    const from = point ?? bot.entity.position
    return [...world.values()].filter(b => matching.includes(b.type) && b.position.distanceTo(from) <= maxDistance)
      .map(b => b.position).sort((a, b) => a.distanceTo(from) - b.distanceTo(from))
  }
  bot.collectBlock.collect = async target => {
    world.delete(`${target.position.x},${target.position.y},${target.position.z}`)
    bot.entity.position = target.position.clone()
    dug.push(target.name)
    bot.inventory.items().push({ name: target.name.replace(/^deepslate_/, '').replace(/_ore$/, ''), count: 1 })
  }
  return { bot, dug }
}

test('a smelter trip digs its coal first, up where it lies, and only then goes down', async () => {
  // Dec 5: straight down to the diamonds' level, where there is no coal, the trip looked for it at y -56
  const { bot, dug } = tripBot([['coal_ore', 20, 50], ['coal_ore', 21, 50], ['diamond_ore', 6, -54]])
  const params = { ores: ['coal', 'diamond'], each: { coal: 2, diamond: 1 }, deep: -54, first: ['coal'], count: 3, label: 'rud dla huty', torches: false }
  const { task } = await run(bot, params)
  assert.deepStrictEqual(dug, ['coal_ore', 'coal_ore', 'diamond_ore'])
  assert.deepStrictEqual(task.shares.map(share => share.got), [2, 1])
})

test('with no coal up there, the trip goes on down for the rest', async () => {
  const { bot, dug } = tripBot([['diamond_ore', 6, -54]])
  const params = { ores: ['coal', 'diamond'], each: { coal: 2, diamond: 1 }, deep: -54, first: ['coal'], count: 3, label: 'rud dla huty', torches: false }
  const { task } = await run(bot, params)
  assert.strictEqual(task.firstPassed, true)
  assert.deepStrictEqual(dug, ['diamond_ore'])
})

test('with no way down to deep ore, it gives up after three and says so', async () => {
  const { bot, legs } = deepBot({ ores: [[6, -58], [20, -58], [30, -58], [40, -58]], noWay: true })
  const { said, task } = await run(bot, { resource: 'diamond', count: 2 })
  assert.deepStrictEqual(said, ['collecting:diamentów', 'diggingDown:diamentów', 'cantDigDown:diamentów'])
  assert.strictEqual(task.failed.size, 3)
  assert.deepStrictEqual(legs, [])
})

test('a block that takes too long is given up', async () => {
  // Nov 1: going for coal 10 blocks below, the bot was still at it 6 minutes later, silently.
  const bot = woodBot()
  const collect = bot.collectBlock.collect
  let behavior = null
  bot.collectBlock.collect = target => {
    if (target.position.x !== 0) return collect(target)
    return new Promise((resolve, reject) => {
      bot.collectBlock.cancelTask = async () => reject(new Error('Cancelled'))
      behavior.watch.targetSince -= 121000 // two minutes on this one block
      behavior.update()
    })
  }
  const said = []
  const task = { params: { resource: 'wood', count: 2 } }
  behavior = new Collect({ bot, say: key => said.push(key), movements: { companion: 'c', mining: { allowedTargets: new Set() } } }, task)
  behavior.start()
  while (!behavior.done) await new Promise(resolve => setImmediate(resolve))
  assert.ok(task.failed.has('(0, 64, 0)'))
  assert.deepStrictEqual(said, ['collecting', 'collected'])
})

test('stuck three times on the way to the mine, it stops walking there', async () => {
  const { bot } = oreBot()
  bot.inventory.items().push({ name: 'torch', count: 8 })
  bot.game = { dimension: 'minecraft:overworld' }
  let rejectWalk = null
  bot.pathfinder.goto = () => new Promise((resolve, reject) => {
    rejectWalk = reject
    for (let i = 0; i < 3; i++) bot.emit('path_reset', 'stuck')
  })
  bot.pathfinder.setGoal = goal => { if (goal === null) rejectWalk?.(new Error('The goal was changed')) }
  bot.findBlocks = () => [] // nothing near the bot: it heads for the mine
  const places = { get: name => name === 'mine' ? { position: new Vec3(200, 20, 0), dimension: 'overworld' } : null }
  const said = []
  const behavior = new Collect({ bot, places, say: key => said.push(key), movements: { companion: 'c', mining: { allowedTargets: new Set() } } }, { params: { resource: 'diamond', count: 1 } })
  behavior.start()
  while (!behavior.done) await new Promise(resolve => setImmediate(resolve))
  assert.deepStrictEqual(said, ['collecting', 'goingToMine', 'cantReachMine'])
})

test('stopping the collect stops the nested one fetching torch materials', () => {
  const bot = woodBot()
  bot.pathfinder.setGoal = () => {}
  const behavior = new Collect({ bot, say () {}, movements: { companion: 'c', mining: { allowedTargets: new Set() } } }, { params: {} })
  let stopped = false
  behavior.nested = { stop: () => { stopped = true }, update () {} }
  behavior.stop()
  assert.ok(stopped)
})

test('a dig on the way that keeps failing gives the block up early', async () => {
  // Nov 4: ~1800 dig_error resets in two minutes at one coal ore
  const bot = woodBot()
  const collect = bot.collectBlock.collect
  bot.collectBlock.collect = target => {
    if (target.position.x !== 0) return collect(target)
    return new Promise((resolve, reject) => {
      bot.collectBlock.cancelTask = async () => reject(new Error('Cancelled'))
      for (let i = 0; i < 25; i++) bot.emit('path_reset', 'dig_error')
    })
  }
  const { task } = await run(bot, { resource: 'wood', count: 2 })
  assert.ok(task.failed.has('(0, 64, 0)'))
})

// Ancient debris asked for in the overworld, with a diamond pickaxe and a mine shown there.
function debrisCollect (portals) {
  const bot = woodBot({ logs: 0 })
  bot.game = { dimension: 'minecraft:overworld' }
  bot.inventory.items = () => [{ name: 'diamond_pickaxe', count: 1 }]
  bot.findBlock = () => null
  const said = []
  const places = { get: name => name === 'mine' ? { position: new Vec3(50, 30, 0), dimension: 'overworld' } : null }
  const ctx = { bot, say: (key, ...args) => said.push([key, ...args]), movements: { companion: {}, mining: { allowedTargets: new Set() } }, places, portals }
  const behavior = new Collect(ctx, { params: { items: ['ancient_debris'], label: 'pradawne zgliszcza', count: 2 } })
  return { bot, said, behavior }
}

test('ancient debris asked for in the overworld: through a portal it knows, not to the mine', async () => {
  const portals = new PortalPairs(null)
  portals.add({ dimension: 'overworld', position: new Vec3(-525, 72, 228) }, { dimension: 'the_nether', position: new Vec3(-62, 50, 39) })
  const { said, behavior } = debrisCollect(portals)
  const crossings = []
  behavior.throughPortal = async (portal, dimension) => { crossings.push([portal, dimension]); return false }
  await behavior.run()
  assert.deepStrictEqual(crossings, [[new Vec3(-525, 72, 228), 'the_nether']])
  assert.deepStrictEqual(said.map(s => s[0]), ['collectThroughPortal', 'cantReachPortal'])
  assert.strictEqual(said[0][1], 'pradawne zgliszcza')
})

test('ancient debris asked for in the overworld with no portal known: it says so', async () => {
  const { said, behavior } = debrisCollect(new PortalPairs(null))
  await behavior.run()
  assert.deepStrictEqual(said, [['onlyInNether', 'pradawne zgliszcza']])
})

test('a collect for torch materials says nothing of starting or being done, only what goes wrong', async () => {
  // Nov 20: "Szukam drewna… Gotowe! Mam 3." in the middle of "wykop cenne rudy" sounded like another job.
  assert.deepStrictEqual((await run(woodBot(), { resource: 'wood', count: 3 }, { quiet: true })).said, [])
  assert.deepStrictEqual((await run(woodBot({ house: true }), { resource: 'wood', count: 3 }, { quiet: true })).said, ['nothingToCollect:drewna'])
})

test('a count raised while it collects is collected in full', async () => {
  const bot = woodBot()
  const { said, task } = await run(bot, { resource: 'wood', count: 2 }, { started: task => { task.params.count = 5 } })
  assert.strictEqual(task.progress, 5)
  assert.strictEqual(said.at(-1), 'collected:5')
})
