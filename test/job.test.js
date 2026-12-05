const test = require('node:test')
const assert = require('node:assert')
const { Job, ContainerJob } = require('../src/behaviors/job')

const settle = async job => {
  for (let i = 0; i < 20 && !job.done; i++) await new Promise(resolve => setImmediate(resolve))
}

// A pathfinder whose walks fail the first `failures` times.
function context (failures = 0) {
  const said = []
  const walks = []
  const goals = []
  const bot = {
    pathfinder: {
      goto: async goal => {
        walks.push(goal)
        if (walks.length <= failures) throw new Error('no path')
      },
      setGoal: goal => goals.push(goal)
    }
  }
  return { bot, say: key => said.push(key), said, walks, goals }
}

test('a job that finishes is done and cleaned up once', async () => {
  let cleaned = 0
  class Quick extends Job {
    cleanUp () { cleaned++ }
  }
  const job = new Quick(context())
  job.start()
  await settle(job)
  assert.ok(job.done)
  assert.strictEqual(cleaned, 1)
})

test('a failed job says its message, unless it was stopped', async () => {
  class Broken extends Job {
    constructor (ctx) {
      super(ctx)
      this.failedMessage = 'broke'
    }

    async run () { throw new Error('boom') }
  }
  const failing = context()
  const job = new Broken(failing)
  job.start()
  await settle(job)
  assert.deepStrictEqual(failing.said, ['broke'])

  const stopping = context()
  const stopped = new Broken(stopping)
  stopped.stopped = true
  stopped.start()
  await settle(stopped)
  assert.deepStrictEqual(stopping.said, [])
})

test('stop lets go of the goal and cleans up', () => {
  let cleaned = 0
  class Walking extends Job {
    cleanUp () { cleaned++ }
  }
  const ctx = context()
  const job = new Walking(ctx)
  job.stop()
  assert.ok(job.stopped)
  assert.strictEqual(cleaned, 1)
  assert.deepStrictEqual(ctx.goals, [null])
})

test('a stopped job doesn\'t clean up again when its run ends: the next behavior has started by then', async () => {
  let finish
  let cleaned = 0
  class Slow extends Job {
    run () { return new Promise(resolve => { finish = resolve }) }
    cleanUp () { cleaned++ }
  }
  const job = new Slow(context())
  job.start()
  job.stop()
  assert.strictEqual(cleaned, 1)
  finish()
  await settle(job)
  assert.ok(job.done)
  assert.strictEqual(cleaned, 1)
})

test('a window a stopped container job was still opening gets closed', async () => {
  let finish
  class Opening extends ContainerJob {
    run () { return new Promise(resolve => { finish = resolve }) }
  }
  const job = new Opening(context())
  job.start()
  job.stop()
  const late = job.window = { close () { this.closed = true } }
  finish()
  await settle(job)
  assert.ok(late.closed)
  assert.strictEqual(job.window, null)
})

test('goNear throws when the walk fails; walkTo answers false and says why', async () => {
  const at = { x: 1, y: 64, z: 2 }
  await assert.rejects(new Job(context(1)).goNear(at), /no path/)
  const ctx = context(1)
  assert.strictEqual(await new Job(ctx).walkTo(at, 2, { cantReach: 'cantReach' }), false)
  assert.deepStrictEqual(ctx.said, ['cantReach'])
})

test('walkTo tries again from where it got to, as often as it is told', async () => {
  const at = { x: 1, y: 64, z: 2 }
  const ctx = context(2)
  assert.strictEqual(await new Job(ctx).walkTo(at, 3, { attempts: 3 }), true)
  assert.strictEqual(ctx.walks.length, 3)
  assert.strictEqual(ctx.walks[0].rangeSq, 9)
})

test('a walk that ends after a stop counts as not arrived, and nothing is said', async () => {
  const ctx = context()
  const job = new Job(ctx)
  ctx.bot.pathfinder.goto = async () => { job.stopped = true }
  assert.strictEqual(await job.walkTo({ x: 0, y: 64, z: 0 }, 2, { cantReach: 'cantReach' }), false)
  assert.deepStrictEqual(ctx.said, [])
})

test('what a container job has open is closed on every way out', async () => {
  const opened = () => ({ close () { this.closed = true } })
  const finished = new ContainerJob(context())
  const first = finished.window = opened()
  finished.start()
  await settle(finished)
  assert.ok(first.closed)
  assert.strictEqual(finished.window, null)

  const stopped = new ContainerJob(context())
  const second = stopped.window = opened()
  stopped.stop()
  assert.ok(second.closed)
})

test('a container that opens too late: open() throws, and the window is closed when it comes', async () => {
  let closed = false
  const late = { close: () => { closed = true } }
  const bot = { openContainer: () => new Promise(resolve => setTimeout(() => resolve(late), 30)) }
  const job = new ContainerJob({ bot }, {})
  await assert.rejects(job.open({}, { ms: 5 }), /didn't open within/)
  assert.strictEqual(job.window, null)
  assert.strictEqual(await job.openWithin({}, 5), null, 'openWithin says null instead')
  await new Promise(resolve => setTimeout(resolve, 60))
  assert.ok(closed, 'not left open behind the bot')
})
