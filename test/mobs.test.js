const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { parseMob, isHuntable } = require('../src/world/mobs')
const { parseCommand } = require('../src/commands/chatParser')
const { TaskManager } = require('../src/tasks/taskManager')
const { Attack } = require('../src/behaviors/attack')
const { ACTIONS } = require('../src/actions')

test('mobs named in Polish, in any case and diminutive', () => {
  const cases = { 'zabij swinke': 'pig', 'zabij kure': 'chicken', 'zabij kur': 'chicken', 'upoluj krowe': 'cow', 'zabij owce': 'sheep', 'atakuj szkieleta': 'skeleton', 'zabij pajaka': 'spider' }
  for (const [text, mob] of Object.entries(cases)) assert.strictEqual(parseMob(text), mob, text)
  assert.strictEqual(parseMob('atakuj'), null)
})

test('"zabij świnkę" attacks a pig; "atakuj" alone stays with hostile mobs', () => {
  assert.deepStrictEqual(parseCommand('Zabij świnkę!'), { action: ACTIONS.ATTACK_NEAREST, params: { mob: 'pig' } })
  assert.deepStrictEqual(parseCommand('Atakuj.'), { action: ACTIONS.ATTACK_NEAREST, params: {} })
  assert.deepStrictEqual(parseCommand('Szukaj jedzenia.').params, { resource: null, count: null, food: true })
})

test('pets, villagers and anything with a name tag are never hunted', () => {
  const pig = { name: 'pig', metadata: [] }
  assert.ok(isHuntable(pig, 'pig'))
  assert.ok(isHuntable(pig), 'food')
  assert.ok(!isHuntable({ name: 'pig', metadata: [0, 300, '{"text":"Pepa"}'] }, 'pig'), 'a named pig')
  for (const name of ['wolf', 'cat', 'horse', 'villager', 'iron_golem', 'player']) assert.ok(!isHuntable({ name, metadata: [] }), name)
  assert.ok(!isHuntable({ name: 'zombie', metadata: [] }), 'a zombie is no food')
})

function huntBot (entities) {
  const bot = new EventEmitter()
  Object.assign(bot, {
    entity: { position: new Vec3(0, 64, 0) },
    health: 20,
    food: 20,
    isSleeping: false,
    players: {},
    entities: Object.fromEntries(entities.map((e, i) => [i + 1, { id: i + 1, metadata: [], isValid: true, ...e }])),
    inventory: { items: () => [], slots: [] },
    getEquipmentDestSlot: () => 0,
    registry: { foodsByName: {} },
    goals: [],
    pathfinder: { setGoal (goal) { bot.goals.push(goal) }, goto: () => new Promise(() => {}) },
    pvp: { attack (target) { this.target = target }, forceStop () { this.target = undefined } },
    chat () {}
  })
  return bot
}

test('hunting goes for the nearest animal of that kind, skipping a named one', () => {
  const bot = huntBot([
    { name: 'pig', position: new Vec3(3, 64, 0), metadata: [0, 300, '{"text":"Pepa"}'] },
    { name: 'pig', position: new Vec3(6, 64, 0) },
    { name: 'cow', position: new Vec3(2, 64, 0) }
  ])
  const said = []
  const tasks = new TaskManager({ bot, owner: 'Owner', say: (...args) => said.push(args) })
  tasks.handle([{ action: ACTIONS.ATTACK_NEAREST, params: { mob: 'pig' } }])
  assert.ok(tasks.running instanceof Attack)
  assert.strictEqual(bot.pvp.target.position.x, 6, 'not the named pig')
  assert.deepStrictEqual(said.at(-1), ['huntingMob', 'świnia'])
  tasks.stop()
})

test('a hunted animal that dies: the bot walks onto where it fell, for the meat', t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const bot = huntBot([])
  const pig = { name: 'pig', position: new Vec3(4, 64, 1), isValid: true }
  const attack = new Attack({ bot }, pig, { pickUpDrops: true })
  attack.start()
  pig.isValid = false
  bot.emit('stoppedAttacking')
  assert.strictEqual(attack.done, false, 'not done yet: picking up')
  const goal = bot.goals.at(-1)
  assert.deepStrictEqual([goal.x, goal.y, goal.z], [4, 64, 1])
  t.mock.timers.tick(3500)
  attack.update()
  assert.strictEqual(attack.done, true)
})
