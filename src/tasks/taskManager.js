const { ACTIONS } = require('../actions')
const { KINDS, selectBehavior, selectionKey, pickThreat, THREAT_RADIUS_BOT, GUARD_RADIUS } = require('./selector')
const world = require('../world')
const { Attack } = require('../behaviors/attack')
const { Flee, SAFE_DISTANCE } = require('../behaviors/flee')
const { Block } = require('../behaviors/block')
const { ReportInventory } = require('../behaviors/reportInventory')
const { chestByHome } = require('../behaviors/store')
const { describeActivity } = require('./status')
const { BehaviorFactory } = require('./behaviorFactory')
const { CreeperAvoidance, CREEPER_RADIUS } = require('./creeperAvoidance')
const { Attackers } = require('./attackers')
const { describeRecipe } = require('../behaviors/info')
const { PlanRunner } = require('../plans/planRunner')
const { PlanStore } = require('../plans/planStore')
const { combatGear, shieldOf } = require('../equipment')
const { Shelter } = require('../shelter')

const TICK_MS = 250
const REFLEX_PAUSE_MS = 10000 // after "stój" the bot doesn't pick new fights for a while
const THREAT_RADIUS_OWNER = 10
const THREAT_CLOSE = 4
const UNSEEN_RADIUS = 4 // behind blocks, a mob counts only this close (src/world.js inSight)
const INTERJECTIONS = new Set([ACTIONS.GIVE, ACTIONS.EQUIP_BEST]) // done in between, then back to the task
// Commands that leave a running plan alone: answers, defending, and the plan commands, which handle
// the plan themselves. Every other command replaces the work and puts the plan aside.
const ANSWERS = new Set([ACTIONS.STATUS, ACTIONS.REPORT_INVENTORY, ACTIONS.RECIPE]) // said at once, the work goes on
const KEEPS_PLAN = new Set([...ANSWERS, ACTIONS.DEFEND_PLAYER,
  ACTIONS.PLAN, ACTIONS.RESUME_PLAN, ACTIONS.LIST_PLANS, ACTIONS.DROP_PLAN, ...INTERJECTIONS])
// Long jobs a player repeats when nothing seems to happen: the same job already in hand goes on, with
// its progress, instead of starting over. On Nov 20 "wykop cenne rudy" came three times in 15 s;
// each started from scratch, went for wood for torches again, and no ore was ever mined.
const CONTINUES = new Set([ACTIONS.COLLECT, ACTIONS.HARVEST, ACTIONS.RECOVER_ITEMS, ACTIONS.GO_HOME, ACTIONS.LOOT_CHESTS])

// Owns the task queue and the base mode, and runs exactly one behavior at a time:
// whatever selectBehavior() picks. A pre-empted task stays queued and restarts later.
class TaskManager {
  constructor (ctx) {
    this.ctx = ctx
    this.queue = []
    this.base = ACTIONS.FOLLOW
    this.running = null
    this.runningKey = null
    this.selection = null // what selectBehavior picked for the running behavior
    this.reflexPauseUntil = 0
    this.creepers = new CreeperAvoidance(ctx)
    this.attackers = new Attackers() // mobs that hurt the bot from further than the threat radius
    this.shelter = new Shelter(ctx) // shut in a closed home, mobs outside it don't count
    ctx.bot.on?.('entityHurt', (entity, source) => this.attackers.noteHurt(ctx.bot, entity, source))
    this.behaviors = new BehaviorFactory(ctx)
    this.nextTaskId = 1
    this.timer = null
    this.waking = false
    this.observer = null // (state, selection) on every tick: the shadow Basal (src/decision/situationShadow.js)
    // plans of several steps (src/plans/): kept in ctx.plans across reconnects, in memory without it
    this.plans = new PlanRunner(ctx, ctx.plans ?? new PlanStore(null))
    this.plans.describeActivity = () => this.describe()
  }

  start () {
    if (!this.timer) this.timer = setInterval(() => this.tick(), TICK_MS)
  }

  stop () {
    clearInterval(this.timer)
    this.timer = null
    this.stopRunning()
  }

  // Applies commands coming from a decider.
  handle (actions) {
    const queued = []
    for (const { action, params } of actions) {
      this.noteOrder(action)
      const task = this.applyCommand(action, params)
      if (task) queued.push(task)
    }
    this.tick()
    this.acknowledgeWaiting(queued)
  }

  // What any order changes before it is carried out: the creepers it was held up by, and the plan.
  noteOrder (action) {
    if (!ANSWERS.has(action)) this.creepers.newOrder()
    if (action === ACTIONS.FOLLOW || action === ACTIONS.COME_HERE) {
      this.creepers.calledPast()
      if (this.creepers.brave() && this.running instanceof Flee && !this.running.task && world.isExplosive(this.running.threat)) this.stopRunning()
    }
    // A command that replaces the work puts a running plan aside ("kontynuuj plan" resumes it).
    if (!KEEPS_PLAN.has(action)) this.plans.suspend()
  }

  // Carries out one command. → the task it queued, if it did.
  applyCommand (action, params) {
    const { say } = this.ctx
    switch (action) {
      case ACTIONS.PLAN: // the LLM writes it meanwhile (a few seconds); the next tick takes its first step
        this.queue = []
        this.plans.plan(params.goal).catch(err => console.log(`Planning failed: ${err.message}`))
        return null
      case ACTIONS.RESUME_PLAN:
        this.queue = []
        this.plans.resume(params)
        return null
      case ACTIONS.LIST_PLANS:
        this.plans.list(params) // "jaki jest plan 1?": that plan's steps
        return null
      case ACTIONS.DROP_PLAN: {
        const id = this.plans.drop(params)
        this.queue = this.queue.filter(task => task.plan === undefined || task.plan !== id) // its step stops
        return null
      }
      case ACTIONS.STOP:
        this.stopRunning()
        this.queue = []
        this.base = ACTIONS.STAY
        this.reflexPauseUntil = Date.now() + REFLEX_PAUSE_MS
        say('stopping')
        return null
      case ACTIONS.FOLLOW:
        this.queue = []
        this.base = ACTIONS.FOLLOW
        say('following')
        return null
      case ACTIONS.STAY:
        this.queue = []
        this.base = ACTIONS.STAY
        say('staying')
        return null
      case ACTIONS.STATUS: // "co robisz?" — answered without touching what it's doing
        say('status', this.describe())
        return null
      case ACTIONS.REPORT_INVENTORY: // "ile masz rudy?" while mining: answered now, the mining goes on
        new ReportInventory(this.ctx, params).start()
        return null
      case ACTIONS.RECIPE: // "jak zrobić kompostownik?" — from the game's recipes
        say('recipe', describeRecipe(this.ctx.bot.registry, params))
        return null
      case ACTIONS.DEFEND_PLAYER:
        this.reflexPauseUntil = 0
        this.base = ACTIONS.FOLLOW
        say('defending')
        return null
      default:
        return this.continueSame(action, params) ?? this.enqueue(action, params)
    }
  }

  // The same job (another count allowed) already queued by the player: it goes on, taking the new
  // count if one was said, and the player hears what it is doing. → that task, or null.
  continueSame (action, params) {
    if (!CONTINUES.has(action)) return null
    const task = this.queue.find(other => !INTERJECTIONS.has(other.action))
    if (!task || task.action !== action || task.plan !== undefined || !sameJob(task.params, params)) return null
    if (params.count !== null && params.count !== undefined) task.params.count = params.count
    this.ctx.say('alreadyDoing', this.describe())
    return task
  }

  // "daj mi rudy" while mining: hand them over, then mine on (the task keeps its progress).
  // Anything else replaces the task: stage 1 runs one command task at a time.
  enqueue (action, params) {
    const task = { id: this.nextTaskId++, action, params }
    this.queue = INTERJECTIONS.has(action)
      ? [task, ...this.queue.filter(other => !INTERJECTIONS.has(other.action))]
      : [task]
    return task
  }

  // A command that waits behind a fight, fleeing or eating gets no word of its own until it starts:
  // "Wróć do domu" during a fight with a phantom went unanswered for 26 s, and the player said it
  // three times (Nov 2). Now it hears "Walczę z potworem: fantom. Potem dalej: idę do domu."
  acknowledgeWaiting (queued) {
    const waiting = queued.find(task => this.queue.includes(task))
    if (!waiting || !this.running || this.running.task === waiting) return
    if ([KINDS.FLEE, KINDS.BLOCK, KINDS.DEFEND, KINDS.EAT, KINDS.WAIT].includes(this.selection?.kind)) this.ctx.say('status', this.describe())
  }

  // Called on death: forget everything, keep the base mode. A plan waits for "kontynuuj plan".
  reset () {
    this.plans.suspend()
    this.stopRunning()
    this.queue = []
    this.creepers.reset()
    this.attackers.reset()
  }

  // A mob within the radius counts if the bot can see it (or it is right next to it) and no closed
  // house is between them. Distance first: the sight check casts rays, and nearestEntity asks about
  // every entity. Shut in a closed home, mobs outside it can't get to the bot (src/shelter.js) —
  // checked last, as it looks round the house.
  reaches (e, radius) {
    const distance = world.distanceTo(this.ctx.bot, e)
    return distance <= radius && (distance <= UNSEEN_RADIUS || world.inSight(this.ctx.bot, e)) && !this.shelter.shutOut(e)
  }

  // Where the rules count a dangerous mob, as snapshot() does: 'bot' — a danger or threat to the bot
  // itself; 'owner' — a hostile only near an owner the bot is close enough to help; null — too far,
  // out of sight or shut out, so the rules ignore it. The shadow Basal gets the same list: given every
  // mob within 16 blocks, it fled or fought in 774 situations where the rules carried on
  // (doc/basal-experiments.md#situations).
  whereMob (e) {
    const { bot, owner } = this.ctx
    if (world.isAvoided(e)) return world.distanceTo(bot, e) <= SAFE_DISTANCE && !this.shelter.shutOut(e) ? 'bot' : null
    if (world.isExplosive(e) && this.reaches(e, this.creepers.radiusFor(e))) return 'bot'
    if (!world.isHostile(e)) return null
    if (this.reaches(e, THREAT_RADIUS_BOT) || this.attackers.counts(bot, e)) return 'bot'
    const ownerEntity = world.ownerEntity(bot, owner)
    if (!ownerEntity || world.distanceTo(bot, ownerEntity) > GUARD_RADIUS) return null
    if (e.position.distanceTo(ownerEntity.position) > THREAT_RADIUS_OWNER) return null
    return this.shelter.shutOut(e) && this.shelter.inside(ownerEntity) ? null : 'owner'
  }

  snapshot () {
    const { bot, owner } = this.ctx
    const ownerEntity = world.ownerEntity(bot, owner)
    const shutOut = e => this.shelter.shutOut(e)
    const within = (e, radius) => this.reaches(e, radius)
    // …or one that hurt the bot lately from further off, or out of sight (src/tasks/attackers.js)
    const nearBot = world.nearestEntity(bot, e => world.isHostile(e) && within(e, THREAT_RADIUS_BOT), THREAT_RADIUS_BOT) ??
      this.attackers.nearest(bot)
    // The owner in the house with the bot: mobs outside can't get to them either.
    const nearOwner = ownerEntity
      ? world.nearestEntity(bot, e => world.isHostile(e) && !(shutOut(e) && this.shelter.inside(ownerEntity)),
        THREAT_RADIUS_OWNER, ownerEntity.position)
      : null
    const ownerDistance = ownerEntity ? world.distanceTo(bot, ownerEntity) : null
    const threat = pickThreat({ nearBot, nearOwner, ownerDistance })
    const defending = this.running instanceof Attack && !this.running.done && !this.running.task ? this.running.target : null
    const enemy = defending ?? threat
    // Once running from a creeper or blocking it, it keeps on until Flee or Block is done (far
    // enough, gone, or time up), not just until the creeper is out of its radius.
    const escaping = (this.running instanceof Flee || this.running instanceof Block) && !this.running.done && !this.running.task
      ? this.running.threat
      : null
    const creeper = world.nearestEntity(bot, e => world.isExplosive(e) && within(e, this.creepers.radiusFor(e)), CREEPER_RADIUS)
    const danger = world.nearestEntity(bot, e => world.isAvoided(e) && !shutOut(e), SAFE_DISTANCE) ??
      creeper ?? (escaping && world.isExplosive(escaping) && !shutOut(escaping) ? escaping : null)
    const gear = combatGear(bot)
    return {
      health: bot.health,
      food: bot.food,
      hasFood: world.bestFood(bot) !== null,
      armed: gear.weapon !== null,
      armor: gear.armor,
      danger,
      canBlock: danger !== null && world.isExplosive(danger) && shieldOf(bot) !== null,
      threat,
      threatNearBot: threat !== null && threat === nearBot,
      threatClose: threat !== null && world.distanceTo(bot, threat) < THREAT_CLOSE,
      enemyDistance: enemy ? world.distanceTo(bot, enemy) : null,
      enemyMelee: enemy ? world.isMelee(enemy) : false,
      defending,
      fighting: this.running instanceof Attack && !this.running.done && Boolean(this.running.task),
      reflexesPaused: Date.now() < this.reflexPauseUntil,
      blockedBy: this.creepers.blockedBy(),
      stuck: Boolean(this.ctx.stuckWatch?.pending),
      task: this.queue[0] ?? null,
      base: this.base
    }
  }

  tick () {
    const { bot } = this.ctx
    if (!bot.entity || bot.health <= 0) return
    this.creepers.update()

    if (this.running) {
      this.running.update?.()
      if (this.running.done) this.finishRunning()
    }
    // Nothing queued: a plan's step has just finished, or one is waiting to start.
    if (this.queue.length === 0) {
      const step = this.plans.next()
      if (step) this.queue.push({ id: this.nextTaskId++, ...step })
    }

    const state = this.snapshot()
    const selection = selectBehavior(state)
    try {
      this.observer?.(state, selection)
    } catch (err) {
      console.log(`Observer failed: ${err.message}`)
    }
    const key = selectionKey(selection)
    if (key === this.runningKey) return

    this.stopRunning()
    // Nothing but sleeping works from a bed: get up first and start once the server confirms.
    if (bot.isSleeping && selection.task?.action !== ACTIONS.SLEEP) {
      this.wakeUp()
      return
    }
    if (selection.kind === KINDS.FLEE) this.creepers.noteFlight(selection.target)
    if (selection.kind === KINDS.BLOCK) this.creepers.noteBlock(selection.target)
    if (selection.kind === KINDS.WAIT) this.creepers.announceWait()
    this.running = this.behaviors.create(selection)
    this.runningKey = key
    this.selection = selection
    this.running.task = selection.task ?? null
    this.running.start()
  }

  wakeUp () {
    if (this.waking) return
    this.waking = true
    this.ctx.bot.wake()
      .catch(() => {}) // already awake — the next tick sees it
      .finally(() => { this.waking = false })
  }

  finishRunning () {
    const { task, needsPlan, failed } = this.running
    if (task && this.queue[0] === task) this.queue.shift()
    // A job that wants more done next, in order ("obsługuj hutę" short of ore: dig it, then serve
    // again). Not a plan's step: a plan has its own next steps. A new command drops them with the rest.
    const followUps = task?.plan === undefined ? this.running.followUps ?? [] : []
    this.queue.unshift(...followUps.map(step => ({ id: this.nextTaskId++, ...step })))
    if (this.running instanceof Block && this.running.timedOut) this.creepers.noteStandoff(this.running.threat)
    // "zrób żelazny kilof" with no iron, "wykop żelazo" with no pickaxe: the player's command becomes
    // a plan the LLM writes, which gets what was missing first. Not a plan's own step: its failure
    // is the plan's to repair. Next turn of the event loop: handle() ticks, and this is inside a tick.
    const planning = needsPlan && task && task.plan === undefined && this.ctx.planner
    if ((needsPlan || failed) && task?.plan !== undefined) this.plans.noteFailure(task, failed ?? needsPlan, { failed: Boolean(failed) })
    if (planning) setImmediate(() => this.handle([{ action: ACTIONS.PLAN, params: { goal: needsPlan } }]))
    else if (task && task.plan === undefined && this.queue.length === 0) this.plans.remind() // a plan put aside, mentioned once
    if (this.running.staysAfter) this.base = ACTIONS.STAY // "wróć do domu": it waits there
    // Home: it sees what is there now (after the chest got its share, so that is counted too)…
    if (this.running.arrivedHome && this.ctx.homes) this.queue.unshift({ id: this.nextTaskId++, action: ACTIONS.SURVEY_HOME, params: { key: this.running.homeKey, quiet: true } })
    // …and first what it gathered goes into the chest there; it keeps gear, tools, food, torches, bow and arrows.
    if (this.running.arrivedHome && chestByHome(this.ctx.places, this.running.homeKey)) {
      this.queue.unshift({ id: this.nextTaskId++, action: ACTIONS.STORE, params: { home: true } })
    }
    // A finished behavior still holds things only stop() releases: event listeners, a pvp target
    // (pvp ignores attack() on the same entity while it is set), a pathfinder goal.
    this.stopRunning()
  }

  stopRunning () {
    if (!this.running) return
    this.running.stop()
    this.running = null
    this.runningKey = null
    this.selection = null
  }

  describe () {
    const selection = this.running ? this.selection : null
    const activity = describeActivity({
      kind: selection?.kind,
      task: selection?.task,
      target: selection?.target ?? this.running?.target,
      pending: this.queue[0] ?? null,
      base: this.base,
      sleeping: this.ctx.bot.isSleeping
    })
    const plan = this.plans.describeStep(this.queue[0]) // "Plan 1, żelazny kilof, krok 3 z 8."
    return plan ? `${plan} ${activity}` : activity
  }

  // The task or mode alone, without the rules' fleeing, eating or fighting off a mob: the shadow
  // Basal must not read the rules' answer in its question.
  describeWork () {
    const task = this.queue[0] ?? null
    const target = this.selection?.kind === KINDS.TASK ? this.selection.target ?? this.running?.target : null
    return describeActivity({ kind: task ? KINDS.TASK : null, task, target, base: this.base, sleeping: this.ctx.bot.isSleeping })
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

module.exports = { TaskManager }
