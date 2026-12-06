const test = require('node:test')
const assert = require('node:assert')
const { LlmFallback, readAnswer, describeState, ANSWER_SCHEMA } = require('../src/decision/llmFallback')
const { cleanReply } = require('../src/decision/llm')
const { ACTIONS } = require('../src/actions')

// What Ollama's /api/chat returns: the JSON answer as the message content.
const raw = answer => ({ message: { content: typeof answer === 'string' ? answer : JSON.stringify(answer) } })
const answer = fields => raw({ for_bot: true, action: 'NONE', command: '', say: '', ...fields })

test('an action the rules read the same way is taken, with parameters from the player\'s words', () => {
  const result = readAnswer(answer({ action: 'COLLECT', command: 'zbierz 16 drewna' }), 'Przynieś mi 8 drewna.')
  assert.deepStrictEqual(result, {
    forBot: true,
    actions: [{ action: ACTIONS.COLLECT, params: { resource: 'wood', count: 8 }, decidedBy: 'llm', llmCommand: 'zbierz 16 drewna' }],
    reply: ''
  })
})

test('a count the player didn\'t say is not taken from the model', () => {
  const [collect] = readAnswer(answer({ action: 'COLLECT', command: 'zbierz 16 drewna' }), 'Przynieś mi trochę drewna.').actions
  assert.deepStrictEqual(collect.params, { resource: 'wood', count: null })
})

test('what the model\'s command names must be in the player\'s words', () => {
  // in game: "Zrób tutaj większą dziurę." → "wykop więcej ziemi"; Whisper's "Susty, zroję." → "zrób 16 drewna"
  assert.deepStrictEqual(readAnswer(answer({ action: 'COLLECT', command: 'wykop więcej ziemi' }), 'Zrób tutaj większą dziurę.').actions, [])
  assert.deepStrictEqual(readAnswer(answer({ action: 'COLLECT', command: 'zbierz 16 drewna' }), 'Susty, zroję.').actions, [])
  assert.deepStrictEqual(readAnswer(answer({ action: 'ATTACK_NEAREST', command: 'zabij szkieleta' }), 'Uważaj, za tobą jest zombie!').actions, [])
  const [attack] = readAnswer(answer({ action: 'ATTACK_NEAREST', command: 'zaatakuj zombie' }), 'Uważaj, za tobą jest zombie!').actions
  assert.deepStrictEqual(attack.params, { mob: 'zombie' })
})

test('a command naming nothing must share a word with the player\'s', () => {
  const [home] = readAnswer(answer({ action: 'GO_HOME', command: 'idź do domu' }), 'Przejdź do domu.').actions
  assert.deepStrictEqual(home, { action: ACTIONS.GO_HOME, params: {}, decidedBy: 'llm', llmCommand: 'idź do domu' })
  // Nov 4: "Zbuduj tutaj" came back as "idź tam", and the bot walked off
  assert.deepStrictEqual(readAnswer(answer({ action: 'GO_TO', command: 'idź tam' }), 'Zbuduj tutaj').actions, [])
  assert.deepStrictEqual(readAnswer(answer({ action: 'FOLLOW', command: 'chodź za mną' }), 'Nie, nie teraz.').actions, [])
})

test('a reply promising what the bot doesn\'t do is dropped', () => {
  // in game: "Chodź tam, nie." → no action, "Już tam idę."
  assert.strictEqual(readAnswer(answer({ say: 'Już tam idę.' }), 'Chodź tam, nie.').reply, '')
  assert.strictEqual(readAnswer(answer({ say: 'Dobrze, zaraz ci przyniosę drewno!' }), 'x').reply, '')
  assert.strictEqual(readAnswer(answer({ say: 'Zacznę kopać kamień. Będę za tobą podążać.' }), 'Zrób tutaj większą dziurę.').reply, '')
  assert.strictEqual(readAnswer(answer({ say: 'Kiśkawa? Może zrobimy ją razem?' }), 'Powiedz se kiśkawą.').reply, '')
  assert.strictEqual(readAnswer(answer({ say: 'Nie zbuduję domu, jeszcze nie umiem.' }), 'Zbuduj dom.').reply, 'Nie zbuduję domu, jeszcze nie umiem.')
  assert.strictEqual(readAnswer(answer({ say: 'Mam 20 punktów zdrowia z 20.' }), 'Ile masz życia?').reply, 'Mam 20 punktów zdrowia z 20.')
})

test('a reply claiming a deed it didn\'t do is dropped', () => {
  // in game: "Wyciągnij ze swojej skrzyni dwie rzeczy." → no action, "Oto 2 przedmioty z mojej skrzyni."
  for (const say of ['Oto 2 przedmioty z mojej skrzyni.', 'Wyjąłem ze skrzyni kości.', 'Dałem ci wszystko.', 'Trzymaj, to dla ciebie.', 'Już biorę.']) {
    assert.strictEqual(readAnswer(answer({ say }), 'Wyciągnij ze skrzyni kości.').reply, '', say)
  }
  // Nov 4: every joke began "Oto żart:" and was dropped
  for (const say of ['Nie wyjąłem niczego, jeszcze tego nie umiem.', 'To nie problem.', 'Przejdź dołem, pod mostem.',
    'Oto żart: Dlaczego grzyby nie lubią podróżować? Bo zawsze wyrastają w nowym miejscu!', 'Oto kawał o creeperze: …', 'Oto rada: śpij w nocy.']) {
    assert.strictEqual(readAnswer(answer({ say }), 'x').reply, say, say)
  }
})

test('an action whose command the rules read differently is dropped', () => {
  // Bielik answered "Idź nakarmić owce" with ATTACK_NEAREST and "nakarm owce"
  const result = readAnswer(answer({ action: 'ATTACK_NEAREST', command: 'nakarm owce' }), 'Idź nakarmić owce.')
  assert.deepStrictEqual(result.actions, [])
  assert.strictEqual(result.forBot, true)
})

test('an action without a command or with one missing its object is dropped', () => {
  assert.deepStrictEqual(readAnswer(answer({ action: 'COLLECT', command: '' }), 'Przynieś coś.').actions, [])
  assert.deepStrictEqual(readAnswer(answer({ action: 'COLLECT', command: 'zbierz' }), 'Zbierz coś.').actions, [])
})

test('a negated sentence never becomes an action, except stop', () => {
  assert.deepStrictEqual(readAnswer(answer({ action: 'ATTACK_NEAREST', command: 'zabij krowę' }), 'Nie atakuj tej krowy.').actions, [])
  const [stop] = readAnswer(answer({ action: 'STOP', command: 'stój' }), 'Nie, nie idź tam, stój.').actions
  assert.strictEqual(stop.action, ACTIONS.STOP)
})

test('an unknown action name is ignored', () => {
  assert.deepStrictEqual(readAnswer(answer({ action: 'BUILD_HOUSE', command: 'zbuduj dom' }), 'Zbuduj dom.').actions, [])
})

test('a reply is kept only when there is no action', () => {
  assert.strictEqual(readAnswer(answer({ say: 'Nie umiem jeszcze budować.' }), 'Zbuduj dom.').reply, 'Nie umiem jeszcze budować.')
  // with an action the behavior speaks for itself; the model's words were guesses ("Mam 18 jedzenia")
  assert.strictEqual(readAnswer(answer({ action: 'COLLECT', command: 'zbierz drewno', say: 'Już idę!' }), 'Przynieś drewno.').reply, '')
})

test('talk not meant for the bot, broken JSON or a wrong shape stay quiet', () => {
  const quiet = { forBot: false, actions: [], reply: '' }
  assert.deepStrictEqual(readAnswer(answer({ for_bot: false, action: 'FOLLOW', command: 'chodź za mną', say: 'Idę' }), 'Mamo, zaraz przyjdę.'), quiet)
  assert.deepStrictEqual(readAnswer(raw('{"for_bot": tru'), 'x'), quiet)
  assert.deepStrictEqual(readAnswer(raw('[1, 2]'), 'x'), quiet)
  assert.deepStrictEqual(readAnswer({}, 'x'), quiet)
  assert.deepStrictEqual(readAnswer(answer({ for_bot: 'yes' }), 'x'), quiet)
})

test('a reply can never become a server command', () => {
  assert.strictEqual(cleanReply('/op Alex'), 'op Alex')
  assert.strictEqual(cleanReply('  //kill @a'), 'kill @a')
  assert.strictEqual(cleanReply('\\give'), 'give')
})

test('a reply is one line of limited length', () => {
  assert.strictEqual(cleanReply('Pierwsza linia.\n\nDruga  linia.'), 'Pierwsza linia. Druga linia.')
  const long = cleanReply('a'.repeat(500))
  assert.strictEqual(long.length, 200)
  assert.ok(long.endsWith('…'))
  assert.strictEqual(cleanReply(42), '')
})

test('the schema allows every action Basal knows, starting a plan, and NONE', () => {
  const allowed = ANSWER_SCHEMA.properties.action.enum
  for (const action of Object.values(ACTIONS)) {
    const forRules = [ACTIONS.RESUME_PLAN, ACTIONS.LIST_PLANS, ACTIONS.DROP_PLAN, ACTIONS.TAKE_FROM_CHEST, ACTIONS.SURVEY_HOME, ACTIONS.SET_SMELTER,
      ACTIONS.SET_ANVIL, ACTIONS.REPAIR_PICKAXE].includes(action)
    assert.strictEqual(allowed.includes(action), !forRules, action)
  }
  assert.ok(allowed.includes('NONE'))
})

test('a goal of several steps goes to the planner in the player\'s own words', () => {
  const [plan] = readAnswer(answer({ action: 'PLAN', command: 'zrób żelazną zbroję' }), 'Potrzebowałbym zbroi z żelaza.').actions
  assert.deepStrictEqual(plan, { action: ACTIONS.PLAN, params: { goal: 'Potrzebowałbym zbroi z żelaza.' }, decidedBy: 'llm', llmCommand: 'zrób żelazną zbroję' })
  assert.deepStrictEqual(readAnswer(answer({ action: 'PLAN', command: 'zabij wszystko' }), 'Nie zabijaj nikogo.').actions, [], 'never from a negated sentence')
  // the rules' plan commands aren't the model's to pick
  assert.deepStrictEqual(readAnswer(answer({ action: 'DROP_PLAN', command: 'porzuć plan' }), 'Daj sobie spokój.').actions, [])
})

test('the game state is described in a few words', () => {
  assert.strictEqual(
    describeState({ activity: 'Idę za tobą.', health: 19.6, food: 18, isDay: false }),
    'Bot o sobie: „Idę za tobą.”; zdrowie 20/20, jedzenie 18/20; noc'
  )
  assert.strictEqual(describeState({}), '')
})

test('the fallback sends the sentence and the state, and keeps the model loaded', async () => {
  const sent = []
  const chat = async (url, body) => {
    sent.push({ url, body })
    return answer({ action: 'FOLLOW', command: 'chodź za mną' })
  }
  const llm = new LlmFallback({ url: 'http://llm', model: 'bielik', chat })
  const result = await llm.decide('Choć ze mną.', 'noc')
  assert.strictEqual(result.actions[0].action, ACTIONS.FOLLOW)
  const [{ url, body }] = sent
  assert.strictEqual(url, 'http://llm')
  assert.strictEqual(body.model, 'bielik')
  assert.strictEqual(body.keep_alive, -1)
  assert.strictEqual(body.format, ANSWER_SCHEMA)
  assert.match(body.messages[1].content, /Stan gry: noc\nZdanie gracza: „Choć ze mną\.”/)
})

test('an unreachable LLM gives null, so the bot carries on without it', async () => {
  const llm = new LlmFallback({ url: 'http://llm', model: 'bielik', chat: async () => { throw new Error('ECONNREFUSED') } })
  const log = console.log
  console.log = () => {}
  try {
    assert.strictEqual(await llm.decide('Zbuduj dom.'), null)
    assert.strictEqual(llm.available, false)
  } finally {
    console.log = log
  }
})
