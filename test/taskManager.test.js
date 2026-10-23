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

test('the sleep task itself does not wake the bot', () => {
  const bot = fakeBot()
  const tasks = new TaskManager({ bot, owner: 'Owner', say () {} })
  bot.isSleeping = true
  bot.findBlock = () => null

  tasks.handle([{ action: ACTIONS.SLEEP, params: {} }])
  assert.strictEqual(bot.wakeCalls, 0)
  assert.strictEqual(tasks.running.constructor.name, 'UseBed')
})
