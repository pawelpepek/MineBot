const test = require('node:test')
const assert = require('node:assert')
const { RuleDecider } = require('../src/decision/ruleDecider')
const { ACTIONS } = require('../src/actions')

const decider = new RuleDecider({ owner: 'Owner' })

test('owner commands produce actions', () => {
  const actions = decider.decide({ source: 'chat', username: 'Owner', text: 'chodź' }, {})
  assert.deepStrictEqual(actions, [{ action: ACTIONS.FOLLOW, params: {} }])
})

test('other players are ignored', () => {
  assert.deepStrictEqual(decider.decide({ source: 'chat', username: 'Someone', text: 'atakuj' }, {}), [])
})

test('owner name is case-sensitive, like offline-mode player names', () => {
  assert.deepStrictEqual(decider.decide({ source: 'chat', username: 'owner', text: 'stój' }, {}), [])
})

test('non-commands produce no actions', () => {
  assert.deepStrictEqual(decider.decide({ source: 'chat', username: 'Owner', text: 'hej' }, {}), [])
})
