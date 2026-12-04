const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { Vec3 } = require('vec3')
const { StuckWatch, STALLED_MS, RUNGS } = require('../src/movement/stuckWatch')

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
  watch.escaped()
  watch.check(STALLED_MS + 1000)
  watch.check(STALLED_MS * 3)
  assert.deepStrictEqual(said, ['shutInNoPickaxe'])
  const [entry] = entries()
  assert.strictEqual(entries().length, 2)
  assert.strictEqual(entry.kind, 'stalled')
  assert.strictEqual(entry.cause, 'noPickaxe')
  assert.strictEqual(entry.activity, 'FOLLOW')
  assert.deepStrictEqual(entry.goal.at, [0, 60, 0])
  assert.ok(entry.layers.length > 0, 'the blocks around it')
})

test('stalls at one spot climb the escape ladder, then it says where it is stuck, once', () => {
  const { watch, said, entries } = watched()
  const rungs = []
  let t = 0
  for (let i = 0; i < 6; i++) {
    watch.check(t)
    if (i === 0) for (let r = 0; r < 3; r++) watch.onPathReset('goal_moved')
    t += STALLED_MS
    watch.check(t)
    if (watch.pending) {
      rungs.push(watch.take().rung)
      watch.check(t + 1) // the escape runs: nothing more is decided meanwhile
      watch.escaped()
    }
    t += 1000
  }
  assert.deepStrictEqual(rungs, RUNGS.slice(0, -1))
  assert.deepStrictEqual(said, [['stalledAt', '(0, -55, 0)']])
  assert.strictEqual(entries()[0].cause, 'goalMoving')
  assert.deepStrictEqual(entries().map(e => e.rung), RUNGS, 'standing on after giving up is not logged again')
})

test('the escape knows where the bot was heading, for backing off', () => {
  const { watch } = watched()
  watch.check(0)
  watch.check(STALLED_MS)
  assert.deepStrictEqual(watch.pending.heading, new Vec3(0, 60, 0))
})

test('a stall somewhere else starts the ladder over', () => {
  const { bot, watch } = watched()
  watch.check(0)
  watch.check(STALLED_MS)
  assert.strictEqual(watch.take().rung, 'replan')
  watch.escaped()
  bot.entity.position = bot.entity.position.offset(10, 0, 0)
  watch.check(STALLED_MS + 1000)
  watch.check(STALLED_MS * 2 + 1000)
  assert.strictEqual(watch.pending.rung, 'replan')
})

test('an escape nobody took up is dropped after a while, and watching goes on', () => {
  const { watch } = watched()
  watch.check(0)
  watch.check(STALLED_MS)
  assert.ok(watch.pending)
  watch.check(STALLED_MS + 31000)
  assert.strictEqual(watch.pending, null)
})

test('no way at all, standing with no goal: each one climbs the ladder, then it says where', () => {
  // Dec 4: Follow said "Nie mogę do ciebie dojść." in a dead-end tunnel and stood there without a
  // goal, so no stall was ever seen and the ladder stopped one rung short of digging up
  const { bot, watch, said, entries } = watched()
  bot.pathfinder.goal = null
  const rungs = []
  for (let i = 0; i < RUNGS.length; i++) {
    watch.noWay(i * 1000)
    if (watch.pending) rungs.push(watch.take().rung)
    watch.escaped()
  }
  assert.deepStrictEqual(rungs, RUNGS.slice(0, -1))
  assert.deepStrictEqual(said, [['stalledAt', '(0, -55, 0)']])
  assert.ok(entries().every(entry => entry.cause === 'noPath'))
})

test('no way while an escape already waits: nothing more', () => {
  const { watch } = watched()
  watch.noWay(0)
  const first = watch.pending
  watch.noWay(1000)
  assert.strictEqual(watch.pending, first)
})
