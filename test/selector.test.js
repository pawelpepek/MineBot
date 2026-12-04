const test = require('node:test')
const assert = require('node:assert')
const { selectBehavior, selectionKey, pickThreat, LOW_HEALTH, HUNGRY, REGEN_FOOD, MELEE_CLOSE, KEEP_FIGHTING, GUARD_RADIUS, ARMORED } = require('../src/tasks/selector')

const zombie = { id: 1, name: 'zombie' }
const warden = { id: 2, name: 'warden' }
const task = { id: 7, action: 'COME_HERE', params: {} }

function state (overrides = {}) {
  return {
    health: 20,
    food: 20,
    hasFood: true,
    armed: true,
    armor: 15, // full iron
    danger: null,
    threat: null,
    threatNearBot: true,
    threatClose: false,
    defending: null,
    fighting: false,
    reflexesPaused: false,
    task: null,
    base: 'FOLLOW',
    ...overrides
  }
}

test('base mode when nothing else is going on', () => {
  assert.deepStrictEqual(selectBehavior(state()), { kind: 'FOLLOW' })
  assert.deepStrictEqual(selectBehavior(state({ base: 'STAY' })), { kind: 'STAY' })
})

test('a queued task beats the base mode', () => {
  assert.deepStrictEqual(selectBehavior(state({ task })), { kind: 'TASK', task })
})

test('a creeper in the way holds the task and following, not the base mode stay', () => {
  const creeper = { id: 3, name: 'creeper' }
  assert.deepStrictEqual(selectBehavior(state({ task, blockedBy: creeper })), { kind: 'WAIT', target: creeper })
  assert.deepStrictEqual(selectBehavior(state({ blockedBy: creeper })), { kind: 'WAIT', target: creeper })
  assert.deepStrictEqual(selectBehavior(state({ base: 'STAY', blockedBy: creeper })), { kind: 'STAY' })
  assert.deepStrictEqual(selectBehavior(state({ blockedBy: creeper, danger: creeper })), { kind: 'FLEE', target: creeper })
})

test('with a shield it blocks a creeper instead of running, even when hurt', () => {
  const creeper = { id: 3, name: 'creeper' }
  assert.deepStrictEqual(selectBehavior(state({ task, danger: creeper, canBlock: true })), { kind: 'BLOCK', target: creeper })
  assert.deepStrictEqual(selectBehavior(state({ danger: creeper, canBlock: true, health: 3, threat: zombie })), { kind: 'BLOCK', target: creeper })
  assert.deepStrictEqual(selectBehavior(state({ danger: creeper, canBlock: false })), { kind: 'FLEE', target: creeper })
})

test('defending the player beats the current task', () => {
  assert.deepStrictEqual(selectBehavior(state({ task, threat: zombie })), { kind: 'DEFEND', target: zombie })
})

test('no new fight while already fighting or after stop', () => {
  assert.strictEqual(selectBehavior(state({ threat: zombie, fighting: true, task })).kind, 'TASK')
  assert.strictEqual(selectBehavior(state({ threat: zombie, reflexesPaused: true })).kind, 'FOLLOW')
})

test('a fight in progress continues after the enemy leaves the threat radius', () => {
  assert.deepStrictEqual(selectBehavior(state({ defending: zombie, threat: null, task })), { kind: 'DEFEND', target: zombie })
})

test('a fight in progress is abandoned at low health', () => {
  assert.deepStrictEqual(selectBehavior(state({ defending: zombie, health: LOW_HEALTH })), { kind: 'FLEE', target: zombie })
})

test('flees from a threat at low health', () => {
  assert.deepStrictEqual(selectBehavior(state({ threat: zombie, health: LOW_HEALTH })), { kind: 'FLEE', target: zombie })
})

test('always flees from avoided mobs, even with reflexes paused', () => {
  assert.deepStrictEqual(selectBehavior(state({ danger: warden, reflexesPaused: true, task })), { kind: 'FLEE', target: warden })
})

test('eats when hungry, unless an enemy is right next to it', () => {
  assert.deepStrictEqual(selectBehavior(state({ food: HUNGRY - 1, task })), { kind: 'EAT' })
  assert.strictEqual(selectBehavior(state({ food: HUNGRY - 1, hasFood: false })).kind, 'FOLLOW')
  assert.strictEqual(selectBehavior(state({ food: HUNGRY - 1, threat: zombie, threatClose: true })).kind, 'DEFEND')
})

test('eats when hurt and the food bar is too low to heal', () => {
  assert.deepStrictEqual(selectBehavior(state({ health: 4, food: REGEN_FOOD - 1, task })), { kind: 'EAT' })
  assert.strictEqual(selectBehavior(state({ health: 4, food: REGEN_FOOD, task })).kind, 'TASK', 'heals on its own')
  assert.strictEqual(selectBehavior(state({ health: 20, food: REGEN_FOOD - 1, task })).kind, 'TASK', 'not hurt')
})

test('at low health it fights a hand-to-hand mob that is already on it instead of turning its back', () => {
  const hurt = { health: LOW_HEALTH, enemyMelee: true }
  assert.deepStrictEqual(selectBehavior(state({ ...hurt, threat: zombie, enemyDistance: MELEE_CLOSE - 1 })), { kind: 'DEFEND', target: zombie })
  assert.deepStrictEqual(selectBehavior(state({ ...hurt, threat: zombie, enemyDistance: MELEE_CLOSE + 1 })), { kind: 'FLEE', target: zombie }, 'still far enough to get away')
})

test('a fight at low health goes on while the mob stays near, so the bot does not flip between fighting and running', () => {
  const hurt = { health: LOW_HEALTH, enemyMelee: true, defending: zombie }
  assert.strictEqual(selectBehavior(state({ ...hurt, enemyDistance: KEEP_FIGHTING - 1 })).kind, 'DEFEND', 'knocked back a few blocks')
  assert.strictEqual(selectBehavior(state({ ...hurt, enemyDistance: KEEP_FIGHTING + 1 })).kind, 'FLEE')
})

test('at low health it runs from a skeleton or a creeper however close', () => {
  const skeleton = { id: 3, name: 'skeleton' }
  assert.deepStrictEqual(selectBehavior(state({ health: LOW_HEALTH, threat: skeleton, enemyMelee: false, enemyDistance: 2 })), { kind: 'FLEE', target: skeleton })
})

test('without armor it fights only a hand-to-hand mob already on it, and runs from archers', () => {
  const skeleton = { id: 3, name: 'skeleton' }
  const unarmored = { armor: ARMORED - 1, task }
  assert.deepStrictEqual(selectBehavior(state({ ...unarmored, threat: zombie, enemyMelee: true, enemyDistance: MELEE_CLOSE - 1 })), { kind: 'DEFEND', target: zombie })
  assert.strictEqual(selectBehavior(state({ ...unarmored, threat: zombie, enemyMelee: true, enemyDistance: MELEE_CLOSE + 1 })).kind, 'TASK', 'does not go looking for it')
  assert.deepStrictEqual(selectBehavior(state({ ...unarmored, threat: skeleton, enemyMelee: false, enemyDistance: 6 })), { kind: 'FLEE', target: skeleton })
  assert.strictEqual(selectBehavior(state({ armor: ARMORED, threat: zombie, enemyMelee: true, enemyDistance: 7 })).kind, 'DEFEND', 'armored: picks the fight')
})

test('without a weapon it runs from any mob near itself, even one already on it', () => {
  const unarmed = { armed: false, threat: zombie, enemyMelee: true }
  assert.deepStrictEqual(selectBehavior(state({ ...unarmed, enemyDistance: 1 })), { kind: 'FLEE', target: zombie })
  assert.deepStrictEqual(selectBehavior(state({ ...unarmed, enemyDistance: 1, health: LOW_HEALTH })), { kind: 'FLEE', target: zombie }, 'no standing its ground with bare hands')
})

test('only a bot with a weapon and armor runs to help the owner', () => {
  const ownersMob = { threat: zombie, threatNearBot: false, enemyMelee: true, enemyDistance: 12, task }
  assert.deepStrictEqual(selectBehavior(state(ownersMob)), { kind: 'DEFEND', target: zombie })
  assert.strictEqual(selectBehavior(state({ ...ownersMob, armed: false })).kind, 'TASK')
  assert.strictEqual(selectBehavior(state({ ...ownersMob, armor: 0 })).kind, 'TASK')
})

test('a mob near the owner counts only while the bot is close enough to help', () => {
  const skeleton = { id: 3, name: 'skeleton' }
  assert.strictEqual(pickThreat({ nearBot: zombie, nearOwner: skeleton, ownerDistance: 50 }), zombie)
  assert.strictEqual(pickThreat({ nearBot: null, nearOwner: skeleton, ownerDistance: GUARD_RADIUS }), skeleton)
  assert.strictEqual(pickThreat({ nearBot: null, nearOwner: skeleton, ownerDistance: GUARD_RADIUS + 1 }), null)
  assert.strictEqual(pickThreat({ nearBot: null, nearOwner: null, ownerDistance: null }), null)
})

test('keys identify the same selection across ticks', () => {
  assert.strictEqual(selectionKey({ kind: 'FOLLOW' }), 'FOLLOW')
  assert.strictEqual(selectionKey({ kind: 'TASK', task }), 'TASK:7')
  assert.strictEqual(selectionKey({ kind: 'DEFEND', target: zombie }), 'DEFEND:1')
  assert.notStrictEqual(selectionKey({ kind: 'DEFEND', target: zombie }), selectionKey({ kind: 'DEFEND', target: warden }))
})

test('stalled: a rung of the escape ladder before the task or following, after safety, a fight and food', () => {
  assert.deepStrictEqual(selectBehavior(state({ stuck: true, task })), { kind: 'ESCAPE' })
  assert.deepStrictEqual(selectBehavior(state({ stuck: true })), { kind: 'ESCAPE' })
  assert.strictEqual(selectBehavior(state({ stuck: true, danger: warden })).kind, 'FLEE')
  assert.strictEqual(selectBehavior(state({ stuck: true, food: HUNGRY - 1 })).kind, 'EAT')
  assert.strictEqual(selectBehavior(state({ stuck: true, defending: zombie, threat: zombie })).kind, 'DEFEND')
})
