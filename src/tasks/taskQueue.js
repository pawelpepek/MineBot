const { ACTIONS } = require('../actions')

const INTERJECTIONS = new Set([ACTIONS.GIVE, ACTIONS.EQUIP_BEST]) // done in between, then back to the task
// Long jobs a player repeats when nothing seems to happen: the same job already in hand goes on, with
// its progress, instead of starting over. On Nov 20 "wykop cenne rudy" came three times in 15 s;
// each started from scratch, went for wood for torches again, and no ore was ever mined.
const CONTINUES = new Set([ACTIONS.COLLECT, ACTIONS.HARVEST, ACTIONS.RECOVER_ITEMS, ACTIONS.GO_HOME, ACTIONS.LOOT_CHESTS])

// The tasks waiting to be done, first one first: { id, action, params } and, for a plan's step,
// { plan, step }. The head is what the bot works on when no reflex pre-empts it (src/tasks/selector.js);
// a task keeps its progress on itself, so one pre-empted and started again goes on where it was.
// The task manager (src/tasks/taskManager.js) decides when tasks come and go; this keeps their order.
class TaskQueue {
  constructor () {
    this.list = []
    this.nextId = 1
  }

  get head () {
    return this.list[0] ?? null
  }

  get length () {
    return this.list.length
  }

  has (task) {
    return this.list.includes(task)
  }

  clear () {
    this.list = []
  }

  // A command from the player. "daj mi rudy" while mining: hand them over, then mine on (the task
  // keeps its progress). Anything else replaces the task: one command task at a time. → the task.
  enqueue (action, params) {
    const task = this.make({ action, params })
    this.list = INTERJECTIONS.has(action)
      ? [task, ...this.list.filter(other => !INTERJECTIONS.has(other.action))]
      : [task]
    return task
  }

  // The same job (another count allowed) already queued by the player goes on, taking the new count
  // if one was said. → that task, or null when this command is a new job.
  continueSame (action, params) {
    if (!CONTINUES.has(action)) return null
    const task = this.list.find(other => !INTERJECTIONS.has(other.action))
    if (!task || task.action !== action || task.plan !== undefined || !sameJob(task.params, params)) return null
    if (params.count !== null && params.count !== undefined) task.params.count = params.count
    return task
  }

  // A plan's step, after whatever is queued.
  add (step) {
    this.list.push(this.make(step))
  }

  // Steps ([{ action, params }]) to do before anything else, in this order.
  putFirst (steps) {
    this.list.unshift(...steps.map(step => this.make(step)))
  }

  // The task is done (or given up): off the queue, if it is still at the head.
  finished (task) {
    if (task && this.head === task) this.list.shift()
  }

  // A plan dropped: its step stops.
  dropPlan (id) {
    this.list = this.list.filter(task => task.plan === undefined || task.plan !== id)
  }

  make (step) {
    return { id: this.nextId++, ...step }
  }
}

// Two commands' params ask for the same job when they differ at most in the count.
function sameJob (a = {}, b = {}) {
  return canonical({ ...a, count: null }) === canonical({ ...b, count: null })
}

function canonical (value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => `${key}:${canonical(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

module.exports = { TaskQueue, INTERJECTIONS }
