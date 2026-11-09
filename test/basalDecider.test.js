const test = require('node:test')
const assert = require('node:assert')
const { BasalDecider } = require('../src/decision/basalDecider')
const { ACTIONS } = require('../src/actions')

// A fake Basal: answers from a table, records what it was asked.
function decider (answers, options = {}) {
  const asked = []
  const ask = async (url, state) => {
    asked.push(state)
    const text = state.match(/„(.*)”/)[1]
    const answer = answers[text]
    if (answer instanceof Error) throw answer
    return answer ?? { choice: 'UNKNOWN', confidence: 0.9 }
  }
  return { asked, decider: new BasalDecider({ owner: 'Owner', url: 'http://basal', ask, ...options }) }
}

const voice = text => ({ source: 'voice', username: 'Owner', text })
const strip = actions => actions.map(({ action, params, decidedBy }) => ({ action, params, decidedBy }))

test('a confident Basal answer decides, with parameters from the text', async () => {
  const { decider: d } = decider({ 'zbierz 16 drewna': { choice: 'COLLECT', confidence: 0.94 } })
  const [action] = await d.decide(voice('zbierz 16 drewna'))
  assert.deepStrictEqual(action, {
    action: ACTIONS.COLLECT, params: { resource: 'wood', count: 16 }, decidedBy: 'basal', basalChoice: 'COLLECT', confidence: 0.94
  })
})

test('Basal understands what the rules miss', async () => {
  const { decider: d } = decider({ 'leć do mnie': { choice: 'COME_HERE', confidence: 0.8 } })
  assert.deepStrictEqual(strip(await d.decide(voice('leć do mnie'))), [{ action: ACTIONS.COME_HERE, params: {}, decidedBy: 'basal' }])
})

test('below the threshold the rules decide', async () => {
  const { decider: d } = decider({ 'Chodź tu.': { choice: 'FOLLOW', confidence: 0.53 } })
  const [action] = await d.decide(voice('Chodź tu.'))
  assert.strictEqual(action.action, ACTIONS.COME_HERE)
  assert.strictEqual(action.decidedBy, 'rules')
  assert.strictEqual(action.basalChoice, 'FOLLOW', 'what Basal thought is kept for the log')
})

test('what the parsers say is not that command after all goes to the rules', async () => {
  const { decider: d } = decider({ 'poszukaj w skrzyni kości': { choice: 'COLLECT', confidence: 0.9 } })
  assert.deepStrictEqual(await d.decide(voice('poszukaj w skrzyni kości')), [])
})

test('stop never waits for the model', async () => {
  const { decider: d, asked } = decider({})
  assert.deepStrictEqual(strip(await d.decide(voice('Stój!'))), [{ action: ACTIONS.STOP, params: {}, decidedBy: 'rules' }])
  assert.strictEqual(asked.length, 0)
})

test('there is no "not a command" option: room talk goes to UNKNOWN', async () => {
  const { OPTIONS, MAIN_OPTIONS } = require('../src/decision/basalOptions')
  assert.ok(!('TALK' in OPTIONS))
  assert.ok('UNKNOWN' in MAIN_OPTIONS)
})

test('look-alike commands share one option in the main question, every other command has its own', () => {
  const { OPTIONS, GROUPS, MAIN_OPTIONS } = require('../src/decision/basalOptions')
  const grouped = Object.values(GROUPS).flatMap(group => group.actions)
  assert.ok(!('FOLLOW' in MAIN_OPTIONS) && !('COME_HERE' in MAIN_OPTIONS) && 'TO_PLAYER' in MAIN_OPTIONS)
  for (const action of Object.keys(OPTIONS)) assert.ok(action in MAIN_OPTIONS || grouped.includes(action), action)
  assert.strictEqual(new Set(grouped).size, grouped.length, 'a command is in one group at most')
})

test('a group picked in the main question is resolved by its own question', () => {
  const { resolveAnswer } = require('../src/decision/basalDecider')
  const answers = {
    action: { choice: 'TO_PLAYER', confidence: 0.8 },
    TO_PLAYER: { choice: 'COME_HERE', confidence: 0.9 },
    HOME: { choice: 'GO_HOME', confidence: 0.7 }
  }
  const resolved = resolveAnswer(answers)
  assert.strictEqual(resolved.choice, 'COME_HERE')
  assert.ok(Math.abs(resolved.confidence - 0.72) < 1e-9, 'as sure as the group times the pick inside it')
  assert.deepStrictEqual(resolveAnswer({ ...answers, action: { choice: 'COLLECT', confidence: 0.7 } }), { choice: 'COLLECT', confidence: 0.7 })
})

test('a confident UNKNOWN is recognizable afterwards, so the chat can stay quiet about it', async () => {
  const { decider: d } = decider({
    'Mamo, zaraz przyjdę': { choice: 'UNKNOWN', confidence: 0.8 },
    hmm: { choice: 'UNKNOWN', confidence: 0.4 },
    'chodź za mną': { choice: 'FOLLOW', confidence: 0.9 }
  })
  assert.deepStrictEqual(await d.decide(voice('Mamo, zaraz przyjdę')), [])
  assert.strictEqual(d.wasSmallTalk(), true)
  await d.decide(voice('hmm'))
  assert.strictEqual(d.wasSmallTalk(), false, 'unsure: might have been a command, so show it')
  await d.decide(voice('chodź za mną'))
  assert.strictEqual(d.wasSmallTalk(), false)
})

test('UNKNOWN falls back to the rules', async () => {
  const { decider: d } = decider({ 'za mną': { choice: 'UNKNOWN', confidence: 0.7 } })
  assert.strictEqual((await d.decide(voice('za mną')))[0].action, ACTIONS.FOLLOW)
})

test('a negated command is never acted on', async () => {
  const { decider: d } = decider({ 'nie atakuj go': { choice: 'ATTACK_NEAREST', confidence: 0.9 } })
  assert.deepStrictEqual(await d.decide(voice('nie atakuj go')), [])
})

test('when Basal is down the rules decide', async () => {
  const { decider: d } = decider({ 'chodź za mną': new Error('connect ECONNREFUSED') })
  assert.deepStrictEqual(strip(await d.decide(voice('chodź za mną'))), [{ action: ACTIONS.FOLLOW, params: {}, decidedBy: 'rules' }])
})

test('other players are ignored without asking Basal', async () => {
  const { decider: d, asked } = decider({})
  assert.deepStrictEqual(await d.decide({ source: 'chat', username: 'Someone', text: 'atakuj' }), [])
  assert.strictEqual(asked.length, 0)
})

test('"ustaw spawn tutaj" keeps its parameter when Basal decides', async () => {
  const { decider: d } = decider({ 'ustaw spawn tutaj': { choice: 'SET_SPAWN', confidence: 0.97 } })
  assert.deepStrictEqual((await d.decide(voice('ustaw spawn tutaj')))[0].params, { here: true })
})
