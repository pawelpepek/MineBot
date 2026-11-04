const { ACTIONS } = require('../actions')
const { parseCommand, paramsFor, isNegated, isIncomplete, normalize } = require('../commands/chatParser')
const { OPTIONS } = require('./basalOptions')

const TIMEOUT_MS = 20000 // a cold model loads in ~9 s (Bielik 11B on the RTX 3060); a warm answer takes ~0.5 s
const NUM_CTX = 4096
const MAX_REPLY_LENGTH = 200 // one chat line, with room to spare under the 256-character limit
const NONE = 'NONE'

// The LLM fallback (doc/architecture.md#llm): a sentence that neither Basal nor the rules turned into
// a command goes to a local LLM (Ollama), which may pick one leaf and/or say something back.
//  - It chooses from the action list only; Ollama's `format` constrains the answer to a JSON schema
//    and readAnswer() checks it again. The LLM also writes the action as a short Polish command
//    ("zbierz 16 drewna"): the rules must read that as the same action, the thing it names must be
//    in the player's own words, and the parameters come from those words — never from the model.
//  - Listening is always on, so most of what reaches it is room talk: `for_bot` false means stay quiet.
//  - One action at most: the task manager runs one command task at a time, so a multi-step scenario
//    waits for the agent's plan executor (doc/agent.md).
class LlmFallback {
  constructor ({ url, model, numCtx = NUM_CTX, timeoutMs = TIMEOUT_MS, chat = ollamaChat }) {
    this.url = url
    this.model = model
    this.numCtx = numCtx
    this.timeoutMs = timeoutMs
    this.chat = chat
    this.available = true
  }

  // Loads the model into VRAM and keeps it there, so the first command doesn't wait for the load.
  warmUp () {
    return this.chat(this.url, { model: this.model, messages: [], keep_alive: -1 }, this.timeoutMs)
      .then(() => console.log(`LLM ${this.model} loaded`))
      .catch(err => console.log(`LLM ${this.model} not loaded (${err.message})`))
  }

  // text: what the player said; state: a short description of the game (describeState);
  // history: the fresh exchanges before it, "Gracz: …" / "Bot: …" (src/decision/dialogue.js).
  // → { forBot, actions: [] or [{ action, params, decidedBy: 'llm' }], reply, ms }, or null when the LLM is unreachable.
  async decide (text, state = '', history = []) {
    const started = Date.now()
    let raw
    try {
      raw = await this.chat(this.url, {
        model: this.model,
        messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: userMessage(text, state, history) }],
        format: ANSWER_SCHEMA,
        stream: false,
        keep_alive: -1,
        options: { num_ctx: this.numCtx, temperature: 0.2 }
      }, this.timeoutMs)
      if (!this.available) console.log('LLM is back')
      this.available = true
    } catch (err) {
      if (this.available) console.log(`LLM unavailable (${err.message})`)
      this.available = false
      return null
    }
    return { ...readAnswer(raw, text), ms: Date.now() - started }
  }
}

// What the model may pick: Basal's actions, a recipe question, and starting a plan. Resuming, listing
// and dropping plans are left to the rules ("kontynuuj plan" has the word "plan" in it).
const LLM_OPTIONS = {
  ...Object.fromEntries(Object.values(ACTIONS).filter(action => OPTIONS[action]).map(action => [action, OPTIONS[action]])),
  [ACTIONS.RECIPE]: 'Pytanie, jak zrobić jakiś przedmiot albo z czego się go robi; bot poda przepis z gry, command: „jak zrobić <przedmiot>”',
  [ACTIONS.PLAN]: 'Cel, który wymaga kilku poleceń po kolei, a nie jednego (np. "zrób sobie żelazną zbroję" bez żelaza, "przygotuj się na noc", "zdobądź łuk", "zrób łóżko"); bot ułoży plan sam, command: cel słowami gracza'
}
const ACTION_NAMES = [...Object.keys(LLM_OPTIONS), NONE]

// Property order is generation order: deciding whether it is for the bot comes first.
const ANSWER_SCHEMA = {
  type: 'object',
  properties: {
    for_bot: { type: 'boolean' },
    action: { type: 'string', enum: ACTION_NAMES },
    command: { type: 'string' },
    say: { type: 'string' }
  },
  required: ['for_bot', 'action', 'command', 'say']
}

// Static, so Ollama keeps it in its prompt cache; only the user message changes between calls.
const SYSTEM_PROMPT = [
  'Jesteś MineBotem, botem-towarzyszem gracza w Minecrafcie (Java Edition). Mówisz po polsku, krótko i rzeczowo.',
  'Mikrofon gracza jest włączony cały czas, więc słyszysz też rozmowy w pokoju, które nie są do ciebie.',
  'Dostajesz zdanie, którego nie rozpoznały prostsze reguły, a czasem też ostatnią rozmowę z graczem z kilku minut: to tło, odpowiadasz tylko na ostatnie zdanie. Odpowiedz w JSON:',
  '- for_bot: true, gdy zdanie jest skierowane do ciebie (bota): polecenie, pytanie, prośba o żart albo o radę w grze, także pytanie o to, co przed chwilą powiedziałeś albo robisz („jak go szukasz?”, „a czemu?”). Rozmowa z innymi ludźmi, komentarze do gry, przekleństwa, okrzyki, zdania urwane albo bez sensu: false.',
  `- action: jedna akcja z listy poniżej, jeśli gracz chce, żebyś coś zrobił, i któraś akcja naprawdę do tego pasuje; w przeciwnym razie ${NONE}. Nie wybieraj akcji, gdy for_bot jest false albo gdy gracz mówi, żebyś czegoś nie robił. Pytania o to, co masz w ekwipunku: REPORT_INVENTORY (nie znasz swojego ekwipunku, nie zgaduj go).`,
  '- command: przy wybranej akcji krótkie polecenie po polsku z liczbą i nazwą rzeczy, tak jak powiedziałby je gracz, np. „zbierz 16 drewna”, „daj mi chleb”, „zrób 4 pochodnie”, „zabij krowę”; bez akcji pusty tekst.',
  `- say: tylko gdy action jest ${NONE} i for_bot jest true: jedno lub dwa krótkie zdania do gracza (odpowiedź, żart, rada). Gdy gracz chce czegoś, czego żadna akcja nie robi (np. budowania, karmienia zwierząt), powiedz krótko, że tego jeszcze nie umiesz — nie obiecuj, że to zrobisz. Na pytania o twoje zdrowie, jedzenie albo porę dnia odpowiedz z „Stan gry”, bez akcji. Nie zmyślaj faktów o grze ani o sobie; o swoim stanie wiesz tylko to, co jest w „Stan gry”. Nie podawaj przepisów z pamięci (na pytanie, jak coś zrobić, wybierz RECIPE) i nie mów, że coś zrobiłeś albo dajesz, gdy nie wybrałeś akcji. W pozostałych przypadkach pusty tekst.`,
  '',
  'Akcje:',
  ...Object.entries(LLM_OPTIONS).map(([action, label]) => `${action}: ${label}`)
].join('\n')

// The game state the model may talk about: what the bot is doing, its health and food, day or night.
function describeState ({ activity, health, food, isDay }) {
  const parts = []
  if (activity) parts.push(`Bot o sobie: „${activity}”`)
  if (health !== undefined) parts.push(`zdrowie ${Math.round(health)}/20, jedzenie ${Math.round(food)}/20`)
  if (isDay !== undefined) parts.push(isDay ? 'dzień' : 'noc')
  return parts.join('; ')
}

function userMessage (text, state, history = []) {
  const talk = history.length > 0 ? `Ostatnia rozmowa (od najstarszego):\n${history.join('\n')}\n` : ''
  return `${state ? `Stan gry: ${state}\n` : ''}${talk}Zdanie gracza: „${text}”`
}

// Validates the model's answer; anything off-schema counts as "not for the bot".
// A negated sentence ("nie atakuj go") never becomes an action, as with Basal and the rules.
function readAnswer (raw, text) {
  const quiet = { forBot: false, actions: [], reply: '' }
  let answer
  try {
    answer = JSON.parse(raw?.message?.content ?? '')
  } catch {
    return quiet
  }
  if (typeof answer !== 'object' || answer === null || answer.for_bot !== true) return quiet

  let reply = cleanReply(answer.say)
  let actions = []
  const action = typeof answer.action === 'string' && LLM_OPTIONS[answer.action] ? answer.action : null
  if (action && (!isNegated(text) || action === ACTIONS.STOP)) {
    // The rules must read the model's command as the same action: "Idź nakarmić owce" came back as
    // ATTACK_NEAREST with "nakarm owce", which no rule reads as an attack. A wrong leaf is worse than none.
    const command = typeof answer.command === 'string' ? answer.command.trim() : ''
    // A goal of several steps: the planner gets the player's own sentence, so nothing is the model's
    // but the choice to plan (src/plans/planner.js writes the steps, the rules check each of them).
    if (action === ACTIONS.PLAN) {
      return { forBot: true, actions: [{ action, params: { goal: text }, decidedBy: 'llm', llmCommand: command }], reply: '' }
    }
    const parsed = command ? parseCommand(command) : null
    // What the command names must be in the player's words too, and the parameters come from them:
    // Whisper's garbled "Susty, zroję." became "zrób 16 drewna" (planks), "Zrób tutaj większą dziurę"
    // "wykop więcej ziemi". The model maps the verb; the object and the count are the player's.
    let own = parsed?.action === action ? paramsFor(action, text) : null
    // A recipe only answers, from the game's data, nothing happens in the world: "Jaki jest skład?"
    // after "Jak zrobić kompostownik?" may take the item from the talk.
    if (action === ACTIONS.RECIPE && own && !own.items) own = parsed.params
    // A command naming nothing must share a word with the player's: "Zbuduj tutaj" came back as "idź tam"
    // and the bot walked off (Nov 4); "Przejdź do domu" → "idź do domu" shares "domu".
    const tied = action === ACTIONS.RECIPE || !objectOf(parsed?.params).every(value => value === null) || sharesWord(text, command)
    if (own && tied && sameObject(parsed.params, own)) {
      const chosen = { action, params: own, decidedBy: 'llm', llmCommand: command }
      if (!isIncomplete(chosen)) actions = [chosen]
    }
  }
  // A behavior says what it does itself; the model's words next to it were promises or guesses ("Mam 18 jedzenia").
  if (actions.length > 0 || promises(reply)) reply = ''
  return { forBot: true, actions, reply }
}

// What a command acts on, as the parsers give it: a resource, items, a mob, a category…
const OBJECT_KEYS = ['resource', 'items', 'ores', 'food', 'category', 'mob', 'metal', 'charcoal', 'all', 'home']

function objectOf (params) {
  return OBJECT_KEYS.map(key => params?.[key] ?? null)
}

// Words of three or more letters, compared by their first four ("domu"/"domu", "chodz"/"chodzmy");
// words that say nothing of what to do don't count.
const FILLER = new Set(['nie', 'sie', 'tak', 'jak', 'ale', 'juz', 'tez', 'ten', 'tego', 'teraz', 'prosze', 'mnie', 'jest', 'jestes', 'bot', 'minebot'])

function sharesWord (a, b) {
  const stems = text => normalize(text).split(' ').filter(word => word.length >= 3 && !FILLER.has(word)).map(word => word.slice(0, 4))
  const theirs = new Set(stems(b))
  return stems(a).some(stem => theirs.has(stem))
}

// The model's command names nothing ("idź do domu", "zaatakuj"), or the same thing as the player did.
function sameObject (modelParams, ownParams) {
  const model = objectOf(modelParams)
  return model.every(value => value === null) || JSON.stringify(model) === JSON.stringify(objectOf(ownParams))
}

// "Już tam idę." without an action: Bielik promised what it didn't do, against the prompt ("Zacznę kopać
// kamień.", "Podzielę się z tobą.", "Może zrobimy ją razem?" too). A reply with a first-person action
// verb is dropped unless "nie" precedes it.
const PROMISE = /(?<!\bnie )\b(ide|pojde|przyjde|lece|biegne|pobiegne|ruszam|wracam|wroce|robie|zrobie|przyniose|zbiore|wykopie|zetne|zbuduje|atakuje|zaatakuje|zabije|daje|dam|oddam|czekam|poczekam|zostaje|zostane|prowadze|zaprowadze|nakarmie|posadze|zasadze|upieke|przetopie|schowam|odloze|bede|zaczne|zaczynam|musze|sprobuje|poszukam|szukam|znajde|pomoge|podziele|zrobimy|zbudujemy|idziemy|pojdziemy|wyjmuje|wyciagam|biore|podaje)\b/
// Deeds it claims without an action: "Oto 2 przedmioty z mojej skrzyni." took nothing out (Nov 2),
// nor did "Wyjąłem…" or "Dałem ci…": handing over ("oto", "trzymaj") and a first-person past tense
// (-łem/-łam after a vowel, so "problem" isn't one; nor are "kołem", "dołem", "stołem", "polem", "celem").
// "Oto żart: …" hands over words, not things: every joke on Nov 4 started so and was dropped.
const CLAIM = /^(oto|trzymaj)\b(?!\s+(zart|kawal|dowcip|zagadk|ciekawostk|rad[ay]?|przepis|odpowiedz|wierszyk|historyjk)\w*\b)|(?<!\bnie )\b(?!(kolem|dolem|stolem|polem|celem)\b)\w*[aeiouy]l[ae]m\b/

function promises (reply) {
  const said = normalize(reply)
  return PROMISE.test(said) || CLAIM.test(said)
}

// LLM text goes only to speech and chat (CLAUDE.md). The bot is op, so a reply starting with "/"
// would run as a server command: leading slashes are stripped, and the reply is one short line.
function cleanReply (say) {
  if (typeof say !== 'string') return ''
  const line = say.replace(/\s+/g, ' ').trim().replace(/^[/\\\s]+/, '')
  return line.length > MAX_REPLY_LENGTH ? line.slice(0, MAX_REPLY_LENGTH - 1) + '…' : line
}

async function ollamaChat (url, body, timeoutMs) {
  const response = await fetch(`${url}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs)
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`)
  return response.json()
}

module.exports = { LlmFallback, readAnswer, cleanReply, describeState, ANSWER_SCHEMA, SYSTEM_PROMPT, userMessage, ollamaChat }
