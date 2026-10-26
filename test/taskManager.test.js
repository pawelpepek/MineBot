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
    inventory: { items: () => [] },
    registry: { foodsByName: {} },
    pathfinder: { setGoal () {}, goto: () => new Promise(() => {}) },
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
  assert.strictEqual(tasks.queue[0].action, ACTIONS.COME_HERE)
  assert.deepStrictEqual(said.at(-1), ['status', 'Idę do ciebie.'])
  tasks.stop()
})
