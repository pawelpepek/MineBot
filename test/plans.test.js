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
const { RECIPES, parseRecipe } = require('../src/plans/recipes')
const { PlanStore } = require('../src/plans/planStore')
const { PlanRunner, MAX_ATTEMPTS } = require('../src/plans/planRunner')
const { TaskManager } = require('../src/tasks/taskManager')
const { parseCommand } = require('../src/commands/chatParser')

const stack = (name, count = 1) => ({ name, count })

// A runner over an inventory the test changes, saying into `said`.
function runner (items = [], store = new PlanStore(null)) {
  const said = []
  const bot = { registry, inventory: { items: () => bot.items, slots: [] }, items }
  const plans = new PlanRunner({ bot, say: (key, ...args) => said.push([key, ...args]) }, store)
  return { plans, bot, said, store }
}

const keys = said => said.map(([key]) => key)

test('conditions count resources as the player means them, and nest', () => {
  const items = [stack('raw_iron', 2), stack('iron_ingot', 1), stack('oak_planks', 3)]
  assert.ok(holds({ anyOf: [{ resource: 'iron', count: 3 }] }, items, registry), 'raw iron and ingots are "żelazo"')
  assert.ok(!holds({ anyOf: [{ items: ['iron_ingot'], count: 3 }] }, items, registry))
  assert.ok(holds({ anyOf: [{ suffix: '_planks', count: 3 }] }, items, registry))
  assert.ok(holds({ anyOf: [{ allOf: [{ resource: 'iron', count: 3 }, { anyOf: [{ items: ['stick'], count: 2 }, { suffix: '_planks', count: 2 }] }] }] }, items, registry))
  assert.ok(!holds({ anyOf: [{ allOf: [{ resource: 'iron', count: 3 }, { items: ['stick'], count: 2 }] }] }, items, registry))
  assert.ok(!holds(null, items, registry), 'no condition: done only once the step ran')
})

test('recipes are named in Polish', () => {
  assert.strictEqual(parseRecipe('zrob zelazny kilof'), 'iron_pickaxe')
  assert.strictEqual(parseRecipe('potrzebuje zelaznej zbroi'), 'iron_armor')
  assert.strictEqual(parseRecipe('kilof z kamienia'), 'stone_pickaxe')
  assert.strictEqual(parseRecipe('zrob kilof'), null)
})

test('every recipe step is a command the bot has, with a condition or none', () => {
  for (const [key, recipe] of Object.entries(RECIPES)) {
    for (const step of recipe.steps) {
      assert.ok(ACTIONS[step.action], `${key}: ${step.action}`)
      assert.ok(step.until === null || Array.isArray(step.until.anyOf), `${key}: ${step.goal}`)
    }
  }
})

test('a plan runs step by step, each when the previous condition holds', () => {
  const { plans, bot, said } = runner()
  assert.strictEqual(plans.start('iron_pickaxe'), null)
  assert.deepStrictEqual(said.pop(), ['planStarted', 1, 'żelazny kilof', 8, 8])

  const wood = plans.next()
  assert.deepStrictEqual(wood, { action: ACTIONS.COLLECT, params: { resource: 'wood', count: 6 }, plan: 1, step: 0 })
  assert.deepStrictEqual(said.pop(), ['planStep', 1, 1, 8, 'zetnij 6 drewna'])

  bot.items = [stack('oak_log', 6)] // the collect did its job
  const pickaxe = plans.next()
  assert.strictEqual(pickaxe.action, ACTIONS.CRAFT)
  assert.deepStrictEqual(pickaxe.params.items, ['wooden_pickaxe'])

  bot.items = [stack('oak_log', 4), stack('wooden_pickaxe')]
  const stone = plans.next()
  assert.deepStrictEqual(stone.params, { resource: 'stone', count: 3 }, 'collect asks for what is missing')
})

test('a collect asks only for what the step still lacks', () => {
  const { plans } = runner([stack('oak_log', 4)])
  plans.start('stone_pickaxe') // 3 logs needed: the wood step is already done
  assert.deepStrictEqual(plans.next().params.items, ['wooden_pickaxe'])
})

test('steps already done are skipped, and a single step left is a plain task', () => {
  const { plans, said } = runner([stack('iron_ingot', 3), stack('stick', 2), stack('stone_pickaxe')])
  assert.deepStrictEqual(plans.start('iron_pickaxe'), {
    action: ACTIONS.CRAFT, params: { items: ['iron_pickaxe'], label: 'żelazny kilof', count: 1 }
  })
  assert.deepStrictEqual(said, [])
  assert.strictEqual(plans.active, null)
})

test('a goal already reached is said, not planned', () => {
  const { plans, said } = runner([stack('iron_pickaxe')])
  assert.strictEqual(plans.start('iron_pickaxe'), null)
  assert.deepStrictEqual(said, [['planAlreadyDone', 'żelazny kilof']])
})

test('a step that keeps failing is tried again once, then the plan fails', () => {
  const { plans, said, store } = runner()
  plans.start('stone_pickaxe')
  const first = plans.next()
  assert.deepStrictEqual(plans.next(), first, 'a second try of the same step')
  for (let i = 2; i < MAX_ATTEMPTS; i++) plans.next()
  assert.strictEqual(plans.next(), null)
  assert.deepStrictEqual(said.pop(), ['planFailed', 1, 'kamienny kilof', 'zetnij 3 drewna'])
  assert.strictEqual(store.get(1).status, 'failed')
  assert.strictEqual(plans.active, null)
})

test('a suspended plan resumes where it was; a failed one starts over from its conditions', () => {
  const { plans, bot, said, store } = runner()
  plans.start('stone_pickaxe')
  plans.next()
  bot.items = [stack('oak_log', 3)]
  assert.strictEqual(plans.next().params.items[0], 'wooden_pickaxe')

  assert.strictEqual(plans.suspend(), true)
  assert.deepStrictEqual(said.pop(), ['planSuspended', 1, 'kamienny kilof', 1, 4])
  assert.strictEqual(plans.next(), null, 'nothing runs while it is put aside')

  plans.resume({})
  assert.deepStrictEqual(said.pop(), ['planResumed', 1, 'kamienny kilof'])
  assert.strictEqual(plans.next().params.items[0], 'wooden_pickaxe', 'the step in progress starts again')

  store.get(1).status = 'failed'
  plans.activeId = null
  bot.items = []
  plans.resume({ number: 1 })
  assert.strictEqual(plans.next().params.resource, 'wood', 'failed: every step checked again')
})

test('the last step done finishes the plan and forgets it', () => {
  const { plans, bot, said, store } = runner()
  plans.start('stone_pickaxe')
  plans.next()
  bot.items = [stack('stone_pickaxe')]
  assert.strictEqual(plans.next(), null)
  assert.deepStrictEqual(said.pop(), ['planDone', 1, 'kamienny kilof'])
  assert.strictEqual(store.get(1), null)
})

test('plans are listed, dropped and found by number or by a word of their name', () => {
  const { plans, said } = runner()
  plans.list()
  assert.deepStrictEqual(said.pop(), ['noPlans'])
  plans.start('stone_pickaxe')
  plans.start('iron_armor') // puts plan 1 aside
  plans.list()
  assert.deepStrictEqual(said.pop(), ['planList', ['1. kamienny kilof (0/4, odłożony)', '2. żelazna zbroja (0/13, w toku)']])
  assert.strictEqual(plans.drop({ name: 'zbroje' }), 2)
  assert.strictEqual(plans.active, null)
  assert.strictEqual(plans.drop({ number: 5 }), null)
  assert.deepStrictEqual(said.pop(), ['noSuchPlan'])
})

test('a plan put aside is mentioned once', () => {
  const { plans, said } = runner()
  plans.start('stone_pickaxe')
  plans.suspend()
  plans.remind()
  plans.remind()
  assert.deepStrictEqual(keys(said).filter(key => key === 'planReminder'), ['planReminder'])
})

test('plans survive a restart, put aside, with their numbers', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minebot-plans-'))
  try {
    const first = runner([], new PlanStore(dir))
    first.plans.start('stone_pickaxe')
    first.plans.next()
    first.plans.start('iron_pickaxe')
    first.plans.drop({ number: 2 })

    const again = runner([], new PlanStore(dir))
    assert.strictEqual(again.store.get(1).status, 'suspended')
    assert.strictEqual(again.store.get(1).steps[0].status, 'pending')
    assert.strictEqual(again.plans.active, null)
    again.plans.start('iron_armor')
    assert.deepStrictEqual(again.said.pop(), ['planStarted', 3, 'żelazna zbroja', 13, 13], 'number 2 is not given again')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the rules parse the plan commands', () => {
  assert.deepStrictEqual(parseCommand('Zrób żelazny kilof'), { action: ACTIONS.PLAN, params: { recipe: 'iron_pickaxe' } })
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

function managed () {
  const bot = planBot()
  const said = []
  const tasks = new TaskManager({ bot, owner: 'Owner', say: (key, ...args) => said.push([key, ...args]) })
  tasks.createTaskBehavior = task => ({ task, done: false, start () {}, stop () {} })
  return { bot, said, tasks }
}

test('the task manager runs a plan\'s steps one after another', () => {
  const { bot, tasks } = managed()
  tasks.handle([{ action: ACTIONS.PLAN, params: { recipe: 'stone_pickaxe' } }])
  assert.deepStrictEqual(tasks.queue.map(t => [t.action, t.plan, t.step]), [[ACTIONS.COLLECT, 1, 0]])
  assert.match(tasks.describe(), /^Plan 1, kamienny kilof, krok 1 z 4\./)

  bot.items = [stack('oak_log', 3)]
  tasks.running.done = true
  tasks.tick()
  assert.deepStrictEqual(tasks.queue.map(t => [t.action, t.step]), [[ACTIONS.CRAFT, 1]])
})

test('a command of the player\'s puts the plan aside; answers and gifts don\'t', () => {
  const { said, tasks } = managed()
  tasks.handle([{ action: ACTIONS.PLAN, params: { recipe: 'stone_pickaxe' } }])
  tasks.handle([{ action: ACTIONS.STATUS, params: {} }])
  tasks.handle([{ action: ACTIONS.GIVE, params: { resource: 'wood' } }])
  assert.deepStrictEqual(tasks.queue.map(t => t.action), [ACTIONS.GIVE, ACTIONS.COLLECT], 'given in between, then back to the plan')
  assert.ok(!keys(said).includes('planSuspended'))

  tasks.handle([{ action: ACTIONS.COLLECT, params: { resource: 'stone', count: 5 } }])
  assert.deepStrictEqual(said.find(([key]) => key === 'planSuspended'), ['planSuspended', 1, 'kamienny kilof', 0, 4])
  assert.deepStrictEqual(tasks.queue.map(t => [t.action, t.plan]), [[ACTIONS.COLLECT, undefined]])

  tasks.running.done = true // the player's collect is done: the plan is mentioned once
  tasks.tick()
  assert.deepStrictEqual(said.filter(([key]) => key === 'planReminder'), [['planReminder', 1, 'kamienny kilof']])
  assert.deepStrictEqual(tasks.queue, [], 'and it waits for "kontynuuj plan"')

  tasks.handle([{ action: ACTIONS.RESUME_PLAN, params: {} }])
  assert.deepStrictEqual(tasks.queue.map(t => [t.action, t.plan]), [[ACTIONS.COLLECT, 1]])
})

test('stop and death put the plan aside too, and dropping it stops its step', () => {
  const { said, tasks } = managed()
  tasks.handle([{ action: ACTIONS.PLAN, params: { recipe: 'stone_pickaxe' } }])
  tasks.handle([{ action: ACTIONS.STOP, params: {} }])
  assert.ok(keys(said).includes('planSuspended'))
  assert.deepStrictEqual(tasks.queue, [])

  tasks.handle([{ action: ACTIONS.RESUME_PLAN, params: {} }])
  tasks.reset()
  assert.strictEqual(tasks.plans.active, null)

  tasks.handle([{ action: ACTIONS.RESUME_PLAN, params: {} }])
  assert.strictEqual(tasks.queue.length, 1)
  tasks.handle([{ action: ACTIONS.DROP_PLAN, params: {} }])
  assert.deepStrictEqual(tasks.queue, [])
  assert.deepStrictEqual(said.pop(), ['planDropped', 1, 'kamienny kilof'])
})
