const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { TaskManager } = require('../src/tasks/taskManager')
const { ACTIONS } = require('../src/actions')

// Just enough of a mineflayer bot for the task manager: nobody around, empty inventory.
function fakeBot () {
  const bot = new EventEmitter()
  Object.assign(bot, {
    entity: { position: new Vec3(0, 64, 0) },
    health: 20,
    food: 20,
    isSleeping: false,
    wakeCalls: 0,
    players: {},
    entities: {},
    world: { raycast: () => null }, // open ground: everything in sight
    inventory: { items: () => [], slots: [] },
    getEquipmentDestSlot: () => 0,
    registry: { foodsByName: {} },
    pathfinder: { setGoal () {}, setMovements () {}, goto: () => new Promise(() => {}) },
    pvp: {
      target: undefined,
      attack (target) { this.target = target },
      forceStop () { this.target = undefined }
    },
    wake () {
      this.wakeCalls++
      return Promise.resolve()
    },
    chat () {}
  })
  return bot
}

// A sword in the inventory and an iron chestplate on: ready to pick fights (src/tasks/selector.js).
function arm (bot) {
  const slots = { head: 5, torso: 6, legs: 7, feet: 8 }
  bot.inventory.items = () => [{ name: 'iron_sword', count: 1 }]
  bot.inventory.slots[slots.torso] = { name: 'iron_chestplate', count: 1 }
  bot.getEquipmentDestSlot = slot => slots[slot] ?? 45
}

test('a command given while sleeping waits until the bot is out of bed', () => {
  const bot = fakeBot()
  const said = []
  const tasks = new TaskManager({ bot, owner: 'Owner', say: key => said.push(key) })
  bot.isSleeping = true

  tasks.handle([{ action: ACTIONS.COME_HERE, params: {} }])
  assert.strictEqual(bot.wakeCalls, 1)
  assert.strictEqual(tasks.running, null)

  bot.isSleeping = false
  tasks.tick()
  assert.strictEqual(tasks.running.constructor.name, 'ComeHere')
})

test('a fight that ends on its own releases the pvp target and its listener', () => {
  const bot = fakeBot()
  arm(bot)
  const zombie = { id: 7, name: 'zombie', type: 'hostile', isValid: true, position: new Vec3(3, 64, 0) }
  bot.entities[zombie.id] = zombie
  const tasks = new TaskManager({ bot, owner: 'Owner', say () {} })

  tasks.tick() // the defend reflex picks the zombie
  assert.strictEqual(bot.pvp.target, zombie)
  assert.strictEqual(bot.listenerCount('stoppedAttacking'), 1)

  zombie.position = new Vec3(30, 64, 0) // ran past the chase limit
  tasks.tick()
  assert.strictEqual(bot.pvp.target, undefined)
  assert.strictEqual(bot.listenerCount('stoppedAttacking'), 0)
})

test('a command waiting behind a fight is acknowledged at once', () => {
  // in game: "Wróć do domu" during a fight with a phantom, no word for 26 s, said three times (Nov 2)
  const bot = fakeBot()
  arm(bot)
  const zombie = { id: 7, name: 'zombie', type: 'hostile', isValid: true, position: new Vec3(3, 64, 0) }
  bot.entities[zombie.id] = zombie
  const said = []
  const tasks = new TaskManager({ bot, owner: 'Owner', say: (key, ...args) => said.push([key, ...args]) })
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'DEFEND')
  said.length = 0 // the warning about the zombie
  tasks.handle([{ action: ACTIONS.COME_HERE, params: {} }])
  assert.strictEqual(tasks.selection.kind, 'DEFEND', 'the fight goes on')
  assert.strictEqual(said.length, 1)
  assert.strictEqual(said[0][0], 'status')
  assert.match(said[0][1], /^Walczę z potworem: .+ Potem dalej: idę do ciebie\.$/)
  tasks.stop()

  const calm = new TaskManager({ bot: fakeBot(), owner: 'Owner', say: (...args) => said.push(args) })
  said.length = 0
  calm.handle([{ action: ACTIONS.STAY, params: {} }, { action: ACTIONS.COME_HERE, params: {} }])
  assert.deepStrictEqual(said.map(([key]) => key), ['staying'], 'a task that starts right away speaks for itself')
  calm.stop()
})

test('a picked-up item releases the playerCollect listener', () => {
  const bot = fakeBot()
  const item = { id: 9, name: 'item', isValid: true, position: new Vec3(2, 64, 0) }
  bot.entities[item.id] = item
  const tasks = new TaskManager({ bot, owner: 'Owner', say () {} })

  tasks.handle([{ action: ACTIONS.PICK_UP, params: { entityId: item.id } }])
  assert.strictEqual(bot.listenerCount('playerCollect'), 1)

  bot.emit('playerCollect', bot.entity, item)
  tasks.tick()
  assert.strictEqual(bot.listenerCount('playerCollect'), 0)
})

test('the sleep task itself does not wake the bot', () => {
  const bot = fakeBot()
  const tasks = new TaskManager({ bot, owner: 'Owner', say () {} })
  bot.isSleeping = true
  bot.findBlock = () => null

  tasks.handle([{ action: ACTIONS.SLEEP, params: {} }])
  assert.strictEqual(bot.wakeCalls, 0)
  assert.strictEqual(tasks.running.constructor.name, 'UseBed')
})

test('"co robisz?" answers without interrupting the task', () => {
  const bot = fakeBot()
  bot.players = { Owner: { entity: { position: new Vec3(20, 64, 0) } } }
  const said = []
  const tasks = new TaskManager({ bot, owner: 'Owner', say: (key, ...args) => said.push([key, ...args]) })
  tasks.handle([{ action: ACTIONS.COME_HERE, params: {} }])
  const running = tasks.running
  tasks.handle([{ action: ACTIONS.STATUS, params: {} }])
  assert.strictEqual(tasks.running, running, 'still the same behavior')
  assert.strictEqual(tasks.queue.head.action, ACTIONS.COME_HERE)
  assert.deepStrictEqual(said.at(-1), ['status', 'Idę do ciebie.'])
  tasks.stop()
})

test('"ile masz rudy?" is answered without dropping the task', () => {
  const bot = fakeBot()
  bot.players = { Owner: { entity: { position: new Vec3(20, 64, 0) } } }
  bot.chat = () => {}
  bot.registry = require('prismarine-registry')('1.21.11')
  bot.inventory.slots = []
  bot.getEquipmentDestSlot = () => 0
  const said = []
  const tasks = new TaskManager({ bot, owner: 'Owner', say: (key, ...args) => said.push([key, ...args]) })
  tasks.handle([{ action: ACTIONS.COME_HERE, params: {} }])
  const running = tasks.running
  tasks.handle([{ action: ACTIONS.REPORT_INVENTORY, params: { category: 'valuable' } }])
  assert.strictEqual(tasks.running, running, 'still the same behavior')
  assert.deepStrictEqual(tasks.queue.list.map(t => t.action), [ACTIONS.COME_HERE])
  assert.deepStrictEqual(said.at(-1), ['inventoryValuable', 0])
  tasks.stop()
})

test('"daj mi…" in the middle of a task is done first, then the task goes on', () => {
  const bot = fakeBot()
  bot.players = { Owner: { entity: { position: new Vec3(20, 64, 0) } } }
  const tasks = new TaskManager({ bot, owner: 'Owner', say () {} })
  tasks.handle([{ action: ACTIONS.COME_HERE, params: {} }])
  tasks.handle([{ action: ACTIONS.GIVE, params: { resource: 'iron' } }])
  tasks.handle([{ action: ACTIONS.GIVE, params: { resource: 'gold' } }])
  assert.deepStrictEqual(tasks.queue.list.map(t => [t.action, t.params.resource]),
    [[ACTIONS.GIVE, 'gold'], [ACTIONS.COME_HERE, undefined]], 'a second "daj mi" replaces the first, not the task')
  tasks.handle([{ action: ACTIONS.FOLLOW, params: {} }])
  assert.deepStrictEqual(tasks.queue.list, [], 'other commands still replace it')
  tasks.stop()
})

test('a creeper is run from, even by an armed bot, and "atakuj creepera" is refused', () => {
  const bot = fakeBot()
  arm(bot)
  const creeper = { id: 8, name: 'creeper', type: 'hostile', isValid: true, position: new Vec3(5, 64, 0) }
  bot.entities[creeper.id] = creeper
  const said = []
  const tasks = new TaskManager({ bot, owner: 'Owner', movements: {}, say: key => said.push(key) })

  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'FLEE')
  assert.strictEqual(bot.pvp.target, undefined)

  creeper.position = new Vec3(12, 64, 0) // out of the creeper radius, not yet far enough
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'FLEE', 'keeps running until Flee is done')

  delete bot.entities[creeper.id]
  creeper.isValid = false
  tasks.handle([{ action: ACTIONS.ATTACK_NEAREST, params: { mob: 'creeper' } }])
  assert.ok(said.includes('wontAttackCreeper'))
  assert.strictEqual(bot.pvp.target, undefined)
})

test('from a creeper on the way it goes round, and waits only when that keeps failing, saying so once', () => {
  const bot = fakeBot()
  const said = []
  const tasks = new TaskManager({ bot, owner: 'Owner', movements: {}, say: key => said.push(key) })
  const creeper = { id: 8, name: 'creeper', type: 'hostile', isValid: true, position: new Vec3(7, 64, 0) }
  bot.entities[creeper.id] = creeper
  const runAway = () => {
    creeper.position = new Vec3(7, 64, 0)
    tasks.tick()
    assert.strictEqual(tasks.selection.kind, 'FLEE')
    creeper.position = new Vec3(17, 64, 0) // far enough: Flee is done
    tasks.tick()
  }

  runAway()
  assert.strictEqual(tasks.selection.kind, 'FOLLOW', 'the first time it goes back to following')
  for (let way = 0; way < 2; way++) {
    runAway()
    assert.strictEqual(tasks.selection.kind, 'FOLLOW', 'then it tries to go round')
  }
  runAway()
  assert.strictEqual(tasks.selection.kind, 'WAIT', 'caught up with every time: it waits')
  assert.match(tasks.describe(), /^Czekam, aż creeper/)
  runAway() // the creeper comes closer while it waits
  assert.strictEqual(tasks.selection.kind, 'WAIT')
  assert.deepStrictEqual(said.filter(key => ['fleeing', 'goingAround', 'creeperInTheWay'].includes(key)), ['fleeing', 'goingAround', 'creeperInTheWay'])

  creeper.position = new Vec3(30, 64, 0) // wandered off
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'FOLLOW')
  tasks.stop()
})

test('"chodź za mną" takes it past a creeper; it runs only from one right next to it', () => {
  const bot = fakeBot()
  const tasks = new TaskManager({ bot, owner: 'Owner', movements: {}, say () {} })
  const creeper = { id: 8, name: 'creeper', type: 'hostile', isValid: true, position: new Vec3(7, 64, 0) }
  bot.entities[creeper.id] = creeper
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'FLEE')

  tasks.handle([{ action: ACTIONS.FOLLOW, params: {} }]) // stops running away at once
  assert.strictEqual(tasks.selection.kind, 'FOLLOW')
  creeper.position = new Vec3(3, 64, 0)
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'FLEE', 'about to blow up')

  bot.health = 8 // hurt: it runs from the creeper even though it was called
  creeper.position = new Vec3(7, 64, 0)
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'FLEE')
  tasks.handle([{ action: ACTIONS.FOLLOW, params: {} }])
  assert.strictEqual(tasks.selection.kind, 'FLEE', 'a new call does not stop it running either')
  bot.health = 20

  tasks.handle([{ action: ACTIONS.STAY, params: {} }]) // any other order: afraid again
  creeper.position = new Vec3(30, 64, 0)
  tasks.tick()
  creeper.position = new Vec3(7, 64, 0)
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'FLEE')
  tasks.stop()
})

test('a creeper behind the rock is left alone until it is right there', () => {
  const bot = fakeBot()
  bot.world.raycast = () => ({ name: 'stone' })
  const tasks = new TaskManager({ bot, owner: 'Owner', movements: {}, say () {} })
  const creeper = { id: 8, name: 'creeper', type: 'hostile', isValid: true, height: 1.7, position: new Vec3(7, 64, 0) }
  bot.entities[creeper.id] = creeper
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'FOLLOW')

  creeper.position = new Vec3(3, 64, 0)
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'FLEE')
  tasks.stop()
})

test('shut in at home, it lets the mobs outside be; one that gets in, or hits it, is dealt with', () => {
  // in game it kept shouting "Uciekam, bo zombie jest za blisko" in the house and ran out (Nov 22)
  const bot = fakeBot()
  arm(bot)
  bot.entity.position = new Vec3(0.5, 64, 0.5)
  bot.game = { dimension: 'minecraft:overworld' }
  // a room x, z -1..1, y 64..65; everything round it is wall
  const room = cell => Math.abs(cell.x) <= 1 && Math.abs(cell.z) <= 1 && (cell.y === 64 || cell.y === 65)
  // .floored() as mineflayer's bot.blockAt does: a plain { x, y, z } crashed the bot (Nov 22)
  bot.blockAt = cell => room(cell.floored()) ? { name: 'air', boundingBox: 'empty' } : { name: 'oak_planks', boundingBox: 'block' }
  bot.world.raycast = () => ({ name: 'oak_planks' })
  const places = { all: () => [{ name: 'home', position: new Vec3(0, 64, 0), dimension: 'overworld' }], get: () => null }
  const tasks = new TaskManager({ bot, owner: 'Owner', movements: {}, places, say () {} })
  const zombie = { id: 7, name: 'zombie', type: 'hostile', isValid: true, position: new Vec3(3.5, 64, 0.5) }
  const creeper = { id: 8, name: 'creeper', type: 'hostile', isValid: true, height: 1.7, position: new Vec3(0.5, 64, 3.5) }
  bot.entities[zombie.id] = zombie
  bot.entities[creeper.id] = creeper
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'FOLLOW', 'behind the wall, 3 blocks off')

  bot.emit('entityHurt', bot.entity, zombie) // it hit the bot after all (through a gap the bot doesn't know of)
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'DEFEND')
  tasks.stop()

  const later = new TaskManager({ bot, owner: 'Owner', movements: {}, places, say () {} })
  zombie.position = new Vec3(-0.5, 64, -0.5) // in the room
  later.tick()
  assert.strictEqual(later.selection.kind, 'DEFEND')
  later.stop()
})

test("the shadow Basal hears the task, not the rules' flight from a creeper", () => {
  const bot = fakeBot()
  const tasks = new TaskManager({ bot, owner: 'Owner', movements: {}, say () {} })
  tasks.handle([{ action: ACTIONS.COME_HERE, params: {} }])
  bot.entities[8] = { id: 8, name: 'creeper', type: 'hostile', isValid: true, position: new Vec3(3, 64, 0) }
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'FLEE')
  assert.match(tasks.describe(), /^Uciekam/)
  assert.strictEqual(tasks.describeWork(), 'Idę do ciebie.')
  tasks.stop()
  assert.strictEqual(new TaskManager({ bot: fakeBot(), owner: 'Owner', say () {} }).describeWork(), 'Idę za tobą.')
})

test('home after "wróć do domu", it empties its pockets into the chest by the home', () => {
  const bot = fakeBot()
  const at = (x, dimension = 'overworld') => ({ position: new Vec3(x, 64, 0), dimension })
  const spots = { home: at(0), chest: at(5) }
  const tasks = new TaskManager({ bot, owner: 'Owner', say () {}, places: { get: name => spots[name] ?? null } })
  tasks.behaviors.forTask = task => ({ task, done: false, start () {}, stop () {} })

  tasks.handle([{ action: ACTIONS.GO_HOME, params: {} }])
  Object.assign(tasks.running, { arrivedHome: true, staysAfter: true, done: true })
  tasks.tick()
  assert.deepStrictEqual(tasks.queue.list.map(t => [t.action, t.params]), [[ACTIONS.STORE, { home: true }]])
  assert.strictEqual(tasks.base, ACTIONS.STAY)

  spots.chest = at(500) // a chest far from home: no detour
  tasks.queue.clear()
  tasks.handle([{ action: ACTIONS.GO_HOME, params: {} }])
  Object.assign(tasks.running, { arrivedHome: true, done: true })
  tasks.tick()
  assert.deepStrictEqual(tasks.queue.list, [])
})

test('a job that wants more done next has it queued in order; a new command drops it', () => {
  const bot = fakeBot()
  const tasks = new TaskManager({ bot, owner: 'Owner', say () {} })
  tasks.behaviors.forTask = task => ({ task, done: false, start () {}, stop () {} })

  tasks.handle([{ action: ACTIONS.SERVE_SMELTER, params: {} }])
  Object.assign(tasks.running, {
    done: true,
    followUps: [
      { action: ACTIONS.COLLECT, params: { resource: 'coal', count: 8 } },
      { action: ACTIONS.SERVE_SMELTER, params: { trip: true } }
    ]
  })
  tasks.tick()
  assert.deepStrictEqual(tasks.queue.list.map(t => [t.action, t.params]), [
    [ACTIONS.COLLECT, { resource: 'coal', count: 8 }], [ACTIONS.SERVE_SMELTER, { trip: true }]
  ])
  assert.strictEqual(tasks.running.task, tasks.queue.head)

  tasks.handle([{ action: ACTIONS.COME_HERE, params: {} }])
  assert.deepStrictEqual(tasks.queue.list.map(t => t.action), [ACTIONS.COME_HERE])
})

// A shield in the off-hand (slot 45), and just enough of mineflayer to raise it.
function giveShield (bot) {
  bot.getEquipmentDestSlot = slot => ({ head: 5, torso: 6, legs: 7, feet: 8 })[slot] ?? 45
  bot.inventory.slots[45] = { name: 'shield', count: 1, slot: 45 }
  Object.assign(bot, {
    usingHeldItem: false,
    lookAt: () => Promise.resolve(),
    activateItem (offHand) { this.usingHeldItem = offHand },
    deactivateItem () { this.usingHeldItem = false }
  })
}

test('with a shield it blocks a creeper where it stands, says so once, and never waits for it', () => {
  const bot = fakeBot()
  giveShield(bot)
  const said = []
  const tasks = new TaskManager({ bot, owner: 'Owner', movements: {}, say: key => said.push(key) })
  const creeper = { id: 8, name: 'creeper', type: 'hostile', isValid: true, position: new Vec3(7, 64, 0) }
  bot.entities[creeper.id] = creeper

  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'BLOCK')
  assert.match(tasks.describe(), /tarczą/)
  assert.strictEqual(bot.usingHeldItem, true, 'shield up')

  creeper.position = new Vec3(9, 64, 0) // out of the creeper radius, not out of the shield's
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'BLOCK', 'keeps the shield up until Block is done')

  for (let time = 0; time < 4; time++) { // the creeper keeps coming back: no waiting, no new shout
    creeper.position = new Vec3(20, 64, 0)
    tasks.tick()
    assert.notStrictEqual(tasks.selection.kind, 'BLOCK')
    assert.strictEqual(bot.usingHeldItem, false, 'shield down')
    creeper.position = new Vec3(7, 64, 0)
    tasks.tick()
    assert.strictEqual(tasks.selection.kind, 'BLOCK')
    assert.strictEqual(bot.usingHeldItem, true, 'shield up again')
  }
  assert.deepStrictEqual(said.filter(key => ['fleeing', 'shielding', 'goingAround', 'creeperInTheWay'].includes(key)), ['shielding'])

  bot.inventory.slots[45] = null // no shield: it runs
  creeper.position = new Vec3(20, 64, 0)
  tasks.tick()
  creeper.position = new Vec3(7, 64, 0)
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'FLEE')
  tasks.stop()
})

test('a creeper that never comes while it blocks is let be until it is right there', () => {
  const bot = fakeBot()
  giveShield(bot)
  const tasks = new TaskManager({ bot, owner: 'Owner', movements: {}, say () {} })
  const creeper = { id: 8, name: 'creeper', type: 'hostile', isValid: true, position: new Vec3(7, 64, 0) }
  bot.entities[creeper.id] = creeper
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'BLOCK')
  tasks.running.startedAt -= 60000 // it stood there a minute
  tasks.tick()
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'FOLLOW')
  creeper.position = new Vec3(3, 64, 0)
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'BLOCK', 'about to blow up')
  tasks.handle([{ action: ACTIONS.STAY, params: {} }]) // a new order: every creeper counts again from 8
  creeper.position = new Vec3(20, 64, 0)
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'STAY')
  creeper.position = new Vec3(7, 64, 0)
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'BLOCK')
  tasks.stop()
})

test('going round: paths avoid the creeper until it is far behind or a new order comes', () => {
  const bot = fakeBot()
  const avoided = []
  const movements = { companion: { avoid: entity => avoided.push(entity) }, mining: { avoid () {} } }
  const tasks = new TaskManager({ bot, owner: 'Owner', movements, say () {} })
  const creeper = { id: 8, name: 'creeper', type: 'hostile', isValid: true, position: new Vec3(7, 64, 0) }
  bot.entities[creeper.id] = creeper
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'FLEE')
  assert.deepStrictEqual(avoided, [creeper])
  creeper.position = new Vec3(60, 64, 0) // left far behind
  tasks.tick()
  assert.deepStrictEqual(avoided, [creeper, null])

  creeper.position = new Vec3(7, 64, 0)
  tasks.stopRunning()
  tasks.creepers.lastFlee = null
  tasks.tick()
  assert.strictEqual(avoided.at(-1), creeper)
  tasks.handle([{ action: ACTIONS.STAY, params: {} }])
  assert.strictEqual(avoided.at(-1), null, 'a new order starts afresh')
  tasks.stop()
})

test('the same job said again goes on with its progress; another count is taken, another job replaces it', () => {
  // Nov 20: "wykop cenne rudy" three times in 15 s started over each time, and no ore was mined.
  const bot = fakeBot()
  const said = []
  const tasks = new TaskManager({ bot, owner: 'Owner', say: (key, ...args) => said.push([key, ...args]) })
  tasks.behaviors.create = () => ({ start () {}, stop () {}, done: false }) // a job that takes a while
  tasks.handle([{ action: ACTIONS.COLLECT, params: { resource: null, count: null, ores: 'valuable' } }])
  const task = tasks.queue.head
  const running = tasks.running
  task.progress = 3

  tasks.handle([{ action: ACTIONS.COLLECT, params: { resource: null, count: 64, ores: 'valuable' } }])
  assert.strictEqual(tasks.queue.head, task, 'the same task')
  assert.strictEqual(tasks.running, running, 'not started over')
  assert.strictEqual(task.params.count, 64)
  assert.deepStrictEqual(said.at(-1), ['alreadyDoing', 'Szukam cennych rud, mam już 3 z 64.'])

  tasks.handle([{ action: ACTIONS.COLLECT, params: { resource: null, count: null, ores: 'valuable' } }])
  assert.strictEqual(task.params.count, 64, 'no count said: the count stays')

  tasks.handle([{ action: ACTIONS.COLLECT, params: { resource: 'iron', count: 4 } }])
  assert.notStrictEqual(tasks.queue.head, task)
  assert.strictEqual(tasks.queue.head.params.resource, 'iron')
  tasks.stop()
})

test("a plan's step is not taken for the player's own job", () => {
  const bot = fakeBot()
  const tasks = new TaskManager({ bot, owner: 'Owner', say () {} })
  tasks.behaviors.create = () => ({ start () {}, stop () {}, done: false })
  const step = { id: 99, action: ACTIONS.COLLECT, params: { resource: 'iron', count: 4 }, plan: 1 }
  tasks.queue.list = [step]
  tasks.handle([{ action: ACTIONS.COLLECT, params: { resource: 'iron', count: 4 } }])
  assert.notStrictEqual(tasks.queue.head, step)
  tasks.stop()
})

test('a skeleton shooting from beyond the threat radius is fought once it hits the bot', () => {
  // Nov 20: shot at from 12 blocks, the bot stood there and took it — a threat counts within 8
  const bot = fakeBot()
  arm(bot)
  const skeleton = { id: 9, name: 'skeleton', type: 'hostile', isValid: true, position: new Vec3(12, 64, 0) }
  bot.entities[skeleton.id] = skeleton
  const tasks = new TaskManager({ bot, owner: 'Owner', movements: {}, say () {} })

  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'FOLLOW', 'not yet: it may not even have seen the bot')
  bot.emit('entityHurt', bot.entity, skeleton)
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'DEFEND')
  assert.strictEqual(bot.pvp.target, skeleton)
  tasks.stop()
})

test('without a weapon it runs from a skeleton that hit it from afar; hits by others are not mobs to fight', () => {
  const bot = fakeBot()
  const skeleton = { id: 9, name: 'skeleton', type: 'hostile', isValid: true, position: new Vec3(12, 64, 0) }
  const owner = { id: 2, name: 'player', type: 'player', username: 'Owner', isValid: true, position: new Vec3(3, 64, 0) }
  bot.entities[skeleton.id] = skeleton
  bot.entities[owner.id] = owner
  const tasks = new TaskManager({ bot, owner: 'Owner', movements: {}, say () {} })

  bot.emit('entityHurt', bot.entity, owner) // the player hit it by mistake
  bot.emit('entityHurt', owner, skeleton) // the player was shot, not the bot
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'FOLLOW')
  bot.emit('entityHurt', bot.entity, skeleton)
  tasks.tick()
  assert.strictEqual(tasks.selection.kind, 'FLEE')
  tasks.stop()
})

test('whereMob counts a mob as the rules do: radius, sight, an owner it can help, a recent hit', () => {
  const bot = fakeBot()
  bot.world.raycast = (eyes, direction) => direction.x < 0 ? { name: 'stone' } : null // a wall on the -x side
  bot.players.Owner = { entity: { username: 'Owner', position: new Vec3(10, 64, 0) } }
  const tasks = new TaskManager({ bot, owner: 'Owner', say () {} })
  const mob = (id, name, x, z = 0) => (bot.entities[id] = { id, name, type: 'hostile', position: new Vec3(x, 64, z) })
  assert.strictEqual(tasks.whereMob(mob(1, 'zombie', 6)), 'bot')
  assert.strictEqual(tasks.whereMob(mob(2, 'zombie', -6)), null, 'behind the wall, out of sight')
  assert.strictEqual(tasks.whereMob(mob(3, 'zombie', -3)), 'bot', 'right next to it, wall or not')
  assert.strictEqual(tasks.whereMob(mob(4, 'zombie', 14)), 'owner', '4 blocks from the owner, 10 from the bot')
  assert.strictEqual(tasks.whereMob(mob(5, 'zombie', 0, 12)), null, '12 from the bot, 15.6 from the owner')
  assert.strictEqual(tasks.whereMob(mob(6, 'creeper', 7)), 'bot')
  assert.strictEqual(tasks.whereMob(mob(7, 'creeper', 0, 9)), null, 'a creeper counts within its own radius')
  assert.strictEqual(tasks.whereMob({ id: 8, name: 'cow', type: 'animal', position: new Vec3(2, 64, 0) }), null)
  const archer = mob(9, 'skeleton', 0, 12)
  tasks.attackers.noteHurt(bot, bot.entity, archer)
  assert.strictEqual(tasks.whereMob(archer), 'bot', 'it shot the bot from out of range')
  bot.players.Owner.entity.position = new Vec3(30, 64, 0)
  assert.strictEqual(tasks.whereMob(mob(10, 'zombie', 34)), null, 'the owner is too far to help')
})
