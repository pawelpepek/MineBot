const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { Attack } = require('../src/behaviors/attack')

// pathfinder and mineflayer-pvp as far as stopping goes: pathfinder.stop() only raises a flag, and
// the next setGoal() acts on it — the goal becomes none and path_stop is emitted (which rejects a goto).
function fakeBot () {
  const bot = new EventEmitter()
  let stopPending = false
  Object.assign(bot, {
    entity: { position: new Vec3(0, 64, 0) },
    inventory: { items: () => [] },
    heldItem: null,
    goal: null,
    pathfinder: {
      stop () { stopPending = true },
      setGoal (goal) {
        bot.goal = goal
        if (!stopPending) return
        stopPending = false
        bot.goal = null
        bot.emit('path_stop')
      }
    },
    pvp: {
      target: undefined,
      attack (target) { this.target = target },
      stop () { // what pvp does when its target dies: no goal of its own until path_stop
        this.target = undefined
        bot.pathfinder.stop()
      },
      forceStop () {
        if (this.target === undefined) return
        this.target = undefined
        bot.pathfinder.setGoal(null)
      }
    }
  })
  return bot
}

const zombie = () => ({ id: 7, name: 'zombie', isValid: true, position: new Vec3(2, 64, 0) })

test("after a kill, the next behavior's goal holds: pvp's stop is not left pending", () => {
  const bot = fakeBot()
  const target = zombie()
  const attack = new Attack({ bot }, target)
  attack.start()
  target.isValid = false
  bot.pvp.stop() // the target is gone
  attack.update()
  assert.ok(attack.done)
  attack.stop()

  let stopped = false
  bot.on('path_stop', () => { stopped = true })
  const comeHere = { x: 40, y: 64, z: 0 }
  bot.pathfinder.setGoal(comeHere)
  assert.strictEqual(bot.goal, comeHere)
  assert.strictEqual(stopped, false, 'a goto to it would not be rejected')
})

test('a hunt walks to where the animal fell, even though pvp has just stopped', () => {
  const bot = fakeBot()
  const target = zombie()
  const attack = new Attack({ bot }, target, { pickUpDrops: true })
  attack.start()
  target.isValid = false
  bot.pvp.stop()
  attack.update()
  assert.strictEqual(attack.done, false, 'picking up the drops')
  assert.deepStrictEqual([bot.goal.x, bot.goal.y, bot.goal.z], [2, 64, 0])
  attack.stop()
  assert.strictEqual(bot.goal, null)
})
