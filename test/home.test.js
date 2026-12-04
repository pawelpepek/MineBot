const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { goals } = require('mineflayer-pathfinder')
const { SetHome } = require('../src/behaviors/setHome')
const { GoHome } = require('../src/behaviors/goHome')
const { LeadHome } = require('../src/behaviors/leadHome')
const { TaskManager } = require('../src/tasks/taskManager')
const { Places } = require('../src/memory/places')
const { parseCommand, paramsFor } = require('../src/commands/chatParser')
const { ACTIONS } = require('../src/actions')

const HOME = new Vec3(100, 64, 0)
const settle = () => new Promise(resolve => setImmediate(resolve))

function placesFile () {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'minebot-places-')), 'places.json')
}

function placesWithHome (dimension = 'overworld') {
  const places = new Places(placesFile())
  places.set('home', HOME, dimension)
  return places
}

// A bot at the origin; the owner can be put anywhere along the x axis.
function fakeBot () {
  const bot = new EventEmitter()
  const goalsSet = []
  Object.assign(bot, {
    goalsSet,
    entity: { position: new Vec3(0, 64, 0) },
    players: {},
    entities: {},
    game: { dimension: 'minecraft:overworld' },
    inventory: { items: () => [], slots: [] },
    getEquipmentDestSlot: () => 0,
    registry: { foodsByName: {} },
    health: 20,
    food: 20,
    isSleeping: false,
    pathfinder: { setGoal: goal => goalsSet.push(goal), goto: async () => {} },
    chat () {}
  })
  return bot
}

function ownerAt (bot, x) {
  bot.players.Owner = { entity: { id: 1, position: new Vec3(x, 64, 0) } }
}

function leadSetup (places = placesWithHome()) {
  const bot = fakeBot()
  const said = []
  const lead = new LeadHome({ bot, owner: 'Owner', places, say: key => said.push(key) })
  return { bot, said, lead }
}

const lastGoal = bot => bot.goalsSet[bot.goalsSet.length - 1]

test('the home commands', () => {
  for (const text of ['Tu jest dom.', 'Ustaw dom tutaj', 'Dom jest tutaj', 'zapamiętaj dom']) {
    assert.deepStrictEqual(parseCommand(text), { action: ACTIONS.SET_HOME, params: {} }, text)
  }
  assert.deepStrictEqual(parseCommand('Zapomnij dom'), { action: ACTIONS.SET_HOME, params: { clear: true } })
  for (const text of ['Wróć do domu', 'wracaj do domu', 'idź do domu', 'chodź do domu']) {
    assert.deepStrictEqual(parseCommand(text), { action: ACTIONS.GO_HOME, params: {} }, text)
  }
  for (const text of ['Prowadź do domu', 'prowadź mnie do domu', 'zaprowadź mnie do domu', 'poprowadź do domu']) {
    assert.deepStrictEqual(parseCommand(text), { action: ACTIONS.LEAD_HOME, params: {} }, text)
  }
})

test('the home commands leave the other commands alone', () => {
  assert.strictEqual(parseCommand('wróć do mnie').action, ACTIONS.COME_HERE)
  assert.strictEqual(parseCommand('wróć po rzeczy').action, ACTIONS.RECOVER_ITEMS)
  assert.strictEqual(parseCommand('chodź').action, ACTIONS.FOLLOW)
  assert.strictEqual(parseCommand('tu jest kopalnia').action, ACTIONS.SET_MINE)
  assert.strictEqual(parseCommand('nie idź do domu'), null)
  assert.strictEqual(parseCommand('wracam do domu'), null)
  assert.strictEqual(parseCommand('domyślam się'), null)
})

test('Basal parameters: only "zapomnij dom" clears', () => {
  assert.deepStrictEqual(paramsFor(ACTIONS.SET_HOME, 'zapomnij dom'), { clear: true })
  assert.deepStrictEqual(paramsFor(ACTIONS.SET_HOME, 'tu jest dom'), {})
})

test('"tu jest dom" remembers where the owner stands, across restarts; "zapomnij" forgets', async () => {
  const file = placesFile()
  const said = []
  const bot = {
    game: { dimension: 'minecraft:overworld' },
    entity: { position: new Vec3(0, 64, 0) },
    players: { Owner: { entity: { position: new Vec3(100.7, 64, -0.3) } } },
    entities: {}
  }
  const ctx = { bot, owner: 'Owner', places: new Places(file), say: (...args) => said.push(args) }
  await new SetHome(ctx).run()
  assert.deepStrictEqual(new Places(file).get('home'), { position: new Vec3(100, 64, -1), dimension: 'overworld' })
  assert.strictEqual(said[0][0], 'homeSet')
  assert.strictEqual(new Places(file).get('mine'), null, 'home and mine are separate places')

  await new SetHome(ctx, { clear: true }).run()
  assert.strictEqual(new Places(file).get('home'), null)
  assert.strictEqual(said[1][0], 'homeForgotten')
})

test('going home walks there and waits; with no home or in another dimension it says so', async () => {
  const bot = fakeBot()
  const walked = []
  bot.pathfinder.goto = async goal => walked.push(goal)
  const said = []
  const go = new GoHome({ bot, owner: 'Owner', places: placesWithHome(), say: key => said.push(key) })
  go.start()
  await settle()
  assert.deepStrictEqual(said, ['goingHome', 'atHome'])
  assert.ok(walked[0] instanceof goals.GoalNear)
  assert.strictEqual(go.staysAfter, true)
  assert.strictEqual(go.done, true)

  const none = []
  const noHome = new GoHome({ bot, owner: 'Owner', places: new Places(placesFile()), say: key => none.push(key) })
  noHome.start()
  await settle()
  assert.deepStrictEqual(none, ['noHome'])
  assert.strictEqual(noHome.staysAfter, false)

  const elsewhere = []
  new GoHome({ bot, owner: 'Owner', places: placesWithHome('the_nether'), say: key => elsewhere.push(key) }).start()
  await settle()
  assert.deepStrictEqual(elsewhere, ['homeElsewhere'])
})

test('a walk home that keeps failing is given up', async () => {
  const bot = fakeBot()
  let attempts = 0
  bot.pathfinder.goto = async () => { attempts++; throw new Error('No path') }
  const said = []
  const go = new GoHome({ bot, owner: 'Owner', places: placesWithHome(), say: key => said.push(key) })
  go.start()
  await settle()
  assert.strictEqual(attempts, 3)
  assert.deepStrictEqual(said, ['goingHome', 'cantReachHome'])
  assert.strictEqual(go.staysAfter, false)
})

test('after "wróć do domu" the base mode is STAY, after a failed walk it is not', async () => {
  const bot = fakeBot()
  const tasks = new TaskManager({ bot, owner: 'Owner', places: placesWithHome(), say () {} })
  tasks.handle([{ action: ACTIONS.GO_HOME, params: {} }])
  assert.strictEqual(tasks.running.constructor.name, 'GoHome')
  await settle()
  tasks.tick()
  assert.strictEqual(tasks.base, ACTIONS.STAY)
  assert.strictEqual(tasks.running.constructor.name, 'Stay')

  const failing = fakeBot()
  failing.pathfinder.goto = async () => { throw new Error('No path') }
  const other = new TaskManager({ bot: failing, owner: 'Owner', places: placesWithHome(), say () {} })
  other.handle([{ action: ACTIONS.GO_HOME, params: {} }])
  await settle()
  other.tick()
  assert.strictEqual(other.base, ACTIONS.FOLLOW)
})

test('leading home: walks with the owner close behind, waits when they fall back, catches up when far', () => {
  const { bot, said, lead } = leadSetup()
  ownerAt(bot, -4)
  lead.start()
  assert.deepStrictEqual(said, ['leadingHome'])
  assert.ok(lastGoal(bot) instanceof goals.GoalNear)
  assert.strictEqual(lastGoal(bot).x, 100)

  ownerAt(bot, -15) // 15 away
  lead.update()
  assert.strictEqual(lastGoal(bot), null, 'stops')
  assert.deepStrictEqual(said, ['leadingHome', 'waitingForYou'])

  ownerAt(bot, -8) // closer, but not close enough to trust yet
  lead.update()
  assert.strictEqual(lastGoal(bot), null)
  assert.strictEqual(said.length, 2, 'it does not repeat itself')

  ownerAt(bot, -5)
  lead.update()
  assert.ok(lastGoal(bot) instanceof goals.GoalNear, 'sets off again')

  ownerAt(bot, -40) // lost in the distance
  lead.update()
  assert.ok(lastGoal(bot) instanceof goals.GoalFollow, 'comes back to the owner')
  assert.strictEqual(said.at(-1), 'walkingToYou')

  ownerAt(bot, -15) // still not close
  lead.update()
  assert.ok(lastGoal(bot) instanceof goals.GoalFollow)
  ownerAt(bot, -5)
  lead.update()
  assert.ok(lastGoal(bot) instanceof goals.GoalNear, 'leads on once they are close')
})

test('leading home: an owner out of sight is looked for, once', async () => {
  const { bot, said, lead } = leadSetup()
  ownerAt(bot, -4)
  lead.start()
  delete bot.players.Owner
  lead.update()
  await settle()
  lead.lastLocate = 0
  lead.update()
  await settle()
  assert.strictEqual(lastGoal(bot), null)
  assert.deepStrictEqual(said, ['leadingHome', 'cantSeeYou'])

  ownerAt(bot, -4) // back in sight
  lead.update()
  assert.ok(lastGoal(bot) instanceof goals.GoalNear)
})

test('leading home: finishes at the door, or gives up when there is no path', () => {
  const { bot, said, lead } = leadSetup()
  ownerAt(bot, 95)
  bot.entity.position = new Vec3(98, 64, 0)
  lead.start()
  lead.update()
  assert.strictEqual(lead.done, true)
  assert.strictEqual(said.at(-1), 'homeReached')
  lead.stop()
  assert.strictEqual(bot.listenerCount('path_update'), 0)

  const blocked = leadSetup()
  ownerAt(blocked.bot, -4)
  blocked.lead.start()
  blocked.bot.emit('path_update', { status: 'noPath' })
  assert.strictEqual(blocked.lead.done, true)
  assert.strictEqual(blocked.said.at(-1), 'cantReachHome')
})

test('leading home without a home says so and finishes', () => {
  const { said, lead } = leadSetup(new Places(placesFile()))
  lead.start()
  assert.deepStrictEqual(said, ['noHome'])
  assert.strictEqual(lead.done, true)
})

test('homes have numbers: "tu jest dom 2", "wróć do drugiego domu"; home 1 has none', () => {
  assert.deepStrictEqual(parseCommand('tu jest dom 2'), { action: ACTIONS.SET_HOME, params: { home: 2 } })
  assert.deepStrictEqual(parseCommand('tu jest drugi dom'), { action: ACTIONS.SET_HOME, params: { home: 2 } })
  assert.deepStrictEqual(parseCommand('ustaw dom numer trzy tutaj'), { action: ACTIONS.SET_HOME, params: { home: 3 } })
  assert.deepStrictEqual(parseCommand('zapomnij dom 2'), { action: ACTIONS.SET_HOME, params: { clear: true, home: 2 } })
  assert.deepStrictEqual(parseCommand('wróć do domu 2'), { action: ACTIONS.GO_HOME, params: { home: 2 } })
  assert.deepStrictEqual(parseCommand('wróć do drugiego domu'), { action: ACTIONS.GO_HOME, params: { home: 2 } })
  assert.deepStrictEqual(parseCommand('prowadź mnie do domu numer 3'), { action: ACTIONS.LEAD_HOME, params: { home: 3 } })
  assert.deepStrictEqual(parseCommand('tu jest dom pierwszy'), { action: ACTIONS.SET_HOME, params: {} })
  assert.deepStrictEqual(parseCommand('wróć do domu'), { action: ACTIONS.GO_HOME, params: {} })
  assert.deepStrictEqual(paramsFor(ACTIONS.GO_HOME, 'leć do domu drugiego'), { home: 2 })
})

test('home 2 is kept apart from home 1, and walked to by its number', async () => {
  const file = placesFile()
  const said = []
  const bot = {
    game: { dimension: 'minecraft:overworld' },
    entity: { position: new Vec3(0, 64, 0) },
    players: { Owner: { entity: { position: new Vec3(50.5, 70, 8.5) } } },
    entities: {}
  }
  const places = new Places(file)
  await new SetHome({ bot, owner: 'Owner', places, say: (...args) => said.push(args) }, { home: 2 }).run()
  assert.deepStrictEqual(new Places(file).get('home2'), { position: new Vec3(50, 70, 8), dimension: 'overworld' })
  assert.strictEqual(new Places(file).get('home'), null)
  assert.deepStrictEqual(said[0].slice(0, 1).concat(said[0].slice(2)), ['homeSet', 2])

  const walker = fakeBot()
  const walked = []
  walker.pathfinder.goto = async goal => walked.push(goal)
  const heard = []
  const go = new GoHome({ bot: walker, owner: 'Owner', places: new Places(file), say: (...args) => heard.push(args) }, { home: 2 })
  go.start()
  await settle()
  assert.deepStrictEqual(heard, [['goingHome', 2], ['atHome', 2]])
  assert.strictEqual(walked[0].x, 50)
  assert.strictEqual(go.homeKey, 'home2')

  const missing = []
  const noHome = new GoHome({ bot: walker, owner: 'Owner', places: new Places(file), say: (...args) => missing.push(args) }, { home: 3 })
  noHome.start()
  await settle()
  assert.deepStrictEqual(missing, [['noHome', 3]])
})
