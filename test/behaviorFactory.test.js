const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { ACTIONS } = require('../src/actions')
const { BehaviorFactory, TASK_BEHAVIORS } = require('../src/tasks/behaviorFactory')

// What the task manager carries out itself, without queueing a task.
const NEVER_QUEUED = new Set([ACTIONS.PLAN, ACTIONS.RESUME_PLAN, ACTIONS.LIST_PLANS, ACTIONS.DROP_PLAN,
  ACTIONS.STOP, ACTIONS.FOLLOW, ACTIONS.STAY, ACTIONS.STATUS, ACTIONS.RECIPE, ACTIONS.DEFEND_PLAYER])

function factory (entities = {}) {
  const said = []
  const bot = { entity: { position: new Vec3(0, 64, 0) }, entities }
  return { said, make: new BehaviorFactory({ bot, say: (...args) => said.push(args) }) }
}

test('every action that can be queued has a behavior', () => {
  const queueable = Object.values(ACTIONS).filter(action => !NEVER_QUEUED.has(action))
  assert.deepStrictEqual(queueable.filter(action => !TASK_BEHAVIORS[action]), [])
})

test('an action without a behavior is an error, not a silent no-op', () => {
  assert.throws(() => factory().make.forTask({ action: 'NOPE', params: {} }), /No behavior for action NOPE/)
})

test('the base mode and the reflexes get their behaviors', () => {
  const { make } = factory()
  assert.strictEqual(make.create({ kind: 'FOLLOW' }).constructor.name, 'Follow')
  assert.strictEqual(make.create({ kind: ACTIONS.STAY }).constructor.name, 'Stay')
  assert.strictEqual(make.create({ kind: 'WAIT' }).constructor.name, 'Stay')
  assert.strictEqual(make.create({ kind: 'FLEE', target: { id: 1, position: new Vec3(3, 64, 0) } }).constructor.name, 'Flee')
})

test('hunting a mob that is not around counts as failed, for a plan\'s repair', () => {
  const { make, said } = factory()
  const hunt = make.forTask({ action: ACTIONS.ATTACK_NEAREST, params: { mob: 'spider' } })
  assert.strictEqual(hunt.failed, 'nie widzę w pobliżu: pająk')
  assert.deepStrictEqual(said, [['noSuchMob', 'pająk']])
})

test('attacking whatever is near with nothing near is no failure', () => {
  const { make } = factory()
  assert.strictEqual(make.forTask({ action: ACTIONS.ATTACK_NEAREST, params: {} }).failed, undefined)
})
