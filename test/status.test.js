const test = require('node:test')
const assert = require('node:assert')
const { describeActivity } = require('../src/tasks/status')
const { ACTIONS } = require('../src/actions')

const collectIron = { id: 1, action: ACTIONS.COLLECT, params: { resource: 'iron', count: 16 }, progress: 5 }

test('collecting: what and how far along', () => {
  assert.strictEqual(describeActivity({ kind: 'TASK', task: collectIron, pending: collectIron, base: ACTIONS.FOLLOW }),
    'Szukam żelaza, mam już 5 z 16.')
  const justStarted = { ...collectIron, params: { resource: 'wood', count: null }, progress: 0 }
  assert.strictEqual(describeActivity({ kind: 'TASK', task: justStarted, base: ACTIONS.FOLLOW }), 'Szukam drewna, potrzebuję 16.')
})

test('a fight in the middle of a task says what comes after', () => {
  assert.strictEqual(
    describeActivity({ kind: 'DEFEND', target: { name: 'skeleton' }, pending: collectIron, base: ACTIONS.FOLLOW }),
    'Walczę z potworem: szkielet. Potem dalej: szukam żelaza, mam już 5 z 16.')
  assert.strictEqual(describeActivity({ kind: 'FLEE', target: { name: 'creeper' }, base: ACTIONS.FOLLOW }),
    'Uciekam, bo creeper jest za blisko.')
})

test('no task: the base mode', () => {
  assert.strictEqual(describeActivity({ kind: ACTIONS.FOLLOW, base: ACTIONS.FOLLOW }), 'Idę za tobą.')
  assert.strictEqual(describeActivity({ kind: ACTIONS.STAY, base: ACTIONS.STAY }), 'Czekam tutaj.')
  assert.strictEqual(describeActivity({ base: ACTIONS.FOLLOW, sleeping: true }), 'Śpię.')
})
