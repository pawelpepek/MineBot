const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Vec3 } = require('vec3')
const { ComeHere, NO_PROGRESS_MS } = require('../src/behaviors/comeHere')

// A pathfinder like the real one when it can't get past a spot: goto() never settles on its own,
// only a new goal ends it.
function walkingBot () {
  const bot = new EventEmitter()
  bot.entity = { position: new Vec3(0, 40, 0) }
  bot.players = { Owner: { entity: { position: new Vec3(70, 50, 0) } } }
  bot.controlState = {}
  bot.blockAt = () => null
  bot.pathfinder = {
    goto: () => new Promise((resolve, reject) => { bot.pathfinder.reject = reject }),
    setGoal: goal => { if (goal === null) bot.pathfinder.reject?.(new Error('GoalChanged')) }
  }
  return bot
}

async function settle () {
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve))
}

function comeHere (bot) {
  const said = []
  const logPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'minebot-')), 'stuck.log')
  const behavior = new ComeHere({ bot, owner: 'Owner', say: key => said.push(key) }, { logPath })
  return { behavior, said, logPath }
}

test('not getting any closer: it gives up, says it can\'t reach you and logs the spot', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const bot = walkingBot()
  const { behavior, said, logPath } = comeHere(bot)
  behavior.start()
  bot.blockAt = position => position.equals(new Vec3(0, 40, 0)) ? { name: 'gravel', boundingBox: 'block' } : null
  bot.getControlState = name => name === 'forward'
  const dig = Object.assign(new Vec3(2, 41, 0), { toBreak: [new Vec3(2, 42, 0)] })
  bot.emit('path_update', { status: 'partial', path: [new Vec3(1, 40, 0), dig] })
  behavior.update()
  t.mock.timers.tick(NO_PROGRESS_MS - 1000)
  behavior.update()
  assert.strictEqual(behavior.done, false, 'still trying')

  t.mock.timers.tick(2000)
  behavior.update()
  await settle()
  assert.deepStrictEqual(said, ['coming', 'cantReach'])
  assert.strictEqual(behavior.done, true)
  const [entry] = fs.readFileSync(logPath, 'utf8').trim().split('\n').map(JSON.parse)
  assert.strictEqual(entry.kind, 'comeHere')
  assert.deepStrictEqual(entry.goal, [70, 50, 0])
  assert.strictEqual(entry.pathStatus, 'partial')
  assert.deepStrictEqual(entry.path, [{ at: [1, 40, 0] }, { at: [2, 41, 0], toBreak: [[2, 42, 0]] }])
  assert.strictEqual(entry.feet, 'gravel', 'what it stands in, hidden under @ in the layers')
  assert.deepStrictEqual(entry.controls, ['forward'])
  assert.strictEqual(entry.layers.length, 5)
})

test('a slow way that keeps getting closer is not cut short', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const bot = walkingBot()
  const { behavior, said } = comeHere(bot)
  behavior.start()
  for (let x = 0; x < 10; x++) {
    bot.entity.position = new Vec3(x * 2, 40, 0)
    behavior.update()
    t.mock.timers.tick(NO_PROGRESS_MS / 2)
  }
  await settle()
  assert.deepStrictEqual(said, ['coming'])
  assert.strictEqual(behavior.done, false)
})

test('stopped by another command, it says nothing more and logs nothing', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const bot = walkingBot()
  const { behavior, said, logPath } = comeHere(bot)
  behavior.start()
  behavior.stop()
  t.mock.timers.tick(NO_PROGRESS_MS * 2)
  behavior.update()
  await settle()
  assert.deepStrictEqual(said, ['coming'])
  assert.strictEqual(fs.existsSync(logPath), false)
})

test('far below the owner, it climbs to their height before walking over', async () => {
  const bot = walkingBot()
  bot.entity.position = new Vec3(0, 20, 0)
  const searched = []
  bot.pathfinder.movements = {}
  bot.pathfinder.getPathFromTo = function * (movements, from, goal) {
    searched.push(goal.y)
    yield { result: { status: 'success', path: [new Vec3(0, goal.y, 0)], time: 1, visitedNodes: 1 } }
  }
  const walked = []
  bot.pathfinder.goto = async goal => {
    walked.push(goal.constructor.name)
    if (goal.constructor.name === 'GoalAbove' || goal.constructor.name === 'GoalBlock') bot.entity.position = new Vec3(0, goal.y, 0)
  }
  const { behavior, said } = comeHere(bot)
  behavior.start()
  await settle()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepStrictEqual(searched, [36, 50], 'two legs up to the owner\'s height')
  assert.strictEqual(walked.at(-1), 'GoalNear', 'then over to them')
  assert.deepStrictEqual(said, ['coming'])
  assert.strictEqual(behavior.done, true)
})
