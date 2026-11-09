const { ACTIONS } = require('../actions')
const { parseCommand, isIncomplete } = require('../commands/chatParser')
const { summarize } = require('../inventory')
const { polishName } = require('../itemNames')
const { ollamaChat } = require('../decision/llmFallback')
const { describePosition, describeNearby, placeName } = require('../behaviors/info')
const { isNaturalTerrain } = require('../resources')
const { recipesOf } = require('../recipes')
const world = require('../world')
const { isHuntable, MOBS } = require('../mobs')
const { nearestHome, describeContents } = require('../homeContents')
const { dropSource } = require('../animalDrops')

const TIMEOUT_MS = 30000
const NUM_CTX = 4096
const MAX_STEPS = 10
const MAX_INVENTORY_LINES = 30
const HUNT_SIGHT = 48

// Commands a plan step may be: ones that do a piece of work and finish. Not the modes (follow,
// stay, stop), the answers, or the plan commands themselves.
const STEP_ACTIONS = new Set([
  ACTIONS.COLLECT, ACTIONS.CRAFT, ACTIONS.SMELT, ACTIONS.HARVEST, ACTIONS.GIVE, ACTIONS.STORE, ACTIONS.TAKE_FROM_CHEST,
  ACTIONS.EQUIP_BEST, ACTIONS.GO_HOME, ACTIONS.COME_HERE, ACTIONS.ATTACK_NEAREST, ACTIONS.SHOOT_BOW,
  ACTIONS.SLEEP, ACTIONS.RECOVER_ITEMS, ACTIONS.SET_SPAWN
])

// Plans written by the local LLM (doc/agent.md, build order steps 2–4): given the goal and the
// game state, it lists short Polish commands, one per step, as the player would say them. Each must
// be read by the rules as one of STEP_ACTIONS with everything it needs ("zbierz" without what is
// dropped), and the parameters are the rules', never the model's. Code decides when a step is done
// (src/plans/planRunner.js). After a failed step it is asked again, with what happened, for the rest.
// doable(step) → false for a step the bot can't carry out although the rules read it ("zbierz 3
// patyki": sticks are no block); those go back to the model once, with why. A string instead of
// false says what is missing in the world ("nie widzę w pobliżu: owca"): then there is no plan, the
// bot says that — asked again, the model left the wool out of a bed and planned it anyway (Nov 4).
class Planner {
  constructor ({ url, model, numCtx = NUM_CTX, timeoutMs = TIMEOUT_MS, chat = ollamaChat, doable = () => true }) {
    this.url = url
    this.model = model
    this.numCtx = numCtx
    this.timeoutMs = timeoutMs
    this.chat = chat
    this.doable = doable
  }

  // goal: the player's words; state: describeForPlanning(); history: what was done and what failed,
  // for a repair (repairNote). → { name, steps, dropped, reply } or null when the LLM is unreachable.
  async plan ({ goal, state, history = '' }) {
    try {
      const messages = [{ role: 'system', content: PLAN_PROMPT }, { role: 'user', content: planRequest(goal, state, history) }]
      let result = await this.ask(messages)
      if (result.missing.length > 0) {
        const commands = [...new Set(result.missing.map(m => m.command))].join(', ')
        const why = [...new Set(result.missing.map(m => m.why))].join(', ')
        return { ...result, steps: [], reply: `Do tego potrzebuję: ${commands} — a ${why}.` }
      }
      if (result.dropped.length > 0) {
        // One more go, told what it can't do: in a trial it planned "zbierz 3 nici" and "zbierz 3 deski".
        messages.push({ role: 'assistant', content: result.raw }, { role: 'user', content: dropNote(result.dropped) })
        const again = await this.ask(messages)
        if (again.steps.length > 0 && again.dropped.length <= result.dropped.length) result = again
      }
      return withGoalStep(result, goal, this.doable)
    } catch (err) {
      console.log(`Planning failed: ${err.message}`)
      return null
    }
  }

  async ask (messages) {
    const raw = await this.chat(this.url, {
      model: this.model,
      messages,
      format: PLAN_SCHEMA,
      stream: false,
      keep_alive: -1,
      options: { num_ctx: this.numCtx, temperature: 0.2 }
    }, this.timeoutMs)
    return readPlan(raw, this.doable)
  }
}

// A goal the rules read as a step ("zrób łóżko") ends the plan: in a trial the model listed three
// sheep to kill and stopped there. Only the part before ";" — after it comes what was missing.
function withGoalStep (result, goal, doable) {
  const words = goal.split(';')[0].trim()
  const parsed = parseCommand(words)
  if (result.steps.length === 0 || !parsed || !STEP_ACTIONS.has(parsed.action) || isIncomplete(parsed) || doable(parsed) !== true) return result
  const last = result.steps[result.steps.length - 1]
  if (last.action === parsed.action && JSON.stringify(last.params) === JSON.stringify(parsed.params)) return result
  return { ...result, steps: [...result.steps, { goal: words.replace(/[.!]+$/, ''), action: parsed.action, params: parsed.params }] }
}

function dropNote (dropped) {
  return `Tych kroków bot nie wykona: ${dropped.map(step => `„${step}”`).join(', ')} — to nie są polecenia z listy, dotyczą rzeczy, ` +
    'których nie da się wykopać ani zebrać ze świata, albo zwierząt, których bot nie widzi w pobliżu. Rozpisz plan jeszcze raz, ' +
    'tylko z wykonalnych kroków; jeśli bez nich się nie da, zwróć pustą listę i powiedz w say, czego brakuje.'
}

const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    steps: { type: 'array', items: { type: 'string' }, maxItems: MAX_STEPS },
    say: { type: 'string' }
  },
  required: ['name', 'steps', 'say']
}

const PLAN_PROMPT = [
  'Jesteś planistą MineBota, bota-towarzysza w Minecrafcie (Java Edition). Rozpisujesz cel gracza na kroki.',
  'Każdy krok to jedno krótkie polecenie po polsku, takie jak powiedziałby je gracz, z liczbą i nazwą rzeczy. Bot rozumie tylko takie polecenia:',
  '- zbieranie i kopanie: „zetnij 6 drewna”, „wykop 3 kamienia”, „wykop 3 żelaza”, „wykop 4 węgla”, „wykop 2 diamenty”, „zbierz 8 piasku”',
  '- robienie przedmiotów: „zrób drewniany kilof”, „zrób 16 pochodni”, „zrób piec”, „zrób łóżko”, „zrób żelazny hełm”',
  '- przetapianie w piecu: „przetop żelazo”, „przetop złoto”, „upiecz mięso”, „zrób węgiel drzewny”',
  '- polowanie: „zabij krowę”, „zabij owcę”, „zabij świnię”; „zbierz plony” (dojrzałe zboże i warzywa z grządek)',
  '- branie ze skrzyni w domu: „weź 12 węgla ze skrzyni”, „weź 24 sztabki żelaza ze skrzyni”',
  '- „załóż zbroję”, „daj mi …”, „odłóż rzeczy do skrzyni”, „wróć do domu”, „chodź do mnie”, „idź spać”',
  'Bot sam robi deski, patyki i stół rzemieślniczy, gdy craftuje, sam stawia piec, gdy przetapia, i sam robi pochodnie, gdy kopie pod ziemią — nie rozpisuj tego.',
  'Skórę bot zdobywa sam, idąc szukać krów i koni: „przynieś 8 skóry” (to jedyne polowanie na zwierzęta, których nie widać).',
  'Zbierać i kopać można tylko bloki ze świata (drewno, kamień, rudy, piasek, ziemię). Reszta jest z czegoś innego: wełna i baranina z owiec („zabij owcę”, 1 wełna z owcy), nici z pająków („zabij pająka”), skóra i wołowina z krów („zabij krowę”), deski i patyki robi sam z drewna.',
  'Wiedza o grze: drewniany kilof kopie kamień i węgiel, ale żelaza nie; żelazo wymaga kamiennego kilofa (3 kamienia), diamenty i złoto żelaznego. Żelazo i złoto po wykopaniu trzeba przetopić na sztabki; piec potrzebuje opału — weź 2 węgla. Łóżko: 3 wełny i 3 deski. Łuk: 3 patyki i 3 nici. Jedno narzędzie to 2 patyki i 1–3 sztuki materiału, zbroja żelazna to 24 sztabki.',
  'Zasady: sprawdź ekwipunek i nie rób tego, co bot już ma (narzędzi też); najpierw potrzebne narzędzia, potem materiały, na końcu sam cel; najwyżej 10 kroków.',
  'Jeśli w stanie gry jest „Dom”, bot jest blisko domu i może korzystać z tego, co tam jest: piec i stół rzemieślniczy już są (nie rób ich i nie zbieraj na nie materiałów), opał w piecu się liczy (nie kop węgla, jeśli opału starczy: 1 węgiel przetapia 8 sztuk), a to, co leży w skrzyniach, weź poleceniem „weź … ze skrzyni”, zamiast kopać albo robić od nowa. To, co jest w domu, nie jest jeszcze w ekwipunku.',
  'Polować możesz tylko na zwierzęta i potwory, które bot widzi (lista po „Widzę” w stanie gry). Jeśli potrzebnego nie widać, nie planuj polowania: zwróć pustą listę i powiedz w say, czego brakuje i skąd to wziąć.',
  'Przykład — cel „zrób żelazny kilof”, bot ma drewniany kilof i drewno: ["wykop 3 kamienia", "zrób kamienny kilof", "wykop 3 żelaza", "wykop 2 węgla", "przetop żelazo", "zrób żelazny kilof"].',
  'Przykład — cel „zrób łóżko”, bot ma 5 drewna i widzi 3 owce: ["zabij owcę", "zabij owcę", "zabij owcę", "zrób łóżko"].',
  'Przykład — cel „zrób łuk”, bot nie widzi pająków: [] i say „Do łuku potrzebuję 3 nici, a nici mają pająki — nie widzę żadnego w pobliżu.”.',
  'Bot nie umie jeszcze budować ani stawiać bloków. Jeśli celu nie da się osiągnąć tymi poleceniami, zwróć pustą listę kroków i w say powiedz krótko, czego bot nie umie. W pozostałych przypadkach say: jedno krótkie zdanie w czasie przyszłym, co bot zrobi.',
  'name: krótka nazwa celu w mianowniku, np. „żelazny kilof”, „łóżko”, „zapas jedzenia”.'
].join('\n')

function planRequest (goal, state, history) {
  return `${state}\n${history ? `${history}\n` : ''}Cel gracza: „${goal}”`
}

// The model's answer → { name, steps: [{ goal, action, params }], dropped: [commands], reply, raw }.
function readPlan (raw, doable = () => true) {
  const content = raw?.message?.content ?? ''
  let answer
  try {
    answer = JSON.parse(content)
  } catch {
    return { name: '', steps: [], dropped: [], missing: [], reply: '', raw: content }
  }
  const commands = Array.isArray(answer?.steps) ? answer.steps.filter(step => typeof step === 'string').slice(0, MAX_STEPS) : []
  const steps = []
  const dropped = []
  const missing = [] // { command, why }: steps the world doesn't allow now ("zabij owcę" with no sheep in sight)
  for (const command of commands) {
    const parsed = parseCommand(command.trim())
    const verdict = parsed && STEP_ACTIONS.has(parsed.action) && !isIncomplete(parsed) ? doable(parsed) : false
    if (verdict === true) {
      steps.push({ goal: command.trim().replace(/[.!]+$/, ''), action: parsed.action, params: parsed.params })
      continue
    }
    dropped.push(command)
    if (typeof verdict === 'string') missing.push({ command: command.trim().replace(/[.!]+$/, ''), why: verdict })
  }
  const text = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().replace(/^[/\\\s]+/, '').slice(0, 200) : ''
  return { name: text(answer?.name).slice(0, 40), steps, dropped, missing, reply: text(answer?.say), raw: content }
}

// A hunt only for a kind of mob in sight (48 blocks): the planner planned sheep and cows that weren't there.
function canHunt (bot, step) {
  return huntProblem(bot, step) === null
}

// → null, or what's wrong: "nie widzę w pobliżu: owca".
function huntProblem (bot, { action, params }) {
  if (action !== ACTIONS.ATTACK_NEAREST || !params.mob) return null
  if (world.nearestEntity(bot, entity => isHuntable(entity, params.mob), HUNT_SIGHT) !== null) return null
  return `nie widzę w pobliżu: ${MOBS[params.mob].label}`
}

// Whether the bot can carry out a step the rules read: collecting named things only when one of
// them is a natural block (Collect mines nothing else), crafting only what has a recipe.
function stepDoable (registry, { action, params }) {
  if (action === ACTIONS.COLLECT && params.items) return Boolean(dropSource(params.items)) || params.items.some(name => registry.blocksByName[name] && isNaturalTerrain(name))
  if (action === ACTIONS.CRAFT && params.items) return params.items.some(name => recipesOf(registry, name).length > 0) // not "uncrafting" a block
  return true
}

// What the planner knows of the game: where the bot is, what it carries and wears, the places it
// knows, what is in the home it is near, what is around, and what it is busy with.
function describeForPlanning ({ bot, places, homes, activity = '' }) {
  const carried = summarize(bot.inventory.items())
  const lines = carried.slice(0, MAX_INVENTORY_LINES).map(({ name, count }) => `${count}× ${polishName(name) ?? name}`)
  const worn = [5, 6, 7, 8].map(slot => bot.inventory.slots[slot]).filter(Boolean).map(item => polishName(item.name) ?? item.name)
  const known = (places?.all() ?? []).map(place => placeName(place.name))
  const home = nearestHome({ bot, places, homes })
  const inHome = home ? describeContents(home.contents) : ''
  return [
    describePosition(bot),
    `Ekwipunek: ${lines.length > 0 ? lines.join(', ') : 'pusty'}.`,
    worn.length > 0 ? `Ma na sobie: ${worn.join(', ')}.` : 'Nie ma zbroi.',
    `Zdrowie ${Math.round(bot.health)}/20, jedzenie ${Math.round(bot.food)}/20, ${bot.time?.isDay === false ? 'noc' : 'dzień'}.`,
    known.length > 0 ? `Zna miejsca: ${known.join(', ')}.` : 'Nie zna żadnych miejsc.',
    inHome ? `Dom (${Math.round(home.distance)} bloków stąd): ${inHome}.` : '',
    describeNearby(bot),
    activity ? `Teraz: ${activity}` : ''
  ].filter(Boolean).join('\n')
}

// For a repair: the steps done, the one that failed and why, if the behavior said ("nie mam dość
// dobrego kilofa").
function repairNote (plan, failedIndex) {
  const done = plan.steps.filter(step => step.status === 'done').map(step => step.goal)
  const failed = plan.steps[failedIndex]
  return [
    done.length > 0 ? `Zrobione kroki: ${done.join('; ')}.` : 'Żaden krok nie jest jeszcze zrobiony.',
    `Nie udał się krok: „${failed?.goal}” (po dwóch próbach)${failed?.why ? `, bo: ${failed.why}` : ''}. ` +
      'Rozpisz od nowa resztę drogi do celu, inaczej niż dotąd, z tym, co bot ma teraz.'
  ].join('\n')
}

module.exports = { Planner, readPlan, stepDoable, canHunt, huntProblem, describeForPlanning, repairNote, PLAN_SCHEMA, PLAN_PROMPT, STEP_ACTIONS }
