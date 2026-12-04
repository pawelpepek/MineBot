const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const registry = require('prismarine-registry')('1.21.11')
const Block = require('prismarine-block')(registry)
const { Collect } = require('../src/behaviors/collect')
const { SetMine } = require('../src/behaviors/setMine')
const { Places } = require('../src/memory/places')
const { parseCommand } = require('../src/commands/chatParser')
const { ACTIONS } = require('../src/actions')

const MINE = new Vec3(100, 40, 0)

function placesFile () {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'minebot-places-')), 'places.json')
}

// Stone by the bot's flooded hole (x 0–4, 4 below it) and in the mine (x 100–104); the bot has a pickaxe.
function stoneBot () {
  const bot = new EventEmitter()
  const world = new Map()
  for (const x0 of [0, 100]) {
    for (let x = x0; x < x0 + 5; x++) {
      const b = Block.fromProperties('stone', {}, 0)
      b.position = new Vec3(x, x0 === 0 ? 60 : 40, 1) // by the bot: within reach, no digging down
      world.set(b.position.toString(), b)
    }
  }
  const inventory = [{ name: 'wooden_pickaxe', count: 1 }]
  const mined = []
  const walked = []
  Object.assign(bot, {
    registry,
    game: { dimension: 'minecraft:overworld' },
    entity: { position: new Vec3(0, 64, 0) },
    players: {},
    inventory: { items: () => inventory, emptySlotCount: () => 30, slots: [] },
    blockAt: pos => world.get(pos.toString()) ?? Object.assign(Block.fromProperties('air', {}, 0), { position: pos }),
    findBlocks: ({ matching, maxDistance, point }) => {
      const from = point ?? bot.entity.position
      return [...world.values()]
        .filter(b => matching.includes(b.type) && b.position.distanceTo(from) <= maxDistance)
        .map(b => b.position)
        .sort((a, b) => a.distanceTo(from) - b.distanceTo(from))
    },
    pathfinder: {
      setMovements () {},
      setGoal () {},
      // the way to anywhere is found at once, one step long (src/movement/longWalk.js)
      * getPathFromTo (movements, from, goal) {
        yield { result: { status: 'success', path: [new Vec3(goal.x, goal.y, goal.z)], time: 1, visitedNodes: 1 } }
      },
      goto: async goal => {
        walked.push([goal.x, goal.y, goal.z])
        bot.entity.position = new Vec3(goal.x, goal.y, goal.z)
      }
    },
    collectBlock: {
      collect: async target => {
        world.delete(target.position.toString())
        mined.push(target.position.x)
        const stack = inventory.find(i => i.name === 'cobblestone')
        if (stack) stack.count++
        else inventory.push({ name: 'cobblestone', count: 1 })
      },
      cancelTask: async () => {}
    }
  })
  return { bot, mined, walked }
}

async function collect (bot, places, params) {
  const said = []
  const ctx = { bot, places, say: key => said.push(key), movements: { companion: {}, mining: { allowedTargets: new Set() } } }
  await new Collect(ctx, { params }).run()
  return said
}

test('with a mine shown, stone is mined there, not by the bot', async () => {
  const places = new Places(placesFile())
  places.set('mine', MINE, 'overworld')
  const { bot, mined, walked } = stoneBot()
  const said = await collect(bot, places, { resource: 'stone', count: 3 })
  assert.deepStrictEqual(walked, [[100, 40, 0]])
  assert.deepStrictEqual(mined, [100, 101, 102], 'the blocks nearest to the entrance')
  assert.deepStrictEqual(said, ['collecting', 'noTorches', 'goingToMine', 'collected'])
})

test('ore deeper than 32 blocks below the entrance is still found, and ore near the bot once the entrance is far', async () => {
  const places = new Places(placesFile())
  places.set('mine', MINE, 'overworld')
  const { bot, mined } = stoneBot()
  bot.inventory.items().push({ name: 'iron_pickaxe', count: 1 })
  const ore = (x, y) => {
    const b = Block.fromProperties('iron_ore', {}, 0)
    b.position = new Vec3(x, y, 0)
    return b
  }
  const world = [ore(100, -20), ore(140, -30)] // 60 below the entrance; 80 from it, but 41 from the bot once there
  bot.blockAt = pos => world.find(b => b.position.equals(pos)) ?? Object.assign(Block.fromProperties('air', {}, 0), { position: pos })
  bot.findBlocks = ({ matching, maxDistance, point }) => {
    const from = point ?? bot.entity.position
    return world.filter(b => matching.includes(b.type) && b.position.distanceTo(from) <= maxDistance).map(b => b.position)
  }
  bot.collectBlock.collect = async target => {
    world.splice(world.findIndex(b => b.position.equals(target.position)), 1)
    mined.push(target.position.x)
    bot.entity.position = target.position.clone()
    bot.inventory.items().push({ name: 'raw_iron', count: 1 })
  }
  const said = await collect(bot, places, { resource: 'iron', count: 2 })
  assert.deepStrictEqual(mined, [100, 140])
  assert.strictEqual(said.at(-1), 'collected')
})

test('without one, or with one in another dimension, it mines where it is', async () => {
  const none = stoneBot()
  await collect(none.bot, new Places(placesFile()), { resource: 'stone', count: 2 })
  assert.deepStrictEqual(none.walked, [])
  assert.deepStrictEqual(none.mined, [0, 1])

  const places = new Places(placesFile())
  places.set('mine', MINE, 'the_nether')
  const nether = stoneBot()
  await collect(nether.bot, places, { resource: 'stone', count: 1 })
  assert.deepStrictEqual(nether.walked, [])
})

test('"tu jest kopalnia" remembers where the owner stands, across restarts; "zapomnij" forgets', async () => {
  const file = placesFile()
  const said = []
  const bot = {
    game: { dimension: 'minecraft:overworld' },
    entity: { position: new Vec3(0, 64, 0) },
    players: { Owner: { entity: { position: new Vec3(100.7, 40, -0.3) } } },
    entities: {}
  }
  const ctx = { bot, owner: 'Owner', places: new Places(file), say: (...args) => said.push(args) }
  await new SetMine(ctx).run()
  assert.deepStrictEqual(new Places(file).get('mine'), { position: new Vec3(100, 40, -1), dimension: 'overworld' })
  assert.strictEqual(said[0][0], 'mineSet')

  await new SetMine(ctx, { clear: true }).run()
  assert.strictEqual(new Places(file).get('mine'), null)
})

test('the mine commands', () => {
  for (const text of ['Tu jest kopalnia.', 'Ustaw wejście do kopalni tutaj', 'Wejście do kopalni jest tutaj.']) {
    assert.deepStrictEqual(parseCommand(text), { action: ACTIONS.SET_MINE, params: {} }, text)
  }
  assert.deepStrictEqual(parseCommand('Zapomnij kopalnię'), { action: ACTIONS.SET_MINE, params: { clear: true } })
  assert.strictEqual(parseCommand('wykop żelazo w kopalni').action, ACTIONS.COLLECT)
  assert.strictEqual(parseCommand('nie, tu nie ma kopalni'), null)
})

test('with a mine shown, iron right by the bot is mined where it is; the rest comes from the mine', async () => {
  const places = new Places(placesFile())
  places.set('mine', MINE, 'overworld')
  const { bot, mined, walked } = stoneBot()
  bot.inventory.items().push({ name: 'iron_pickaxe', count: 1 }, { name: 'torch', count: 16 })
  const ore = (x, y) => Object.assign(Block.fromProperties('iron_ore', {}, 0), { position: new Vec3(x, y, 0) })
  const world = [ore(2, 61), ore(3, 61), ore(101, 30)] // two beside the bot (at 0 64 0), one in the mine
  bot.blockAt = pos => world.find(b => b.position.equals(pos)) ?? Object.assign(Block.fromProperties('air', {}, 0), { position: pos })
  bot.findBlocks = ({ matching, maxDistance, point }) => {
    const from = point ?? bot.entity.position
    return world.filter(b => matching.includes(b.type) && b.position.distanceTo(from) <= maxDistance)
      .map(b => b.position).sort((a, b) => a.distanceTo(from) - b.distanceTo(from))
  }
  bot.collectBlock.collect = async target => {
    world.splice(world.findIndex(b => b.position.equals(target.position)), 1)
    mined.push(target.position.x)
    bot.entity.position = target.position.clone()
    bot.inventory.items().push({ name: 'raw_iron', count: 1 })
  }
  const said = await collect(bot, places, { resource: 'iron', count: 3 })
  // the ore in the mine lies 31 below: it digs down towards it in stretches, never via the entrance
  assert.ok(!walked.some(([x, y, z]) => x === MINE.x && y === MINE.y && z === MINE.z), 'no walk to the mine first')
  assert.deepStrictEqual(mined, [2, 3, 101])
  assert.ok(!said.includes('goingToMine'))
  assert.strictEqual(said.at(-1), 'collected')
})
