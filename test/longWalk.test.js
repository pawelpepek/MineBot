const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { goals } = require('mineflayer-pathfinder')
const { walkFar, LEG_NODES } = require('../src/movement/longWalk')

// A pathfinder whose search takes `slices` slices (partial first, as pathfinder answers), then gives
// `path`; goto records each leg's goal.
function fakeBot ({ path, slices = 3, status = 'success' }) {
  const legs = []
  const bot = {
    entity: { position: new Vec3(0, 21, 0) },
    pathfinder: {
      movements: {},
      * getPathFromTo () {
        for (let i = 1; i < slices; i++) yield { result: { status: 'partial', path: [], time: i * 40, visitedNodes: i * 100 } }
        yield { result: { status, path: status === 'success' ? path : [], time: slices * 40, visitedNodes: slices * 100 } }
      },
      async goto (goal) { legs.push([goal.x, goal.y, goal.z]) }
    }
  }
  return { bot, legs }
}

test('the whole way is found first, then walked in short legs', async () => {
  const path = Array.from({ length: 20 }, (_, i) => new Vec3(-i, 21 + i, 0))
  const { bot, legs } = fakeBot({ path })
  const planned = []
  assert.strictEqual(await walkFar(bot, new goals.GoalBlock(-19, 40, 0), { onPlanned: p => planned.push(p.length) }), true)
  assert.deepStrictEqual(planned, [20])
  assert.strictEqual(LEG_NODES, 8)
  assert.deepStrictEqual(legs, [[-7, 28, 0], [-15, 36, 0], [-19, 40, 0]])
})

test('with no way found it takes no step', async () => {
  const { bot, legs } = fakeBot({ path: [], status: 'noPath' })
  assert.strictEqual(await walkFar(bot, new goals.GoalBlock(0, 50, 0)), false)
  assert.deepStrictEqual(legs, [])
})

test('stopped while finding the way, it takes no step', async () => {
  const { bot, legs } = fakeBot({ path: [new Vec3(0, 50, 0)], slices: 5 })
  let stop = false
  const walking = walkFar(bot, new goals.GoalBlock(0, 50, 0), { stopped: () => stop })
  stop = true
  assert.strictEqual(await walking, false)
  assert.deepStrictEqual(legs, [])
})
