const { ACTIONS } = require('../actions')
const { RESOURCES } = require('../world/resources')
const { holds, countOf } = require('./conditions')
const { describeForPlanning, repairNote } = require('./planner')
const { normalize } = require('../commands/normalize')
const { nearestHome } = require('../memory/homeContents')
const { WORN_SLOTS, OFF_HAND_SLOT } = require('../items/equipment')

const MAX_ATTEMPTS = 2 // a step that ran twice without its condition holding fails (or is repaired)
const MAX_REPAIRS = 2 // the LLM rewrites the rest of a plan at most this often
const HAD_SLOTS = [...WORN_SLOTS, OFF_HAND_SLOT] // worn things count as had

// Runs plans one step at a time through the task manager (doc/agent.md). Plans are written by the
// local LLM (src/plans/planner.js, ctx.planner): "zrób łuk" becomes "zabij pająka", "zetnij 2
// drewna", "zrób łuk" — each step a command the rules read, with their parameters.
// The task manager asks next() whenever its queue is empty; the step it gets back is a task like any
// other — reflexes pre-empt it, it keeps its progress — tagged with { plan, step }. When a step
// starts, code works out when it is done (untilFor: "zetnij 6 drewna" → 6 logs more than now);
// when its task finishes, next() checks that: met → the next step, not met → one more try, then
// the LLM is asked for another way from there (up to MAX_REPAIRS), and failing that the plan fails
// and the bot says where it stopped. A bigger command from the player suspends the plan
// (suspend()); "kontynuuj plan" resumes it.
class PlanRunner {
  constructor (ctx, store) {
    this.ctx = ctx
    this.store = store
    this.activeId = null
    this.thinking = 0 // number of the latest planner call; anything that suspends bumps it, so an older answer is dropped. Never goes back
    this.describeActivity = () => '' // set by the task manager: "co robisz?" for the planner
    // A plan that was running when the bot stopped waits to be resumed.
    for (const plan of store.all()) {
      if (plan.status === 'active' || plan.status === 'repairing') this.markSuspended(plan)
    }
  }

  get active () {
    return this.activeId === null ? null : this.store.get(this.activeId)
  }

  // "Zrób łuk", "przygotuj się na noc": the LLM writes a plan, which then runs from next().
  async plan (goal) {
    const { say, planner } = this.ctx
    this.suspend()
    if (!planner) return say('cantPlan')
    const call = ++this.thinking
    say('planning')
    const result = await planner.plan({ goal, state: this.state() })
    if (call !== this.thinking) return // another command came meanwhile
    if (!result) return say('cantPlan')
    if (result.dropped.length > 0) console.log(`Plan for "${goal}": dropped ${JSON.stringify(result.dropped)}`)
    if (result.steps.length === 0) return result.reply ? say('llmReply', result.reply) : say('cantPlan')
    const plan = {
      id: this.store.nextId(),
      name: result.name || goal,
      goal,
      status: 'active',
      reminded: false,
      repairs: 0,
      created: new Date().toISOString(),
      steps: result.steps.map(step => ({ ...step, until: undefined, status: 'pending', attempts: 0 }))
    }
    console.log(`Plan ${plan.id} "${plan.name}": ${plan.steps.map(step => step.goal).join(' → ')}`)
    this.store.save(plan)
    this.activeId = plan.id
    say('planStarted', plan.id, plan.name, plan.steps.length, plan.steps.map(step => step.goal))
  }

  // The next task of the active plan, or null. Called with the task queue empty: a step in progress
  // has just finished (or was never started after a resume).
  next () {
    const plan = this.active
    if (!plan || plan.status !== 'active') return null
    const { say } = this.ctx
    for (const [index, step] of plan.steps.entries()) {
      if (step.status === 'done') continue
      if (step.status === 'in_progress') {
        // a step its behavior said it couldn't do ("Nie widzę w pobliżu: pająk") is not done, target or not
        const failed = step.failedRun
        delete step.failedRun
        if (!failed && (!step.until || this.holds(step.until))) {
          step.status = 'done'
          continue
        }
        step.attempts++
        if (step.attempts >= MAX_ATTEMPTS) return this.stuckAt(plan, index)
        this.store.save(plan)
        return this.taskFor(step, plan, index) // one more try
      }
      // "zrób drewniany kilof" with one in the inventory: the model planned what the bot has (in trials it did)
      if (step.until === undefined && (this.alreadyHas(step) || (index < plan.steps.length - 1 && this.isAtHome(step)))) {
        step.status = 'done'
        continue
      }
      // pending: from here on, done is what the inventory says (a target fixed now, kept on a resume)
      if (step.until === undefined) step.until = this.untilFor(step)
      step.status = 'in_progress'
      this.store.save(plan)
      say('planStep', plan.id, index + 1, plan.steps.length, step.goal)
      return this.taskFor(step, plan, index)
    }
    return this.finish(plan)
  }

  // A step failed twice: the LLM gets what is done and what failed, and writes the rest anew.
  stuckAt (plan, index) {
    const { say, planner } = this.ctx
    const step = plan.steps[index]
    if (!planner || (plan.repairs ?? 0) >= MAX_REPAIRS) return this.fail(plan, index)
    step.status = 'failed'
    plan.status = 'repairing'
    plan.repairs = (plan.repairs ?? 0) + 1
    this.store.save(plan)
    say('planRepairing', plan.id, step.goal)
    const call = ++this.thinking
    planner.plan({ goal: plan.goal, state: this.state(), history: repairNote(plan, index) }).then(result => {
      if (call !== this.thinking || this.activeId !== plan.id) return
      if (!result || result.steps.length === 0) return this.fail(plan, index)
      // the same steps again are no other way: twice "zetnij 4 drewna" with no tree near (Nov 4)
      const before = plan.steps.slice(index).map(old => old.goal)
      if (JSON.stringify(result.steps.map(next => next.goal)) === JSON.stringify(before)) return this.fail(plan, index)
      plan.steps = [
        ...plan.steps.filter(done => done.status === 'done'),
        ...result.steps.map(next => ({ ...next, until: undefined, status: 'pending', attempts: 0 }))
      ]
      plan.status = 'active'
      console.log(`Plan ${plan.id} rewritten: ${plan.steps.map(next => next.goal).join(' → ')}`)
      this.store.save(plan)
      say('planRepaired', plan.id, plan.steps.filter(next => next.status !== 'done').map(next => next.goal))
    })
    return null
  }

  fail (plan, index) {
    plan.steps[index].status = 'failed'
    plan.status = 'failed'
    this.store.save(plan)
    this.activeId = null
    // why, as the step's behavior said it: "nie widzę w pobliżu: drewna"; after ";" in a craft's or collect's note
    const why = plan.steps[index].why?.split(';').pop().trim() ?? ''
    this.ctx.say('planFailed', plan.id, plan.name, plan.steps[index].goal, why)
    return null
  }

  finish (plan) {
    this.store.remove(plan.id)
    this.activeId = null
    this.ctx.say('planDone', plan.id, plan.name)
    return null
  }

  // A command from the player replaces the plan's work: the plan waits, and a plan still being
  // thought up is dropped. → whether a plan was running.
  suspend () {
    this.thinking++
    const plan = this.active
    if (!plan) return false
    this.markSuspended(plan)
    this.activeId = null
    const done = plan.steps.filter(step => step.status === 'done').length
    this.ctx.say('planSuspended', plan.id, plan.name, done, plan.steps.length)
    return true
  }

  // "kontynuuj plan [2 | łuk]": the plan named, or the one put aside last. A failed plan starts over
  // (it may have died and lost things: every step's target is worked out again); a suspended one
  // keeps its done steps and targets.
  resume (ref = {}) {
    const { say } = this.ctx
    const plan = this.find(ref, plan => plan.status === 'suspended' || plan.status === 'failed')
    if (!plan) return say(this.store.all().length === 0 ? 'noPlans' : 'noSuchPlan')
    if (plan.id === this.activeId) return say('planResumed', plan.id, plan.name)
    this.suspend()
    if (plan.status === 'failed') {
      for (const step of plan.steps) Object.assign(step, { status: 'pending', attempts: 0, until: undefined })
      plan.repairs = 0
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
    if (plan.id === this.activeId) {
      this.activeId = null
      this.thinking++
    }
    this.store.remove(plan.id)
    say('planDropped', plan.id, plan.name)
    return plan.id
  }

  // "jakie masz plany?"; with a number or a name ("jaki jest plan 1?") that plan's steps.
  list (ref = {}) {
    const plans = this.store.all()
    if (plans.length === 0) return this.ctx.say('noPlans')
    if (ref.number !== undefined || ref.name) {
      const plan = this.find(ref, () => true)
      if (!plan) return this.ctx.say('noSuchPlan')
      const done = plan.steps.filter(step => step.status === 'done').map(step => step.goal)
      const left = plan.steps.filter(step => step.status !== 'done').map(step => step.goal)
      return this.ctx.say('planSteps', plan.id, plan.name, STATUS_WORDS[plan.status], done, left)
    }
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

  // "Plan 1, łuk, krok 3 z 5" — for "co robisz?"
  describeStep (task) {
    const plan = task?.plan !== undefined ? this.store.get(task.plan) : null
    return plan ? `Plan ${plan.id}, ${plan.name}, krok ${task.step + 1} z ${plan.steps.length}.` : null
  }

  markSuspended (plan) {
    for (const step of plan.steps) {
      if (step.status === 'in_progress') step.status = 'pending'
      if (step.status === 'failed' && plan.status === 'repairing') step.status = 'pending'
    }
    plan.status = 'suspended'
    plan.reminded = false
    this.store.save(plan)
  }

  // By number, by a word of its name ("plan łuk"), or the most recent one fitting.
  find ({ number = null, name = null }, fits) {
    if (number !== null) return this.store.get(number)
    if (name) {
      const stems = new Set(stemsOf(name))
      return this.latest(plan => stemsOf(`${plan.name} ${plan.goal ?? ''}`).some(stem => stems.has(stem)))
    }
    return this.latest(fits)
  }

  latest (fits) {
    return this.store.all().filter(fits).sort((a, b) => (b.updated ?? '').localeCompare(a.updated ?? '') || b.id - a.id)[0] ?? null
  }

  // A craft of one thing (no count) the bot already carries or wears.
  alreadyHas ({ action, params }) {
    return action === ACTIONS.CRAFT && params.items && params.count == null && !params.all &&
      countOf({ items: params.items }, this.items(), this.ctx.bot.registry) > 0
  }

  // "zrób piec" on the way to something else, with a furnace in the home nearby (the plan's last
  // step is what the player asked for: that one is made).
  isAtHome ({ action, params }) {
    if (action !== ACTIONS.CRAFT || !params.items || params.count != null) return false
    const home = nearestHome(this.ctx)?.contents
    return Boolean(home && ((params.items.includes('furnace') && home.furnaces.length > 0) ||
      (params.items.includes('crafting_table') && home.tables.length > 0)))
  }

  // Why a plan's step didn't get done, as its behavior said ("nie mam dość dobrego kilofa"), for the
  // repair. failed: the behavior knows it did nothing (a hunt with no mob in sight), so the step isn't
  // done even without a target to check.
  noteFailure (task, why, { failed = false } = {}) {
    const plan = this.store.get(task.plan)
    const step = plan?.steps[task.step]
    if (!step) return
    step.why = why
    if (failed) step.failedRun = true
    this.store.save(plan)
  }

  // When a step is done, from what it gathers or makes, counted from now: "zetnij 6 drewna" — six
  // logs more than the bot has as it starts; "zrób łuk" — one bow more; "przetop żelazo" — an ingot
  // more. null: done once its task has run (going home, giving, equipping, hunting).
  untilFor ({ action, params }) {
    const have = entry => countOf(entry, this.items(), this.ctx.bot.registry)
    const more = (entry, n) => ({ anyOf: [{ ...entry, count: have(entry) + n }] })
    if (action === ACTIONS.COLLECT && params.resource) return more({ resource: params.resource }, params.count ?? RESOURCES[params.resource].defaultCount)
    if (action === ACTIONS.COLLECT && params.items) return more({ items: params.items }, params.count ?? 16)
    if (action === ACTIONS.CRAFT && params.items) return more({ items: params.items }, params.count ?? 1)
    if (action === ACTIONS.TAKE_FROM_CHEST) return more(params.items ? { items: params.items } : { resource: params.resource }, params.count ?? 1)
    if (action === ACTIONS.SMELT && params.metal) return more({ items: [`${params.metal}_ingot`] }, 1)
    if (action === ACTIONS.SMELT && params.charcoal) return more({ items: ['charcoal'] }, 1)
    return null
  }

  // The step's command; for COLLECT and CRAFT asking only for what its target still lacks
  // (Collect gathers `count` more, Craft makes `count`).
  taskFor (step, plan, index) {
    const params = { ...step.params }
    const target = this.targetOf(step)
    if (target) params.count = Math.max(1, target.count - countOf(target, this.items(), this.ctx.bot.registry))
    return { action: step.action, params, plan: plan.id, step: index }
  }

  targetOf ({ action, params, until }) {
    const [entry] = until?.anyOf ?? []
    if (!entry) return null
    if (action === ACTIONS.COLLECT && (params.resource ? entry.resource === params.resource : sameItems(entry.items, params.items))) return entry
    if (action === ACTIONS.CRAFT && sameItems(entry.items, params.items)) return entry
    if (action === ACTIONS.TAKE_FROM_CHEST && params.count != null) return entry // no number: as much as there is
    return null
  }

  holds (condition) {
    return holds(condition, this.items(), this.ctx.bot.registry)
  }

  items () {
    const { inventory } = this.ctx.bot
    return [...inventory.items(), ...HAD_SLOTS.map(slot => inventory.slots[slot]).filter(Boolean)]
  }

  state () {
    const { bot, places, homes } = this.ctx
    return describeForPlanning({ bot, places, homes, activity: this.describeActivity() })
  }
}

const STATUS_WORDS = { active: 'w toku', repairing: 'zmieniam go', suspended: 'odłożony', failed: 'nie udał się' }

function sameItems (a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((name, i) => name === b[i])
}

// "zbroję" and "zbroja" share "zbroj": the first five letters of each word of four or more
function stemsOf (text) {
  return normalize(text).split(' ').filter(word => word.length >= 4).map(word => word.slice(0, 5))
}

module.exports = { PlanRunner, MAX_ATTEMPTS, MAX_REPAIRS }
