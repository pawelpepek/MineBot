const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const registry = require('minecraft-data')('1.21.11')
const { ACTIONS } = require('../src/actions')
const { holds } = require('../src/plans/conditions')
const { PlanStore } = require('../src/plans/planStore')
const { PlanRunner, MAX_ATTEMPTS, MAX_REPAIRS } = require('../src/plans/planRunner')
const { Planner, readPlan, stepDoable, canHunt, huntProblem, describeForPlanning } = require('../src/plans/planner')
const { TaskManager } = require('../src/tasks/taskManager')
const { parseCommand } = require('../src/commands/chatParser')

const stack = (name, count = 1) => ({ name, count })
const keys = said => said.map(([key]) => key)
const settle = () => new Promise(resolve => setImmediate(resolve))

// Steps as the planner returns them (src/plans/planner.js readPlan).
const WOOD = { goal: 'zetnij 6 drewna', action: ACTIONS.COLLECT, params: { resource: 'wood', count: 6 } }
const PICKAXE = { goal: 'zrób drewniany kilof', action: ACTIONS.CRAFT, params: { items: ['wooden_pickaxe'], label: 'drewniany kilof', count: null } }
const STONE = { goal: 'wykop 3 kamienia', action: ACTIONS.COLLECT, params: { resource: 'stone', count: 3 } }
const HOME = { goal: 'wróć do domu', action: ACTIONS.GO_HOME, params: {} }

// A planner that answers from a list, one answer per call, and records what it was asked.
function fakePlanner (...answers) {
  const asked = []
  return {
    asked,
    plan: async request => {
      asked.push(request)
      const steps = answers.shift() ?? []
      return { name: 'kamienny kilof', steps, dropped: [], reply: steps.length ? '' : 'Tego nie umiem.' }
    }
  }
}

// A runner over an inventory the test changes, saying into `said`.
function runner ({ items = [], planner = fakePlanner([WOOD, PICKAXE, STONE]), store = new PlanStore(null) } = {}) {
  const said = []
  const bot = {
    registry,
    entity: { position: new Vec3(0, 64, 0) },
    game: { dimension: 'minecraft:overworld' },
    health: 20,
    food: 20,
    entities: {},
    inventory: { items: () => bot.items, slots: [] },
    items
  }
  const plans = new PlanRunner({ bot, say: (key, ...args) => said.push([key, ...args]), planner }, store)
  return { plans, bot, said, store, planner }
}

test('conditions count resources as the player means them, and nest', () => {
  const items = [stack('raw_iron', 2), stack('iron_ingot', 1), stack('oak_planks', 3)]
  assert.ok(holds({ anyOf: [{ resource: 'iron', count: 3 }] }, items, registry), 'raw iron and ingots are "żelazo"')
  assert.ok(!holds({ anyOf: [{ items: ['iron_ingot'], count: 3 }] }, items, registry))
  assert.ok(holds({ anyOf: [{ suffix: '_planks', count: 3 }] }, items, registry))
  assert.ok(holds({ anyOf: [{ allOf: [{ resource: 'iron', count: 3 }, { anyOf: [{ items: ['stick'], count: 2 }, { suffix: '_planks', count: 2 }] }] }] }, items, registry))
  assert.ok(!holds({ anyOf: [{ allOf: [{ resource: 'iron', count: 3 }, { items: ['stick'], count: 2 }] }] }, items, registry))
  assert.ok(!holds(null, items, registry), 'no condition: done only once the step ran')
})

const raw = answer => ({ message: { content: typeof answer === 'string' ? answer : JSON.stringify(answer) } })

test('the model\'s plan is read through the rules; what they can\'t read, or the bot can\'t do, is dropped', () => {
  const plan = readPlan(raw({
    name: 'Kamienny kilof',
    steps: ['zetnij 6 drewna.', 'wykop 3 kamienia', 'zbierz', 'stój', 'poleć na księżyc', 'wróć do domu'],
    say: '/op Alex'
  }))
  assert.deepStrictEqual(plan.steps.map(step => [step.goal, step.action]), [
    ['zetnij 6 drewna', ACTIONS.COLLECT], ['wykop 3 kamienia', ACTIONS.COLLECT], ['wróć do domu', ACTIONS.GO_HOME]
  ])
  assert.deepStrictEqual(plan.steps[0].params, { resource: 'wood', count: 6 }, 'the rules\' parameters')
  assert.deepStrictEqual(plan.dropped, ['zbierz', 'stój', 'poleć na księżyc'], 'incomplete, not a step, unknown')
  assert.strictEqual(plan.reply, 'op Alex', 'a reply never becomes a server command')
  assert.deepStrictEqual(readPlan(raw('{"steps": [')).steps, [])
  assert.deepStrictEqual(readPlan(raw({ steps: 'zetnij drewno' })).steps, [])
})

test('collecting only natural blocks and crafting only what has a recipe count as doable', () => {
  assert.ok(stepDoable(registry, { action: ACTIONS.COLLECT, params: { items: ['sand'] } }))
  assert.ok(!stepDoable(registry, { action: ACTIONS.COLLECT, params: { items: ['stick'] } }), 'sticks are made, not mined')
  assert.ok(!stepDoable(registry, { action: ACTIONS.COLLECT, params: { items: ['oak_planks'] } }), 'planks are a building block')
  assert.ok(stepDoable(registry, { action: ACTIONS.CRAFT, params: { items: ['bow'] } }))
  assert.ok(!stepDoable(registry, { action: ACTIONS.CRAFT, params: { items: ['diamond'] } }))
  assert.ok(stepDoable(registry, { action: ACTIONS.COLLECT, params: { resource: 'wood' } }))
})

test('the planner asks once more about steps it dropped, and ends the plan with the goal itself', async () => {
  const answers = [
    { name: 'kamień', steps: ['zbierz 3 patyki', 'zetnij 2 drewna'], say: '' },
    { name: 'kamień', steps: ['zetnij 2 drewna', 'zrób drewniany kilof'], say: '' }
  ]
  const sent = []
  const chat = async (url, body) => {
    sent.push(body.messages)
    return raw(answers.shift())
  }
  const doable = step => stepDoable(registry, step)
  const planner = new Planner({ url: 'http://llm', model: 'bielik', chat, doable })
  const result = await planner.plan({ goal: 'wykop 3 kamienia', state: 'Ekwipunek: pusty.' })
  assert.strictEqual(sent.length, 2)
  assert.match(sent[1].at(-1).content, /„zbierz 3 patyki”/, 'told which steps it can\'t do')
  assert.deepStrictEqual(result.steps.map(step => step.goal), ['zetnij 2 drewna', 'wykop 3 kamienia'],
    '"zrób drewniany kilof" needs item names (none loaded here); the goal comes last')
  assert.match(sent[0][1].content, /^Ekwipunek: pusty\.\nCel gracza: „wykop 3 kamienia”$/)
})

test('a plan is written by the LLM and runs step by step, done when the inventory says so', async () => {
  const { plans, bot, said, planner } = runner({ items: [stack('oak_log', 2)] })
  await plans.plan('zrób kamienny kilof')
  assert.deepStrictEqual(keys(said), ['planning', 'planStarted'])
  assert.deepStrictEqual(said[1], ['planStarted', 1, 'kamienny kilof', 3, ['zetnij 6 drewna', 'zrób drewniany kilof', 'wykop 3 kamienia']])
  assert.match(planner.asked[0].state, /Ekwipunek: 2× /, 'the planner sees the inventory')

  const wood = plans.next()
  assert.deepStrictEqual(wood, { action: ACTIONS.COLLECT, params: { resource: 'wood', count: 6 }, plan: 1, step: 0 })
  assert.deepStrictEqual(plans.active.steps[0].until, { anyOf: [{ resource: 'wood', count: 8 }] }, 'six more than the two it had')

  bot.items = [stack('oak_log', 8)]
  assert.strictEqual(plans.next().action, ACTIONS.CRAFT)
  bot.items = [stack('oak_log', 6), stack('wooden_pickaxe')]
  assert.deepStrictEqual(plans.next().params, { resource: 'stone', count: 3 })
  bot.items.push(stack('cobblestone', 3))
  assert.strictEqual(plans.next(), null)
  assert.deepStrictEqual(said.at(-1), ['planDone', 1, 'kamienny kilof'])
})

test('a collect asks only for what its target still lacks; a craft of something it has is skipped', async () => {
  const { plans, bot } = runner({ items: [stack('wooden_pickaxe')] })
  await plans.plan('zrób kamienny kilof')
  plans.next() // wood: 6 more than none
  bot.items = [stack('wooden_pickaxe'), stack('oak_log', 4)] // pre-empted after four
  assert.deepStrictEqual(plans.next().params, { resource: 'wood', count: 2 }, 'one more try for the two missing')
  bot.items = [stack('wooden_pickaxe'), stack('oak_log', 6)]
  assert.deepStrictEqual(plans.next().params.resource, 'stone', 'the pickaxe it has is not made again')
})

test('a step that keeps failing gets a rewritten rest of the plan, with why; then the plan fails', async () => {
  const planner = fakePlanner([WOOD, STONE], [HOME], [])
  const { plans, bot, said, store } = runner({ planner })
  await plans.plan('wykop kamień')
  plans.next() // wood
  bot.items = [stack('oak_log', 6)]
  plans.next() // stone
  plans.noteFailure({ plan: 1, step: 1 }, 'wykop 3 kamienia; nie mam kilofa')
  for (let i = 1; i < MAX_ATTEMPTS; i++) assert.ok(plans.next(), 'tried again')
  assert.strictEqual(plans.next(), null)
  assert.deepStrictEqual(said.at(-1), ['planRepairing', 1, 'wykop 3 kamienia'])
  assert.strictEqual(plans.next(), null, 'nothing runs while the LLM thinks')
  await settle()
  assert.match(planner.asked[1].history, /Zrobione kroki: zetnij 6 drewna\.\nNie udał się krok: „wykop 3 kamienia” \(po dwóch próbach\), bo: wykop 3 kamienia; nie mam kilofa\./)
  assert.deepStrictEqual(store.get(1).steps.map(step => [step.goal, step.status]), [['zetnij 6 drewna', 'done'], ['wróć do domu', 'pending']])
  assert.deepStrictEqual(said.at(-1), ['planRepaired', 1, ['wróć do domu']])
  assert.strictEqual(plans.next().action, ACTIONS.GO_HOME)
  assert.strictEqual(plans.next(), null, 'going home has no target: done once it ran')
  assert.deepStrictEqual(said.at(-1), ['planDone', 1, 'kamienny kilof'])
})

test('repairs are limited, and an empty rewrite fails the plan', async () => {
  const planner = fakePlanner([STONE], [])
  const { plans, said, store } = runner({ planner })
  await plans.plan('wykop kamień')
  for (let i = 0; i <= MAX_ATTEMPTS; i++) plans.next()
  await settle()
  assert.deepStrictEqual(said.at(-1), ['planFailed', 1, 'kamienny kilof', 'wykop 3 kamienia', ''])
  assert.strictEqual(store.get(1).status, 'failed')
  assert.ok(MAX_REPAIRS >= 1)
})

test('a goal the LLM can\'t plan is answered in words, and a command meanwhile drops the planning', async () => {
  const { plans, said } = runner({ planner: fakePlanner([]) })
  await plans.plan('zbuduj domek')
  assert.deepStrictEqual(said, [['planning'], ['llmReply', 'Tego nie umiem.']])

  let release
  const slow = { plan: () => new Promise(resolve => { release = resolve }) }
  const late = runner({ planner: slow })
  const thinking = late.plans.plan('zrób kamienny kilof')
  late.plans.suspend() // "chodź tu" while it thinks
  release({ name: 'x', steps: [WOOD], dropped: [], reply: '' })
  await thinking
  assert.strictEqual(late.plans.active, null)
  assert.deepStrictEqual(keys(late.said), ['planning'])

  const none = runner({ planner: null })
  await none.plans.plan('zrób łuk')
  assert.deepStrictEqual(none.said, [['cantPlan']])
})

test('a newer plan wins over one still being thought up, whichever answer comes first', async () => {
  const answers = []
  const planner = { plan: () => new Promise(resolve => answers.push(resolve)) }
  const { plans, store } = runner({ planner })
  const first = plans.plan('zrób łuk')
  const second = plans.plan('zrób łóżko') // the player changed their mind before the first answer
  answers[0]({ name: 'łuk', steps: [WOOD], dropped: [], reply: '' })
  await first
  assert.strictEqual(plans.active, null, 'the first answer is dropped')
  answers[1]({ name: 'łóżko', steps: [STONE], dropped: [], reply: '' })
  await second
  assert.strictEqual(plans.active?.name, 'łóżko')
  assert.deepStrictEqual(store.all().map(plan => plan.name), ['łóżko'])
})

test('a suspended plan resumes where it was; a failed one starts over', async () => {
  const { plans, bot, said, store } = runner()
  await plans.plan('zrób kamienny kilof')
  plans.next()
  bot.items = [stack('oak_log', 6)]
  assert.strictEqual(plans.next().params.items[0], 'wooden_pickaxe')

  assert.strictEqual(plans.suspend(), true)
  assert.deepStrictEqual(said.at(-1), ['planSuspended', 1, 'kamienny kilof', 1, 3])
  assert.strictEqual(plans.next(), null, 'nothing runs while it is put aside')

  plans.resume({})
  assert.deepStrictEqual(said.at(-1), ['planResumed', 1, 'kamienny kilof'])
  assert.strictEqual(plans.next().params.items[0], 'wooden_pickaxe', 'the step in progress starts again')

  store.get(1).status = 'failed'
  plans.activeId = null
  bot.items = []
  plans.resume({ number: 1 })
  assert.deepStrictEqual(plans.next().params, { resource: 'wood', count: 6 }, 'failed: every target worked out again')
})

test('plans are listed, dropped and found by number or by a word of their name', async () => {
  const { plans, said } = runner({ planner: fakePlanner([WOOD], [STONE]) })
  plans.list()
  assert.deepStrictEqual(said.at(-1), ['noPlans'])
  await plans.plan('zrób kamienny kilof')
  await plans.plan('wykop kamień') // puts plan 1 aside
  plans.list()
  assert.deepStrictEqual(said.at(-1), ['planList', ['1. kamienny kilof (0/1, odłożony)', '2. kamienny kilof (0/1, w toku)']])
  assert.strictEqual(plans.drop({ name: 'kamien' }), 2, 'the latest that fits')
  assert.strictEqual(plans.active, null)
  assert.strictEqual(plans.drop({ number: 5 }), null)
  assert.deepStrictEqual(said.at(-1), ['noSuchPlan'])
})

test('a plan put aside is mentioned once', async () => {
  const { plans, said } = runner()
  await plans.plan('zrób kamienny kilof')
  plans.suspend()
  plans.remind()
  plans.remind()
  assert.deepStrictEqual(keys(said).filter(key => key === 'planReminder'), ['planReminder'])
})

test('plans survive a restart, put aside, with their numbers', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minebot-plans-'))
  try {
    const first = runner({ store: new PlanStore(dir), planner: fakePlanner([WOOD, STONE], [HOME]) })
    await first.plans.plan('zrób kamienny kilof')
    first.plans.next()
    await first.plans.plan('wróć do domu')
    first.plans.drop({ number: 2 })

    const again = runner({ store: new PlanStore(dir), planner: fakePlanner([HOME]) })
    assert.strictEqual(again.store.get(1).status, 'suspended')
    assert.strictEqual(again.store.get(1).steps[0].status, 'pending')
    assert.deepStrictEqual(again.store.get(1).steps[0].until, { anyOf: [{ resource: 'wood', count: 6 }] }, 'its target is kept')
    assert.strictEqual(again.plans.active, null)
    await again.plans.plan('wróć do domu')
    assert.strictEqual(again.said.at(-1)[1], 3, 'number 2 is not given again')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the planner sees where the bot is, what it carries and wears, the places, what is around', () => {
  const { bot } = runner({ items: [stack('oak_log', 3), stack('bread', 2)] })
  bot.inventory.slots[6] = stack('iron_chestplate')
  bot.entities = { 1: { type: 'hostile', name: 'zombie', position: new Vec3(5, 64, 0) } }
  const places = { all: () => [{ name: 'home', position: new Vec3(10, 64, 0) }, { name: 'mine', position: new Vec3(20, 30, 0) }] }
  const state = describeForPlanning({ bot, places, activity: 'Idę za tobą.' })
  assert.match(state, /^Jestem na 0 64 0, w zwykłym świecie\./)
  assert.match(state, /Ekwipunek: 3× oak_log, 2× bread\./)
  assert.match(state, /Ma na sobie: iron_chestplate\./)
  assert.match(state, /Zna miejsca: dom, kopalnię\./)
  assert.match(state, /Widzę potwory: zombie\./)
  assert.match(state, /Teraz: Idę za tobą\./)
})

test('the rules parse the plan commands', () => {
  assert.deepStrictEqual(parseCommand('Zaplanuj łuk.'), { action: ACTIONS.PLAN, params: { goal: 'luk' } })
  assert.deepStrictEqual(parseCommand('Kontynuuj plan.'), { action: ACTIONS.RESUME_PLAN, params: {} })
  assert.deepStrictEqual(parseCommand('wróć do planu 2'), { action: ACTIONS.RESUME_PLAN, params: { number: 2 } })
  assert.deepStrictEqual(parseCommand('porzuć plan zbroja'), { action: ACTIONS.DROP_PLAN, params: { name: 'zbroja' } })
  assert.deepStrictEqual(parseCommand('Jakie masz plany?'), { action: ACTIONS.LIST_PLANS, params: {} })
  assert.strictEqual(parseCommand('wróć').action, ACTIONS.COME_HERE)
  assert.strictEqual(parseCommand('nie kontynuuj planu'), null)
})

// The task manager with a plan: a bot nobody threatens, behaviors that finish when the test says.
function planBot () {
  const bot = new EventEmitter()
  Object.assign(bot, {
    entity: { position: new Vec3(0, 64, 0) },
    game: { dimension: 'minecraft:overworld' },
    health: 20,
    food: 20,
    isSleeping: false,
    players: {},
    entities: {},
    world: { raycast: () => null },
    inventory: { items: () => bot.items, slots: [] },
    items: [],
    getEquipmentDestSlot: () => 0,
    registry,
    pathfinder: { setGoal () {}, goto: () => new Promise(() => {}) },
    pvp: { attack () {}, forceStop () {} },
    chat () {}
  })
  return bot
}

function managed (planner = fakePlanner([WOOD, PICKAXE, STONE])) {
  const bot = planBot()
  const said = []
  const tasks = new TaskManager({ bot, owner: 'Owner', say: (key, ...args) => said.push([key, ...args]), planner })
  tasks.behaviors.forTask = task => ({ task, done: false, start () {}, stop () {} })
  return { bot, said, tasks, planner }
}

async function planned (tasks, goal = 'zrób kamienny kilof') {
  tasks.handle([{ action: ACTIONS.PLAN, params: { goal } }])
  await settle()
  tasks.tick()
}

test('the task manager runs a plan\'s steps one after another', async () => {
  const { bot, tasks, planner } = managed()
  await planned(tasks)
  assert.match(planner.asked[0].state, /Teraz: Idę za tobą\./, 'the planner knows what the bot is doing')
  assert.deepStrictEqual(tasks.queue.list.map(t => [t.action, t.plan, t.step]), [[ACTIONS.COLLECT, 1, 0]])
  assert.match(tasks.describe(), /^Plan 1, kamienny kilof, krok 1 z 3\./)

  bot.items = [stack('oak_log', 6)]
  tasks.running.done = true
  tasks.tick()
  assert.deepStrictEqual(tasks.queue.list.map(t => [t.action, t.step]), [[ACTIONS.CRAFT, 1]])
})

test('a craft missing materials becomes a plan; a plan\'s own failing step does not', async () => {
  const { tasks, planner } = managed()
  tasks.handle([{ action: ACTIONS.CRAFT, params: { items: ['bow'], label: 'łuk' } }])
  tasks.running.needsPlan = 'zrób łuk; brakuje: 3 nici'
  tasks.running.done = true
  tasks.tick()
  await settle()
  assert.deepStrictEqual(planner.asked.map(request => request.goal), ['zrób łuk; brakuje: 3 nici'])

  await settle()
  tasks.tick()
  const step = tasks.running.task
  assert.strictEqual(step.plan, 1)
  tasks.running.needsPlan = 'wykop 3 kamienia; nie mam kilofa'
  tasks.running.done = true
  tasks.tick()
  await settle()
  assert.strictEqual(planner.asked.length, 1, 'no new plan for a step of one')
  assert.strictEqual(tasks.plans.store.get(1).steps[0].why, 'wykop 3 kamienia; nie mam kilofa')
})

test('a command of the player\'s puts the plan aside; answers and gifts don\'t', async () => {
  const { said, tasks } = managed()
  await planned(tasks)
  tasks.handle([{ action: ACTIONS.STATUS, params: {} }])
  tasks.handle([{ action: ACTIONS.GIVE, params: { resource: 'wood' } }])
  assert.deepStrictEqual(tasks.queue.list.map(t => t.action), [ACTIONS.GIVE, ACTIONS.COLLECT], 'given in between, then back to the plan')
  assert.ok(!keys(said).includes('planSuspended'))

  tasks.handle([{ action: ACTIONS.COLLECT, params: { resource: 'stone', count: 5 } }])
  assert.deepStrictEqual(said.find(([key]) => key === 'planSuspended'), ['planSuspended', 1, 'kamienny kilof', 0, 3])
  assert.deepStrictEqual(tasks.queue.list.map(t => [t.action, t.plan]), [[ACTIONS.COLLECT, undefined]])

  tasks.running.done = true // the player's collect is done: the plan is mentioned once
  tasks.tick()
  assert.deepStrictEqual(said.filter(([key]) => key === 'planReminder'), [['planReminder', 1, 'kamienny kilof']])
  assert.deepStrictEqual(tasks.queue.list, [], 'and it waits for "kontynuuj plan"')

  tasks.handle([{ action: ACTIONS.RESUME_PLAN, params: {} }])
  assert.deepStrictEqual(tasks.queue.list.map(t => [t.action, t.plan]), [[ACTIONS.COLLECT, 1]])
})

test('stop and death put the plan aside too, and dropping it stops its step', async () => {
  const { said, tasks } = managed()
  await planned(tasks)
  tasks.handle([{ action: ACTIONS.STOP, params: {} }])
  assert.ok(keys(said).includes('planSuspended'))
  assert.deepStrictEqual(tasks.queue.list, [])

  tasks.handle([{ action: ACTIONS.RESUME_PLAN, params: {} }])
  tasks.reset()
  assert.strictEqual(tasks.plans.active, null)

  tasks.handle([{ action: ACTIONS.RESUME_PLAN, params: {} }])
  assert.strictEqual(tasks.queue.length, 1)
  tasks.handle([{ action: ACTIONS.DROP_PLAN, params: {} }])
  assert.deepStrictEqual(tasks.queue.list, [])
  assert.deepStrictEqual(said.at(-1), ['planDropped', 1, 'kamienny kilof'])
})

const HUNT = { goal: 'zabij pająka', action: ACTIONS.ATTACK_NEAREST, params: { mob: 'spider' } }

test('a hunt with nothing to hunt is not a done step: it is tried again, then repaired with why', async () => {
  // Nov 4: "zabij pająka" with no spider counted as done; the bow's craft failed, repairs added hunts
  const planner = fakePlanner([HUNT], [])
  const { plans, said } = runner({ planner })
  await plans.plan('zrób łuk')
  const hunt = plans.next()
  plans.noteFailure(hunt, 'nie widzę w pobliżu: pająk', { failed: true })
  assert.deepStrictEqual(plans.next(), hunt, 'not done: one more try')
  plans.noteFailure(hunt, 'nie widzę w pobliżu: pająk', { failed: true })
  assert.strictEqual(plans.next(), null)
  assert.deepStrictEqual(said.at(-1), ['planRepairing', 1, 'zabij pająka'])
  await settle()
  assert.match(planner.asked[1].history, /bo: nie widzę w pobliżu: pająk/)
  assert.deepStrictEqual(said.at(-1), ['planFailed', 1, 'kamienny kilof', 'zabij pająka', 'nie widzę w pobliżu: pająk'])
})

test('a hunt is planned only for a mob in sight', () => {
  const bot = { entity: { position: new Vec3(0, 64, 0) }, entities: {} }
  assert.ok(!canHunt(bot, HUNT))
  bot.entities[1] = { name: 'spider', type: 'hostile', position: new Vec3(20, 64, 0), metadata: [] }
  assert.ok(canHunt(bot, HUNT))
  assert.ok(canHunt(bot, WOOD), 'not a hunt')
})

test('"jaki jest plan 1?" says that plan\'s steps', async () => {
  const { plans, bot, said } = runner()
  await plans.plan('zrób kamienny kilof')
  plans.next()
  bot.items = [stack('oak_log', 6)]
  plans.next()
  plans.list({ number: 1 })
  assert.deepStrictEqual(said.at(-1), ['planSteps', 1, 'kamienny kilof', 'w toku', ['zetnij 6 drewna'], ['zrób drewniany kilof', 'wykop 3 kamienia']])
  plans.list({ number: 4 })
  assert.deepStrictEqual(said.at(-1), ['noSuchPlan'])
  assert.deepStrictEqual(parseCommand('Jaki jest plan jeden?'), { action: ACTIONS.LIST_PLANS, params: { number: 1 } })
  assert.deepStrictEqual(parseCommand('Continuuj plan.'), { action: ACTIONS.RESUME_PLAN, params: {} })
})

test('a hunt for a mob not in sight: no plan, the bot says what is missing', async () => {
  // Nov 4: "zabij owcę" ×3 dropped, then a bed plan without wool was accepted
  const answer = { name: 'łóżko', steps: ['zabij owcę', 'zabij owcę', 'zetnij 2 drewna'], say: '' }
  const chat = async () => raw(answer)
  const bot = { entity: { position: new Vec3(0, 64, 0) }, entities: {} }
  const doable = step => stepDoable(registry, step) && (huntProblem(bot, step) ?? true)
  const result = await new Planner({ url: 'http://llm', model: 'bielik', chat, doable }).plan({ goal: 'zrób łóżko', state: '' })
  assert.deepStrictEqual(result.steps, [])
  assert.strictEqual(result.reply, 'Do tego potrzebuję: zabij owcę — a nie widzę w pobliżu: owca.')
})

test('a repair that gives the same steps ends the plan, saying why', async () => {
  const planner = fakePlanner([WOOD, PICKAXE], [WOOD, PICKAXE])
  const { plans, said } = runner({ planner })
  await plans.plan('zrób drewniany kilof')
  const wood = plans.next()
  plans.noteFailure(wood, 'nie widzę w pobliżu: drewna', { failed: true })
  plans.next()
  plans.noteFailure(wood, 'nie widzę w pobliżu: drewna', { failed: true })
  plans.next()
  await settle()
  assert.deepStrictEqual(said.at(-1), ['planFailed', 1, 'kamienny kilof', 'zetnij 6 drewna', 'nie widzę w pobliżu: drewna'])
})
