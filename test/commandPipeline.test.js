const test = require('node:test')
const assert = require('node:assert')
const { ACTIONS } = require('../src/actions')
const { CommandPipeline } = require('../src/commands/commandPipeline')

const COME = [{ action: ACTIONS.COME_HERE, params: {}, decidedBy: 'rules' }]
const COLLECT_WHAT = [{ action: ACTIONS.COLLECT, params: {}, decidedBy: 'rules' }]
const GIVE_WHAT = [{ action: ACTIONS.GIVE, params: {}, decidedBy: 'rules' }]
const COLLECT_WOOD = [{ action: ACTIONS.COLLECT, params: { resource: 'wood' }, decidedBy: 'rules' }]

// A pipeline over fakes: decisions is what the decider answers per sentence.
function pipeline ({ decisions = {}, llm = null, smallTalk = false } = {}) {
  const seen = { ran: [], said: [], heard: [], logged: [], talk: [] }
  const commands = new CommandPipeline({
    owner: 'Owner',
    decider: { decide: async ({ text }) => decisions[text] ?? [], wasSmallTalk: () => smallTalk },
    llm,
    dialogue: { add: (who, text) => seen.talk.push([who, text]), recent: () => ['Bot: cześć'] },
    tasks: { handle: actions => seen.ran.push(actions) },
    say: (key, ...args) => seen.said.push([key, ...args]),
    describeGame: () => 'stan gry',
    showHeard: (...args) => seen.heard.push(args),
    log: entry => seen.logged.push(entry)
  })
  return { commands, ...seen }
}

const talk = reply => ({ forBot: true, actions: [], reply, ms: 5 })
const roomTalk = { forBot: false, actions: [], reply: '', ms: 5 }

test('only the owner gives commands', async () => {
  const { commands, ran, logged } = pipeline({ decisions: { chodź: COME } })
  const result = await commands.handle('chat', 'Stranger', 'chodź')
  assert.strictEqual(result.kind, 'none')
  assert.deepStrictEqual(ran, [])
  assert.deepStrictEqual(logged, [])
})

test('a command runs, is logged and joins the conversation', async () => {
  const { commands, ran, logged, talk: dialogue } = pipeline({ decisions: { chodź: COME } })
  const result = await commands.handle('chat', 'Owner', 'chodź')
  assert.strictEqual(result.kind, 'complete')
  assert.deepStrictEqual(ran, [COME])
  assert.deepStrictEqual(dialogue, [['player', 'chodź']])
  assert.deepStrictEqual(logged[0].actions, [ACTIONS.COME_HERE])
  assert.strictEqual(logged[0].decidedBy, 'rules')
  assert.strictEqual(logged[0].joined, undefined)
})

test('a command that can\'t run yet asks for the rest, and the next fragment completes it', async () => {
  const { commands, ran, said, logged } = pipeline({ decisions: { zbierz: COLLECT_WHAT, 'zbierz drewna': COLLECT_WOOD } })
  assert.strictEqual((await commands.handle('voice', 'Owner', 'zbierz')).kind, 'incomplete')
  assert.deepStrictEqual(said, [['whatToCollect']])
  assert.deepStrictEqual(ran, [])
  assert.strictEqual(logged[0].incomplete, true)

  assert.strictEqual((await commands.handle('voice', 'Owner', 'drewna')).kind, 'complete')
  assert.deepStrictEqual(ran, [COLLECT_WOOD])
  assert.strictEqual(logged[1].joined, 'zbierz drewna')
})

test('"daj mi…" asks what to give', async () => {
  const { commands, said } = pipeline({ decisions: { 'daj mi': GIVE_WHAT } })
  await commands.handle('chat', 'Owner', 'daj mi')
  assert.deepStrictEqual(said, [['whatToGive']])
})

test('without an LLM what nobody understood stays out of the conversation', async () => {
  const { commands, ran, said, talk: dialogue } = pipeline()
  assert.strictEqual((await commands.handle('chat', 'Owner', 'ale pogoda')).kind, 'none')
  assert.deepStrictEqual([ran, said, dialogue], [[], [], []])
})

test('the LLM is told the game and the talk, and says what it answers', async () => {
  const asked = []
  const llm = { decide: async (...args) => { asked.push(args); return talk('Hej!') } }
  const { commands, said, talk: dialogue, logged } = pipeline({ llm })
  const steps = []
  await commands.handle('chat', 'Owner', 'cześć bocie', { onAskingLlm: text => steps.push(text) })
  assert.deepStrictEqual(asked, [['cześć bocie', 'stan gry', ['Bot: cześć']]])
  assert.deepStrictEqual(steps, ['cześć bocie'])
  assert.deepStrictEqual(said, [['llmReply', 'Hej!']])
  assert.deepStrictEqual(dialogue, [['player', 'cześć bocie']])
  assert.deepStrictEqual(logged[0].llm, { forBot: true, reply: 'Hej!', ms: 5 })
})

test('room talk the LLM recognises leaves no trace in the conversation', async () => {
  const { commands, said, talk: dialogue } = pipeline({ llm: { decide: async () => roomTalk } })
  await commands.handle('voice', 'Owner', 'mamo, zaraz przyjdę')
  assert.deepStrictEqual([said, dialogue], [[], []])
})

test('an action the LLM picked runs like any other', async () => {
  const actions = [{ action: ACTIONS.COME_HERE, params: {}, decidedBy: 'llm' }]
  const { commands, ran } = pipeline({ llm: { decide: async () => ({ forBot: true, actions, reply: '', ms: 5 }) } })
  assert.strictEqual((await commands.handle('chat', 'Owner', 'przybądź')).kind, 'complete')
  assert.deepStrictEqual(ran, [actions])
})

test('an unreachable LLM changes nothing', async () => {
  const { commands, ran, said } = pipeline({ llm: { decide: async () => null } })
  assert.strictEqual((await commands.handle('chat', 'Owner', 'cześć')).kind, 'none')
  assert.deepStrictEqual([ran, said], [[], []])
})

test('an LLM answer that comes after a newer command is dropped', async () => {
  let answer
  const llm = { decide: () => new Promise(resolve => { answer = resolve }) }
  const { commands, ran } = pipeline({ llm, decisions: { stój: COME } })
  const thinking = commands.handle('chat', 'Owner', 'przybądź')
  await new Promise(resolve => setImmediate(resolve))
  await commands.handle('chat', 'Owner', 'stój')
  answer({ forBot: true, actions: [{ action: ACTIONS.FLEE, params: {}, decidedBy: 'llm' }], reply: 'Uciekam', ms: 5 })
  const result = await thinking
  assert.strictEqual(result.kind, 'none')
  assert.deepStrictEqual(ran, [COME])
})

test('a fragment the LLM handled is not joined to the next one', async () => {
  const llm = { decide: async () => talk('Hej!') }
  const { commands, ran } = pipeline({ llm, decisions: { 'cześć chodź': COME } })
  await commands.handle('voice', 'Owner', 'cześć')
  await commands.handle('voice', 'Owner', 'chodź')
  assert.deepStrictEqual(ran, [])
})

test('speech shows what was heard and who decided', async () => {
  const basal = [{ action: ACTIONS.COME_HERE, params: {}, decidedBy: 'basal', confidence: 0.91 }]
  const { commands, heard, said } = pipeline({ decisions: { chodź: basal, stój: COME } })
  await commands.handleSpeech('chodź', 'always')
  await commands.handleSpeech('stój', 'always')
  assert.deepStrictEqual(heard, [['chodź', true, 'basal 0.91'], ['stój', true, 'reguły']])
  assert.deepStrictEqual(said, [])
})

test('with push-to-talk what was heard is shown before the LLM answers, once', async () => {
  let answer
  const llm = { decide: () => new Promise(resolve => { answer = resolve }) }
  const { commands, heard } = pipeline({ llm })
  const speaking = commands.handleSpeech('cześć', 'push-to-talk')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepStrictEqual(heard, [['cześć', true, 'llm…']])
  answer(talk('Hej!'))
  await speaking
  assert.strictEqual(heard.length, 1)
})

test('with push-to-talk it says when it did not understand', async () => {
  const { commands, heard, said } = pipeline()
  await commands.handleSpeech('blabla', 'push-to-talk')
  assert.deepStrictEqual(heard, [['blabla', false, null]])
  assert.deepStrictEqual(said, [['didntUnderstand']])
})

test('always listening, room talk stays out of the chat', async () => {
  const fromLlm = pipeline({ llm: { decide: async () => roomTalk } })
  await fromLlm.commands.handleSpeech('mamo, zaraz', 'always')
  assert.deepStrictEqual([fromLlm.heard, fromLlm.said], [[], []])

  const fromBasal = pipeline({ smallTalk: true })
  await fromBasal.commands.handleSpeech('mamo, zaraz', 'always')
  assert.deepStrictEqual([fromBasal.heard, fromBasal.said], [[], []])
})

test('always listening, a sentence that may be a missed command is shown, without a reply', async () => {
  const { commands, heard, said } = pipeline()
  await commands.handleSpeech('zrób coś', 'always')
  assert.deepStrictEqual(heard, [['zrób coś', false, null]])
  assert.deepStrictEqual(said, [])
})

test('a failing command doesn\'t break the voice link', async t => {
  t.mock.method(console, 'log', () => {})
  const { commands } = pipeline()
  commands.decider.decide = async () => { throw new Error('boom') }
  await assert.doesNotReject(commands.handleSpeech('chodź', 'always'))
})
