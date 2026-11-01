const { ACTIONS } = require('../actions')
const { RECIPES, createPlan } = require('./recipes')
const { holds, countOf } = require('./conditions')
const { normalize } = require('../commands/normalize')

const MAX_ATTEMPTS = 2 // a step that ran twice without its condition holding fails the plan
const ARMOR_SLOTS = [5, 6, 7, 8, 45] // head, chest, legs, feet, off-hand: worn things count as had

// Runs plans one step at a time through the task manager (doc/agent.md). The task manager asks
// next() whenever its queue is empty; the step it gets back is a task like any other — reflexes
// pre-empt it, it keeps its progress — tagged with { plan, step }. When the task is done the
// queue is empty again and next() checks the step's condition: met → the next step, not met → one
// retry, then the plan fails and the bot says where it stopped.
// A bigger command from the player suspends the plan (suspend()); "kontynuuj plan" resumes it.
class PlanRunner {
  constructor (ctx, store) {
    this.ctx = ctx
    this.store = store
    this.activeId = null
    // A plan that was running when the bot stopped waits to be resumed.
    for (const plan of store.all()) {
      if (plan.status === 'active') this.markSuspended(plan)
    }
  }

  get active () {
    return this.activeId === null ? null : this.store.get(this.activeId)
  }

  // "Zrób żelazny kilof": a new plan, which then runs from next(). → a plain task instead, when
  // only the last step is left to do (everything else is in the inventory); null otherwise.
  start (recipe) {
    const { say } = this.ctx
    this.suspend()
    const steps = RECIPES[recipe].steps
    const left = steps.filter(step => !this.holds(step.until))
    if (left.length === 0 || this.holds(steps[steps.length - 1].until)) {
      say('planAlreadyDone', RECIPES[recipe].name)
      return null
    }
    if (left.length === 1) return this.taskFor(left[0])
    const plan = createPlan(recipe, this.store.nextId())
    this.store.save(plan)
    this.activeId = plan.id
    say('planStarted', plan.id, plan.name, plan.steps.length, left.length)
    return null
  }

  // The next task of the active plan, or null. Called with the task queue empty: a step in progress
  // has just finished (or was never started after a resume).
  next () {
    const plan = this.active
    if (!plan) return null
    const { say } = this.ctx
    // the goal itself reached on the way (the player handed over a pickaxe): nothing more to do
    if (this.holds(plan.steps[plan.steps.length - 1].until)) return this.finish(plan)
    for (const [index, step] of plan.steps.entries()) {
      if (step.status === 'done') continue
      if (step.status === 'in_progress') {
        if (!step.until || this.holds(step.until)) {
          step.status = 'done'
          continue
        }
        step.attempts++
        if (step.attempts >= MAX_ATTEMPTS) {
          step.status = 'failed'
          plan.status = 'failed'
          this.store.save(plan)
          this.activeId = null
          say('planFailed', plan.id, plan.name, step.goal)
          return null
        }
        this.store.save(plan)
        return this.taskFor(step, plan, index) // one more try
      }
      // pending: skipped when already true ("zrób kamienny kilof" with one in the inventory)
      if (this.holds(step.until)) {
        step.status = 'done'
        continue
      }
      step.status = 'in_progress'
      this.store.save(plan)
      say('planStep', plan.id, index + 1, plan.steps.length, step.goal)
      return this.taskFor(step, plan, index)
    }
    return this.finish(plan)
  }

  finish (plan) {
    this.store.remove(plan.id)
    this.activeId = null
    this.ctx.say('planDone', plan.id, plan.name)
    return null
  }

  // A command from the player replaces the plan's work: the plan waits. → whether one was running.
  suspend () {
    const plan = this.active
    if (!plan) return false
    this.markSuspended(plan)
    this.activeId = null
    const done = plan.steps.filter(step => step.status === 'done').length
    this.ctx.say('planSuspended', plan.id, plan.name, done, plan.steps.length)
    return true
  }

  // "kontynuuj plan [2 | zbroja]": the plan named, or the one put aside last. A failed plan starts
  // over from its conditions (it may have died and lost things); a suspended one keeps its done steps.
  resume (ref = {}) {
    const { say } = this.ctx
    const plan = this.find(ref, plan => plan.status === 'suspended' || plan.status === 'failed')
    if (!plan) return say(this.store.all().length === 0 ? 'noPlans' : 'noSuchPlan')
    if (plan.id === this.activeId) return say('planResumed', plan.id, plan.name)
    this.suspend()
    if (plan.status === 'failed') {
      for (const step of plan.steps) Object.assign(step, { status: 'pending', attempts: 0 })
    }
    plan.status = 'active'
    plan.reminded = false
    this.store.save(plan)
    this.activeId = plan.id
    say('planResumed', plan.id, plan.name)
  }

  // "porzuć plan 2". → the id of the plan dropped, or null.
  drop (ref = {}) {
    const { say } = this.ctx
    const plan = this.find(ref, () => true)
    if (!plan) {
      say(this.store.all().length === 0 ? 'noPlans' : 'noSuchPlan')
      return null
    }
    if (plan.id === this.activeId) this.activeId = null
    this.store.remove(plan.id)
    say('planDropped', plan.id, plan.name)
    return plan.id
  }

  // "jakie masz plany?"
  list () {
    const plans = this.store.all()
    if (plans.length === 0) return this.ctx.say('noPlans')
    this.ctx.say('planList', plans.map(plan => {
      const done = plan.steps.filter(step => step.status === 'done').length
      return `${plan.id}. ${plan.name} (${done}/${plan.steps.length}, ${STATUS_WORDS[plan.status]})`
    }))
  }

  // After a command of the player's is done: mention a plan put aside, once.
  remind () {
    if (this.activeId !== null) return
    const plan = this.latest(plan => plan.status === 'suspended' && !plan.reminded)
    if (!plan) return
    plan.reminded = true
    this.store.save(plan)
    this.ctx.say('planReminder', plan.id, plan.name)
  }

  // "Plan 1, żelazny kilof, krok 3 z 8" — for "co robisz?"
  describeStep (task) {
    const plan = task?.plan !== undefined ? this.store.get(task.plan) : null
    return plan ? `Plan ${plan.id}, ${plan.name}, krok ${task.step + 1} z ${plan.steps.length}.` : null
  }

  markSuspended (plan) {
    for (const step of plan.steps) {
      if (step.status === 'in_progress') step.status = 'pending'
    }
    plan.status = 'suspended'
    plan.reminded = false
    this.store.save(plan)
  }

  // By number, by recipe ("plan żelazny kilof"), by a word of its name ("plan zbroja"), or the most
  // recent one fitting.
  find ({ number = null, recipe = null, name = null }, fits) {
    if (number !== null) return this.store.get(number)
    if (recipe) return this.latest(plan => plan.recipe === recipe)
    if (name) {
      const stems = new Set(stemsOf(name))
      return this.latest(plan => stemsOf(plan.name).some(stem => stems.has(stem)))
    }
    return this.latest(fits)
  }

  latest (fits) {
    return this.store.all().filter(fits).sort((a, b) => (b.updated ?? '').localeCompare(a.updated ?? '') || b.id - a.id)[0] ?? null
  }

  // The step's command; for COLLECT and CRAFT asking only for what its condition still lacks
  // (Collect gathers `count` more, Craft makes `count`).
  taskFor (step, plan = null, index = null) {
    const params = { ...step.params }
    const target = this.targetOf(step)
    if (target) params.count = Math.max(1, target.count - countOf(target, this.items(), this.ctx.bot.registry))
    return plan ? { action: step.action, params, plan: plan.id, step: index } : { action: step.action, params }
  }

  targetOf ({ action, params, until }) {
    const entries = until?.anyOf ?? []
    if (action === ACTIONS.COLLECT && params.resource) return entries.find(entry => entry.resource === params.resource) ?? null
    if (action === ACTIONS.CRAFT) return entries.find(entry => entry.items?.length === 1 && params.items?.includes(entry.items[0])) ?? null
    return null
  }

  holds (condition) {
    return holds(condition, this.items(), this.ctx.bot.registry)
  }

  items () {
    const { inventory } = this.ctx.bot
    return [...inventory.items(), ...ARMOR_SLOTS.map(slot => inventory.slots[slot]).filter(Boolean)]
  }
}

const STATUS_WORDS = { active: 'w toku', suspended: 'odłożony', failed: 'nie udał się' }

// "zbroję" and "zbroja" share "zbroj": the first five letters of each word of four or more
function stemsOf (text) {
  return normalize(text).split(' ').filter(word => word.length >= 4).map(word => word.slice(0, 5))
}

module.exports = { PlanRunner, MAX_ATTEMPTS }
