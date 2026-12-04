const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { Follow } = require('../src/behaviors/follow')
const { PortalPairs } = require('../src/memory/portalMemory')

function fakeBot () {
  const bot = new EventEmitter()
  Object.assign(bot, {
    entity: { position: new Vec3(0, 64, 0) },
    players: {},
    game: { dimension: 'minecraft:overworld' },
    pathfinder: { setGoal () {} },
    chat () {}
  })
  return bot
}

const settle = () => new Promise(resolve => setImmediate(resolve))

// Runs one locate round, as if LOCATE_EVERY_MS had passed since the last one.
async function locateAgain (follow) {
  follow.lastLocate = 0
  follow.update()
  await settle()
}

test('an owner who logged off is reported once, not on every locate', async () => {
  const bot = fakeBot()
  const said = []
  const follow = new Follow({ bot, owner: 'Owner', say: key => said.push(key) })

  follow.start()
  await settle()
  await locateAgain(follow)
  await locateAgain(follow)
  assert.deepStrictEqual(said, ['cantSeeYou'])
})

test('losing the owner again after seeing them is reported again', async () => {
  const bot = fakeBot()
  const said = []
  const follow = new Follow({ bot, owner: 'Owner', say: key => said.push(key) })

  follow.start()
  await settle()
  bot.players.Owner = { entity: { id: 1, position: new Vec3(2, 64, 0) } }
  follow.update()
  delete bot.players.Owner
  follow.update()
  await settle()
  assert.deepStrictEqual(said, ['cantSeeYou', 'cantSeeYou'])
})

// The owner stood by a portal at (10, 64, 0), then the server says they are in the Nether.
function portalBot () {
  const bot = fakeBot()
  const goals = []
  const searches = []
  // A walk (goto) lasts until another goal replaces it, as in pathfinder; the whole way is found at once.
  let walking = null
  const endWalk = () => { walking?.(new Error('goal changed')); walking = null }
  bot.pathfinder.setGoal = goal => { endWalk(); goals.push(goal) }
  bot.pathfinder.goto = goal => {
    endWalk()
    goals.push(goal)
    return new Promise((resolve, reject) => { walking = reject })
  }
  bot.pathfinder.movements = {}
  bot.pathfinder.getPathFromTo = function * (movements, start, goal) {
    yield { result: { status: 'success', path: [goal], time: 0, visitedNodes: 1 } }
  }
  bot.chat = message => {
    const owner = 'Owner has the following entity data: '
    if (message.endsWith('Pos')) bot.emit('messagestr', owner + '[80.5d, 70.0d, 4.5d]')
    else bot.emit('messagestr', owner + '"minecraft:the_nether"')
  }
  bot.findBlock = options => {
    searches.push(options)
    return options.point ? { position: new Vec3(11, 64, 0) } : null
  }
  bot.registry = { blocksByName: { nether_portal: { id: 99 } } }
  return { bot, goals, searches }
}

test('an owner who went through a portal is followed into it', async () => {
  const { bot, goals, searches } = portalBot()
  const said = []
  const companion = { enterPortals: false }
  const follow = new Follow({ bot, owner: 'Owner', say: key => said.push(key), movements: { companion } })

  bot.players.Owner = { entity: { id: 1, position: new Vec3(10, 64, 0) } }
  follow.start()
  bot.players.Owner = {} // still online, out of sight
  follow.update()
  await settle()

  assert.deepStrictEqual(searches[0].point, new Vec3(10, 64, 0), 'looks by where the owner vanished')
  const goal = goals.at(-1)
  assert.deepStrictEqual([goal.x, goal.y, goal.z], [11, 64, 0], 'stands in the portal block')
  assert.strictEqual(companion.enterPortals, true)
  assert.deepStrictEqual(said, ['throughPortal'])

  await locateAgain(follow)
  assert.strictEqual(goals.at(-1), goal, 'keeps standing there while the portal works')

  bot.game.dimension = 'minecraft:the_nether'
  bot.entity.position = new Vec3(78, 70, 4) // moved through by the server
  bot.players.Owner = { entity: { id: 1, position: new Vec3(81, 70, 4) } }
  follow.update()
  assert.strictEqual(goals.at(-1).constructor.name, 'GoalFollow', 'follows the owner on the other side')
  assert.strictEqual(companion.enterPortals, false)
})

// The owner out of sight in the same world, at `where` (a Vec3 the test may move).
function locatedOwnerBot (where) {
  const { bot, goals } = portalBot()
  bot.chat = message => {
    const owner = 'Owner has the following entity data: '
    if (message.endsWith('Pos')) bot.emit('messagestr', owner + `[${where.x}d, ${where.y}d, ${where.z}d]`)
    else bot.emit('messagestr', owner + '"minecraft:overworld"')
  }
  bot.blockAt = () => ({ name: 'stone' })
  bot.players.Owner = {}
  return { bot, goals }
}

test('an owner out of sight is walked to once, not re-planned on every locate', async () => {
  const where = new Vec3(40, 70, 0)
  const { bot, goals } = locatedOwnerBot(where)
  const said = []
  const follow = new Follow({ bot, owner: 'Owner', say: key => said.push(key) })

  follow.start()
  await settle()
  await settle()
  const walks = goals.length
  assert.ok(walks > 0, 'it walks')

  where.x += 5 // the owner shuffles about: the walk goes on
  await locateAgain(follow)
  await locateAgain(follow)
  assert.strictEqual(goals.length, walks, 'no new goal: the path and any dig go on')
  assert.deepStrictEqual(said, ['walkingToYou'])

  where.x += 60 // far from where it walks: a new walk
  await locateAgain(follow)
  await settle()
  assert.ok(goals.length > walks)
  const goal = goals.at(-1)
  assert.deepStrictEqual([goal.x, goal.z], [105, 0])
})

test('an owner in sight but far is walked to once, and followed step by step only when near', async () => {
  const { bot, goals } = portalBot()
  bot.blockAt = () => ({ name: 'stone' })
  const said = []
  const follow = new Follow({ bot, owner: 'Owner', say: key => said.push(key) })
  const owner = { id: 1, position: new Vec3(120, 70, 0) }
  bot.players.Owner = { entity: owner }

  follow.start()
  await settle()
  const walks = goals.length
  assert.ok(walks > 0, 'it walks')
  assert.notStrictEqual(goals.at(-1).constructor.name, 'GoalFollow', 'not a goal that moves with the owner')

  owner.position = new Vec3(125, 70, 3) // the owner shuffles about: the walk and any dig go on
  follow.update()
  follow.update()
  await settle()
  assert.strictEqual(goals.length, walks)

  owner.position = new Vec3(170, 70, 0) // far from where it walks: a new walk
  follow.update()
  await settle()
  assert.ok(goals.length > walks)
  assert.deepStrictEqual([goals.at(-1).x, goals.at(-1).z], [170, 0])

  bot.entity.position = new Vec3(158, 70, 0) // got close
  follow.update()
  assert.strictEqual(goals.at(-1).constructor.name, 'GoalFollow')
  const following = goals.length

  owner.position = new Vec3(178, 70, 0) // 20 blocks: still followed, no switching back and forth
  follow.update()
  assert.strictEqual(goals.length, following)
  assert.deepStrictEqual(said, [], 'nothing to say while it sees the owner')
})

test('a walk to a far owner goes on when they drop out of sight', async () => {
  const where = new Vec3(120, 70, 0)
  const { bot, goals } = locatedOwnerBot(where)
  const follow = new Follow({ bot, owner: 'Owner', say: () => {} })
  bot.players.Owner = { entity: { id: 1, position: where.clone() } }

  follow.start()
  await settle()
  const walks = goals.length
  bot.players.Owner = {}
  await locateAgain(follow)
  await settle()
  assert.strictEqual(goals.length, walks, 'the same walk, not stopped and planned again')
  assert.notStrictEqual(goals.at(-1), null)
})

test('with no portal in sight it walks to the nearest one it went through before', async () => {
  const { bot, goals } = portalBot()
  bot.findBlock = () => null
  const portals = new PortalPairs(null)
  portals.add({ dimension: 'overworld', position: new Vec3(300, 64, 0) }, { dimension: 'the_nether', position: new Vec3(37, 64, 0) })
  portals.add({ dimension: 'overworld', position: new Vec3(-90, 70, 20) }, { dimension: 'the_nether', position: new Vec3(-11, 70, 2) })
  const said = []
  const follow = new Follow({ bot, owner: 'Owner', say: (key, at) => said.push([key, at]), portals })
  bot.players.Owner = {}

  follow.start()
  await settle()
  const goal = goals.at(-1)
  assert.deepStrictEqual([goal.x, goal.y, goal.z], [-90, 70, 20])
  assert.deepStrictEqual(said, [['toRememberedPortal', new Vec3(-90, 70, 20)]])

  // there, the portal is gone: forgotten, and the other one is tried
  bot.blockAt = () => ({ name: 'air' })
  await locateAgain(follow)
  assert.deepStrictEqual([goals.at(-1).x, goals.at(-1).z], [300, 0])
  assert.strictEqual(portals.pairs.length, 1)
})

test('with no portal nearby it says the owner is out of reach', async () => {
  const { bot, goals } = portalBot()
  bot.findBlock = () => null
  const said = []
  const follow = new Follow({ bot, owner: 'Owner', say: key => said.push(key) })
  bot.players.Owner = {}

  follow.start()
  await settle()
  assert.strictEqual(goals.at(-1), null)
  assert.deepStrictEqual(said, ['otherDimension'])
})

test('a portal it gets no closer to: planned again once, then given up until the owner comes', async () => {
  const { bot, goals } = portalBot()
  const said = []
  const companion = { enterPortals: false }
  const follow = new Follow({ bot, owner: 'Owner', say: (key, at) => said.push(at ? [key, at] : key), movements: { companion } })
  bot.players.Owner = { entity: { id: 1, position: new Vec3(10, 64, 0) } }
  follow.start()
  bot.players.Owner = {}
  follow.update()
  await settle()
  const walks = goals.length

  follow.portal.bestAt = 0 // half a minute, not a block closer
  await locateAgain(follow)
  assert.strictEqual(goals.length, walks + 2, 'the path is planned again')
  assert.deepStrictEqual([goals.at(-1).x, goals.at(-1).z], [11, 0])

  follow.portal.bestAt = 0
  await locateAgain(follow)
  assert.strictEqual(goals.at(-1), null)
  assert.strictEqual(companion.enterPortals, false)
  assert.deepStrictEqual(said.at(-1), ['cantReachPortalToYou', new Vec3(11, 64, 0)])

  await locateAgain(follow)
  assert.strictEqual(goals.at(-1), null, 'waits for the owner instead of trying again')

  bot.players.Owner = { entity: { id: 1, position: new Vec3(3, 64, 0) } }
  follow.update()
  assert.strictEqual(follow.portal.unreachable, null)
  assert.strictEqual(goals.at(-1).constructor.name, 'GoalFollow')
})
