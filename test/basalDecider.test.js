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

test('stop never waits for the model', async () => {
  const { decider: d, asked } = decider({})
  assert.deepStrictEqual(strip(await d.decide(voice('Stój!'))), [{ action: ACTIONS.STOP, params: {}, decidedBy: 'rules' }])
  assert.strictEqual(asked.length, 0)
})

test('a confident "not a command" overrides a keyword the rules found', async () => {
  const { decider: d } = decider({ 'chodź na obiad': { choice: 'TALK', confidence: 0.85 } })
  assert.deepStrictEqual(await d.decide(voice('chodź na obiad')), [])
})

test('confident small talk is recognizable afterwards, so the chat can stay quiet about it', async () => {
  const { decider: d } = decider({
    'Mamo, zaraz przyjdę': { choice: 'TALK', confidence: 0.8 },
    hmm: { choice: 'TALK', confidence: 0.4 },
    'chodź za mną': { choice: 'FOLLOW', confidence: 0.9 }
  })
  await d.decide(voice('Mamo, zaraz przyjdę'))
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
