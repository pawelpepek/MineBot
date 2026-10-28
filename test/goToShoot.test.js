const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { GoTo, viewDirection } = require('../src/behaviors/goTo')
const { bowPitch } = require('../src/behaviors/shoot')

test('a view direction: yaw 0 faces north (−z), pitch up is positive', () => {
  const north = viewDirection(0, 0)
  assert.ok(Math.abs(north.x) < 1e-9 && Math.abs(north.y) < 1e-9 && Math.abs(north.z + 1) < 1e-9)
  const west = viewDirection(Math.PI / 2, 0)
  assert.ok(Math.abs(west.x + 1) < 1e-9)
  assert.ok(viewDirection(0, -0.5).y < 0, 'looking down')
})

function goBot ({ owner = true, hit = new Vec3(5, 63, -20) } = {}) {
  const bot = {
    entity: { position: new Vec3(0, 64, 0) },
    players: owner ? { Owner: { entity: { position: new Vec3(5, 64, 0), yaw: 0, pitch: -0.05 } } } : {},
    rays: [],
    world: { raycast: (from, direction, range) => { bot.rays.push({ from, direction, range }); return hit && { position: hit } } },
    walked: [],
    pathfinder: { goto: async goal => { bot.walked.push([goal.x, goal.y, goal.z]) }, setGoal () {} }
  }
  return bot
}

async function run (bot) {
  const said = []
  const goTo = new GoTo({ bot, owner: 'Owner', say: key => said.push(key) })
  goTo.start()
  for (let i = 0; i < 20 && !goTo.done; i++) await new Promise(resolve => setImmediate(resolve))
  return { said, goTo }
}

test('"idź tam": onto the block the owner looks at, then it stays there', async () => {
  const bot = goBot()
  const { said, goTo } = await run(bot)
  assert.deepStrictEqual(bot.rays[0].from.toArray(), [5, 65.62, 0], 'from the owner\'s eyes')
  assert.deepStrictEqual(bot.walked, [[5, 64, -20]], 'on top of the block')
  assert.deepStrictEqual(said, ['goingThere', 'arrivedThere'])
  assert.strictEqual(goTo.staysAfter, true)
})

test('without the owner in sight, or looking at the sky, it says it can\'t see where', async () => {
  assert.deepStrictEqual((await run(goBot({ owner: false }))).said, ['cantSeeWhere'])
  assert.deepStrictEqual((await run(goBot({ hit: null }))).said, ['cantSeeWhere'])
})

test('the bow is raised for distance and for height', () => {
  const near = bowPitch(10, 0)
  const far = bowPitch(30, 0)
  assert.ok(near > 0 && near < 0.1, 'close: almost flat')
  assert.ok(far > near, 'further: higher')
  assert.ok(bowPitch(10, 5) > near, 'a target up a hill: higher')
  assert.ok(bowPitch(10, -5) < near, 'below: lower')
})
