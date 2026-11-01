const test = require('node:test')
const assert = require('node:assert')
const { Dialogue } = require('../src/decision/dialogue')
const { LlmFallback, userMessage } = require('../src/decision/llmFallback')

function clock () {
  let now = 0
  return { now: () => now, advance: ms => { now += ms } }
}

test('the conversation keeps the fresh turns, oldest first', () => {
  const time = clock()
  const dialogue = new Dialogue({ now: time.now })
  dialogue.add('player', 'Co robisz?')
  dialogue.add('bot', 'Szukam węgla, potrzebuję 4.')
  time.advance(30000)
  dialogue.add('player', 'Ile masz węgla?')
  dialogue.add('bot', 'Nie mam węgla.')
  assert.deepStrictEqual(dialogue.recent(), ['Gracz: Co robisz?', 'Bot: Szukam węgla, potrzebuję 4.', 'Gracz: Ile masz węgla?', 'Bot: Nie mam węgla.'])
})

test('after a few minutes of silence the conversation starts over', () => {
  const time = clock()
  const dialogue = new Dialogue({ now: time.now })
  dialogue.add('player', 'Opowiedz kawał.')
  dialogue.add('bot', 'Dlaczego kura przeszła przez drogę?')
  time.advance(4 * 60000)
  dialogue.add('player', 'Nie wiem, czemu?')
  time.advance(2 * 60000)
  assert.deepStrictEqual(dialogue.recent(), ['Gracz: Nie wiem, czemu?'])
  time.advance(6 * 60000)
  assert.deepStrictEqual(dialogue.recent(), [])
})

test('only the last turns are kept, a repeated status once, long ones cut', () => {
  const time = clock()
  const dialogue = new Dialogue({ now: time.now, maxTurns: 3 })
  for (const n of [1, 2, 3, 4]) dialogue.add('player', `zdanie ${n}`)
  assert.deepStrictEqual(dialogue.recent(), ['Gracz: zdanie 2', 'Gracz: zdanie 3', 'Gracz: zdanie 4'])

  const again = new Dialogue({ now: time.now })
  again.add('bot', 'Idę za tobą.')
  again.add('bot', 'Idę  za tobą. ')
  again.add('bot', '')
  assert.deepStrictEqual(again.recent(), ['Bot: Idę za tobą.'])
  again.add('bot', 'x'.repeat(400))
  assert.strictEqual(again.recent()[1].length, 'Bot: '.length + 160)
})

test('the LLM gets the conversation between the state and the sentence', async () => {
  assert.strictEqual(
    userMessage('Jak go szukasz?', 'noc', ['Gracz: Ile masz węgla?', 'Bot: Nie mam węgla.']),
    'Stan gry: noc\nOstatnia rozmowa (od najstarszego):\nGracz: Ile masz węgla?\nBot: Nie mam węgla.\nZdanie gracza: „Jak go szukasz?”'
  )
  assert.strictEqual(userMessage('Cześć', '', []), 'Zdanie gracza: „Cześć”')

  let sent = null
  const llm = new LlmFallback({ url: 'http://llm', model: 'bielik', chat: async (url, body) => { sent = body; return { message: { content: '{}' } } } })
  await llm.decide('Jak go szukasz?', '', ['Bot: Nie mam węgla.'])
  assert.match(sent.messages[1].content, /Bot: Nie mam węgla\.\nZdanie gracza/)
})
