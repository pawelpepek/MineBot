const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { attachHazardLog, isDeathMessage } = require('../src/logging/hazardLog')

function fakeBot () {
  const bot = new EventEmitter()
  Object.assign(bot, {
    username: 'MineBot',
    health: 20,
    food: 20,
    game: { dimension: 'minecraft:overworld' },
    entity: { position: new Vec3(10.5, 40, -3.5), isInWater: true, isInLava: false, metadata: [0] },
    entities: {},
    blockAt: pos => ({ name: pos.y >= 40 ? 'water' : 'sand' })
  })
  return bot
}

function readLog (logPath) {
  return fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
}

test('logs damage with no mob around, and a death with its cause and recent air', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const logPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'minebot-')), 'hazards.jsonl')
  const bot = fakeBot()
  let doing = 'COLLECT'
  attachHazardLog(bot, { activity: () => doing, logPath })
  bot.oxygenLevel = 400 // mineflayer sets this from any entity's air; the log must not believe it

  bot.emit('health') // the first reading is only the baseline
  bot.entity.metadata = [0, 0] // shared flags, air supply
  bot.health = 18
  bot.emit('health')
  bot.health = 0
  bot.emit('health')
  doing = null // the task manager forgets its task on death, before the log hears of it
  bot.emit('death')
  bot.emit('messagestr', 'MineBot drowned')
  t.mock.timers.tick(2000)

  const [damage, death] = readLog(logPath)
  assert.strictEqual(damage.event, 'damage')
  assert.strictEqual(damage.lost, 2)
  assert.strictEqual(damage.oxygen, 0)
  assert.strictEqual(damage.inWater, true)
  assert.strictEqual(damage.head, 'water')
  assert.strictEqual(damage.below, 'sand')
  assert.strictEqual(damage.doing, 'COLLECT')
  assert.strictEqual(death.event, 'death')
  assert.strictEqual(death.cause, 'MineBot drowned')
  assert.strictEqual(death.doing, 'COLLECT', 'what it was doing when it died')
  assert.deepStrictEqual(death.history.map(s => s.oxygen), [20, 0, 0])
})

test('damage with a hostile mob near is left out', () => {
  const logPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'minebot-')), 'hazards.jsonl')
  const bot = fakeBot()
  bot.entities = { 1: { name: 'zombie', type: 'hostile', position: new Vec3(12, 40, -3) } }
  attachHazardLog(bot, { logPath })
  bot.emit('health')
  bot.health = 15
  bot.emit('health')
  assert.deepStrictEqual(readLog(logPath), [])
})

test('death messages are system messages about the bot', () => {
  assert.ok(isDeathMessage('MineBot', 'MineBot tried to swim in lava'))
  assert.ok(!isDeathMessage('MineBot', '<MineBot> Zginąłem... Już wracam.'))
  assert.ok(!isDeathMessage('MineBot', 'MineBot has made the advancement [Stone Age]'))
  assert.ok(!isDeathMessage('MineBot', 'MineBot2 drowned'))
})
