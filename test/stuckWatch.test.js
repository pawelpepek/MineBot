const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { Vec3 } = require('vec3')
const { StuckWatch, STALLED_MS, TELL_MS } = require('../src/stuckWatch')

// A goal at `goalAt`, reached within 2 blocks; the bot at (0, -55, 0) under rock (no sky light).
function watched ({ items = [{ name: 'iron_pickaxe', maxDurability: 250, durabilityUsed: 0 }], goalAt = new Vec3(0, 60, 0), skyLight = 0 } = {}) {
  const goal = { x: goalAt.x, y: goalAt.y, z: goalAt.z, isEnd: p => p.distanceTo(goalAt) <= 2 }
  const bot = {
    entity: { position: new Vec3(0.5, -55, 0.5) },
    inventory: { items: () => items },
    pathfinder: { goal },
    blockAt: pos => ({ name: pos.y < -55 || pos.y > -54 ? 'deepslate' : 'air', boundingBox: pos.y < -55 || pos.y > -54 ? 'block' : 'empty', skyLight })
  }
  const said = []
  const logPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'stuck-')), 'stuck.log')
  const watch = new StuckWatch(bot, { say: (key, at) => said.push(at ? [key, `${at}`] : key), activity: () => 'FOLLOW', logPath, log: () => {} })
  const entries = () => fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
  return { bot, watch, said, entries, goal }
}

test('shut in rock without a pickaxe: logged and the owner told at once, only once', () => {
  // Dec 4: in a deepslate pocket since Nov 22, saying only "Jesteś daleko, idę do ciebie."
  const { watch, said, entries } = watched({ items: [{ name: 'coal', count: 52 }] })
  watch.check(0)
  watch.onPathUpdate({ status: 'noPath' })
  watch.check(STALLED_MS - 1)
  assert.deepStrictEqual(said, [], 'not yet')
  watch.check(STALLED_MS)
  watch.check(STALLED_MS + 30000)
  watch.check(TELL_MS * 3)
  assert.deepStrictEqual(said, ['shutInNoPickaxe'])
  const [entry] = entries()
  assert.strictEqual(entries().length, 1)
  assert.strictEqual(entry.kind, 'stalled')
  assert.strictEqual(entry.cause, 'noPickaxe')
  assert.strictEqual(entry.activity, 'FOLLOW')
  assert.deepStrictEqual(entry.goal.at, [0, 60, 0])
  assert.ok(entry.layers.length > 0, 'the blocks around it')
})

test('other stalls are logged at once but told only after a minute, with the spot', () => {
  const { watch, said, entries } = watched()
  watch.check(0)
  for (let i = 0; i < 3; i++) watch.onPathReset('goal_moved')
  watch.check(STALLED_MS)
  assert.strictEqual(entries()[0].cause, 'goalMoving')
  assert.deepStrictEqual(said, [])
  watch.check(TELL_MS)
  assert.deepStrictEqual(said, [['stalledAt', '(0, -55, 0)']])
})

test('moving, standing at the goal, or with no goal is not stalling', () => {
  const { bot, watch, said, entries, goal } = watched()
  watch.check(0)
  for (let t = 1; t <= 10; t++) { // a block every 5 s: slow digging is still progress
    bot.entity.position = bot.entity.position.offset(0, 1, 0)
    watch.check(t * 5000)
  }
  bot.pathfinder.goal = null // finding a whole way, standing still, sets no goal
  watch.check(100000)
  watch.check(200000)
  bot.pathfinder.goal = goal
  bot.entity.position = new Vec3(0.5, 60, 0.5) // there: waiting by the owner or in a portal
  watch.check(300000)
  watch.check(400000)
  assert.deepStrictEqual(said, [])
  assert.deepStrictEqual(entries(), [])
})

test('after telling, a shuffle of a block or two does not tell again; a new spot does', () => {
  const { bot, watch, said } = watched()
  watch.check(0)
  watch.check(TELL_MS)
  bot.entity.position = bot.entity.position.offset(1.5, 0, 0)
  watch.check(TELL_MS + 1000)
  watch.check(TELL_MS * 3)
  assert.strictEqual(said.length, 1, 'the same place')
  bot.entity.position = bot.entity.position.offset(10, 0, 0)
  watch.check(TELL_MS * 4)
  watch.check(TELL_MS * 6)
  assert.strictEqual(said.length, 2)
})
