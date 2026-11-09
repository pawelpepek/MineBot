const { ACTIONS } = require('../actions')
const { selectBehavior, selectionKey, pickThreat, LOW_HEALTH } = require('./selector')
const world = require('../world')
const { Follow } = require('../behaviors/follow')
const { Stay } = require('../behaviors/stay')
const { ComeHere } = require('../behaviors/comeHere')
const { Attack } = require('../behaviors/attack')
const { Flee, SAFE_DISTANCE } = require('../behaviors/flee')
const { Eat } = require('../behaviors/eat')
const { UseBed } = require('../behaviors/useBed')
const { SetSpawnPoint } = require('../behaviors/setSpawnPoint')
const { Collect } = require('../behaviors/collect')
const { Harvest } = require('../behaviors/harvest')
const { Give } = require('../behaviors/give')
const { EquipBest } = require('../behaviors/equipBest')
const { ReportInventory } = require('../behaviors/reportInventory')
const { RecoverItems } = require('../behaviors/recoverItems')
const { Craft } = require('../behaviors/craft')
const { Smelt } = require('../behaviors/smelt')
const { Store, chestByHome } = require('../behaviors/store')
const { TakeFromChest } = require('../behaviors/takeFromChest')
const { HuntForDrops } = require('../behaviors/huntForDrops')
const { dropSource } = require('../animalDrops')
const { SurveyHome } = require('../behaviors/surveyHome')
const { GoTo } = require('../behaviors/goTo')
const { Shoot } = require('../behaviors/shoot')
const { SetChest } = require('../behaviors/setChest')
const { SetMine } = require('../behaviors/setMine')
const { SetHome } = require('../behaviors/setHome')
const { GoHome } = require('../behaviors/goHome')
const { LeadHome } = require('../behaviors/leadHome')
const { PickUp } = require('../behaviors/pickUp')
const { describeActivity } = require('./status')
const { describeRecipe } = require('../behaviors/info')
const { PlanRunner } = require('../plans/planRunner')
const { PlanStore } = require('../plans/planStore')
const { MOBS, isHuntable } = require('../mobs')
const { combatGear } = require('../equipment')

const TICK_MS = 250
const REFLEX_PAUSE_MS = 10000 // after "stój" the bot doesn't pick new fights for a while
const THREAT_RADIUS_BOT = 8
const THREAT_RADIUS_OWNER = 10
const THREAT_CLOSE = 4
const CREEPER_RADIUS = 8 // a creeper this close sends the bot away; it blows up at 3 and hurts up to ~6
const UNSEEN_RADIUS = 4 // behind blocks, a mob counts only this close (src/world.js inSight)
const TARGET_SEARCH_RADIUS = 16
const HUNT_RADIUS = 32 // a named animal is looked for further than any hostile
const SHOOT_RADIUS = 40 // a bow reaches further than a sword
const INTERJECTIONS = new Set([ACTIONS.GIVE, ACTIONS.EQUIP_BEST]) // done in between, then back to the task
// Commands that leave a running plan alone: answers, defending, and the plan commands, which handle
// the plan themselves. Every other command replaces the work and puts the plan aside.
const ANSWERS = new Set([ACTIONS.STATUS, ACTIONS.REPORT_INVENTORY, ACTIONS.RECIPE]) // said at once, the work goes on
const KEEPS_PLAN = new Set([...ANSWERS, ACTIONS.DEFEND_PLAYER,
  ACTIONS.PLAN, ACTIONS.RESUME_PLAN, ACTIONS.LIST_PLANS, ACTIONS.DROP_PLAN, ...INTERJECTIONS])
const FLEE_AGAIN_MS = 30000 // running from the same mob again this soon: no new shout; from a creeper, it waits
const BLOCKED_RADIUS = 24 // a creeper in the way stops blocking once this far (Flee stops at 16)
const BLOCKED_MAX_MS = 90000 // then it tries once more: a creeper may stand there for good
const MAX_DETOURS = 2 // ways round one creeper before it gives up and waits for it to go
const DETOUR_RADIUS = 48 // the creeper is left behind
const DETOUR_MAX_MS = 90000
const DETOUR_MOVED = 3 // the creeper walked this far: the path round it is planned again
const DETOUR_REPLAN_MS = 3000
const BRAVE_MS = 60000 // after "chodź za mną" / "do mnie" it goes past creepers this long…
const BRAVE_CREEPER_RADIUS = 4 // …running only from one this close (it lights up at 3)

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
    this.lastFlee = null // { id, at }: the mob it last started running from
    this.blocked = null // { entity, until }: a creeper in the way of the task or of following
    this.detour = null // { entity, tries, until, from, planned }: the creeper paths are keeping clear of
    this.braveUntil = 0 // the player called it past creepers: their order beats its fear of them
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
    const { say } = this.ctx
    const queued = []
    for (const { action, params } of actions) {
      // A new order is worth another try; running from that creeper again blocks it at once.
      if (!ANSWERS.has(action)) {
        this.blocked = null
        this.endDetour()
        this.braveUntil = 0
      }
      // "chodź za mną" with a creeper in the way: the player wants it there anyway (Nov 1).
      if (action === ACTIONS.FOLLOW || action === ACTIONS.COME_HERE) {
        this.braveUntil = Date.now() + BRAVE_MS
        if (this.brave() && this.running instanceof Flee && !this.running.task && world.isExplosive(this.running.threat)) this.stopRunning()
      }
      // A command that replaces the work puts a running plan aside ("kontynuuj plan" resumes it).
      if (!KEEPS_PLAN.has(action)) this.plans.suspend()
      switch (action) {
        case ACTIONS.PLAN: // the LLM writes it meanwhile (a few seconds); the next tick takes its first step
          this.queue = []
          this.plans.plan(params.goal).catch(err => console.log(`Planning failed: ${err.message}`))
          break
        case ACTIONS.RESUME_PLAN:
          this.queue = []
          this.plans.resume(params)
          break
        case ACTIONS.LIST_PLANS:
          this.plans.list(params) // "jaki jest plan 1?": that plan's steps
          break
        case ACTIONS.DROP_PLAN: {
          const id = this.plans.drop(params)
          this.queue = this.queue.filter(task => task.plan === undefined || task.plan !== id) // its step stops
          break
        }
        case ACTIONS.STOP:
          this.stopRunning()
          this.queue = []
          this.base = ACTIONS.STAY
          this.reflexPauseUntil = Date.now() + REFLEX_PAUSE_MS
          say('stopping')
          break
        case ACTIONS.FOLLOW:
          this.queue = []
          this.base = ACTIONS.FOLLOW
          say('following')
          break
        case ACTIONS.STAY:
          this.queue = []
          this.base = ACTIONS.STAY
          say('staying')
          break
        case ACTIONS.STATUS: // "co robisz?" — answered without touching what it's doing
          say('status', this.describe())
          break
        case ACTIONS.REPORT_INVENTORY: // "ile masz rudy?" while mining: answered now, the mining goes on
          new ReportInventory(this.ctx, params).start()
          break
        case ACTIONS.RECIPE: // "jak zrobić kompostownik?" — from the game's recipes
          say('recipe', describeRecipe(this.ctx.bot.registry, params))
          break
        case ACTIONS.DEFEND_PLAYER:
          this.reflexPauseUntil = 0
          this.base = ACTIONS.FOLLOW
          say('defending')
          break
        default: {
          const task = { id: this.nextTaskId++, action, params }
          // "daj mi rudy" while mining: hand them over, then mine on (the task keeps its progress).
          // Anything else replaces the task: stage 1 runs one command task at a time.
          this.queue = INTERJECTIONS.has(action)
            ? [task, ...this.queue.filter(other => !INTERJECTIONS.has(other.action))]
            : [task]
          queued.push(task)
        }
      }
    }
    this.tick()
    this.acknowledgeWaiting(queued)
  }

  // A command that waits behind a fight, fleeing or eating gets no word of its own until it starts:
  // "Wróć do domu" during a fight with a phantom went unanswered for 26 s, and the player said it
  // three times (Nov 2). Now it hears "Walczę z potworem: fantom. Potem dalej: idę do domu."
  acknowledgeWaiting (queued) {
    const waiting = queued.find(task => this.queue.includes(task))
    if (!waiting || !this.running || this.running.task === waiting) return
    if (['FLEE', 'DEFEND', 'EAT', 'WAIT'].includes(this.selection?.kind)) this.ctx.say('status', this.describe())
  }

  // Called on death: forget everything, keep the base mode. A plan waits for "kontynuuj plan".
  reset () {
    this.plans.suspend()
    this.stopRunning()
    this.queue = []
    this.lastFlee = null
    this.blocked = null
  }

  // Going past creepers because the player called it — not when hurt: at 1.6 hearts and starving
  // it came at "przyjdź do mnie" and a creeper's blast from 4 blocks killed it (Nov 1).
  brave () {
    return Date.now() < this.braveUntil && this.ctx.bot.health > LOW_HEALTH
  }

  // The creeper it waits for, while it is still there and close; null once it is not.
  blockingCreeper () {
    const { bot } = this.ctx
    const entity = this.blocked?.entity
    if (!entity) return null
    if (!entity.isValid || Date.now() > this.blocked.until || world.distanceTo(bot, entity) > BLOCKED_RADIUS) {
      this.blocked = null
      return null
    }
    return entity
  }

  // After running from a creeper the bot goes on, keeping clear of it (walking round or digging past,
  // whichever is shorter), instead of going back the same way. Tried again if the creeper catches
  // up; only when that keeps happening does it wait for it to go (Nov 9: it stood there waiting).
  startDetour (creeper, again) {
    const same = again && this.detour?.entity === creeper
    if (again && !this.detour?.announced) this.ctx.say('goingAround')
    this.detour = {
      entity: creeper,
      tries: same ? this.detour.tries + 1 : 0,
      until: Date.now() + DETOUR_MAX_MS,
      from: creeper.position.clone(),
      planned: Date.now(),
      announced: again || Boolean(this.detour?.announced)
    }
    this.avoid(creeper)
  }

  endDetour () {
    if (!this.detour) return
    this.detour = null
    this.avoid(null)
  }

  avoid (entity) {
    const { bot, movements } = this.ctx
    movements.companion?.avoid(entity)
    movements.mining?.avoid(entity)
    this.replan(bot)
  }

  // The same movements again: pathfinder drops its path and plans a new one for the same goal.
  replan (bot) {
    if (bot.pathfinder.movements) bot.pathfinder.setMovements(bot.pathfinder.movements)
  }

  updateDetour () {
    const { detour } = this
    if (!detour) return
    const { bot } = this.ctx
    if (!detour.entity.isValid || Date.now() > detour.until || world.distanceTo(bot, detour.entity) > DETOUR_RADIUS) return this.endDetour()
    if (detour.entity.position.distanceTo(detour.from) < DETOUR_MOVED || Date.now() - detour.planned < DETOUR_REPLAN_MS) return
    detour.from = detour.entity.position.clone()
    detour.planned = Date.now()
    this.replan(bot)
  }

  snapshot () {
    const { bot, owner } = this.ctx
    const ownerEntity = world.ownerEntity(bot, owner)
    // Distance first: the sight check casts rays, and nearestEntity asks about every entity.
    const reaches = (radius, filter) => e => filter(e) && world.distanceTo(bot, e) <= radius &&
      (world.distanceTo(bot, e) <= UNSEEN_RADIUS || world.inSight(bot, e))
    const nearBot = world.nearestEntity(bot, reaches(THREAT_RADIUS_BOT, world.isHostile), THREAT_RADIUS_BOT)
    const nearOwner = ownerEntity
      ? world.nearestEntity(bot, world.isHostile, THREAT_RADIUS_OWNER, ownerEntity.position)
      : null
    const ownerDistance = ownerEntity ? world.distanceTo(bot, ownerEntity) : null
    const threat = pickThreat({ nearBot, nearOwner, ownerDistance })
    const defending = this.running instanceof Attack && !this.running.done && !this.running.task ? this.running.target : null
    const enemy = defending ?? threat
    // Once running from a creeper, it keeps running until Flee is done (far enough or time up),
    // not just until the creeper is out of CREEPER_RADIUS.
    const fleeingFrom = this.running instanceof Flee && !this.running.done && !this.running.task ? this.running.threat : null
    const brave = this.brave()
    const creeperRadius = brave ? BRAVE_CREEPER_RADIUS : CREEPER_RADIUS
    const gear = combatGear(bot)
    return {
      health: bot.health,
      food: bot.food,
      hasFood: world.bestFood(bot) !== null,
      armed: gear.weapon !== null,
      armor: gear.armor,
      danger: world.nearestEntity(bot, world.isAvoided, SAFE_DISTANCE) ??
        world.nearestEntity(bot, reaches(creeperRadius, world.isExplosive), creeperRadius) ??
        (fleeingFrom && world.isExplosive(fleeingFrom) ? fleeingFrom : null),
      threat,
      threatNearBot: threat !== null && threat === nearBot,
      threatClose: threat !== null && world.distanceTo(bot, threat) < THREAT_CLOSE,
      enemyDistance: enemy ? world.distanceTo(bot, enemy) : null,
      enemyMelee: enemy ? world.isMelee(enemy) : false,
      defending,
      fighting: this.running instanceof Attack && !this.running.done && Boolean(this.running.task),
      reflexesPaused: Date.now() < this.reflexPauseUntil,
      blockedBy: brave ? null : this.blockingCreeper(),
      task: this.queue[0] ?? null,
      base: this.base
    }
  }

  tick () {
    const { bot } = this.ctx
    if (!bot.entity || bot.health <= 0) return
    this.updateDetour()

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
    this.running = this.createBehavior(selection)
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
    const target = this.selection?.kind === 'TASK' ? this.selection.target ?? this.running?.target : null
    return describeActivity({ kind: task ? 'TASK' : null, task, target, base: this.base, sleeping: this.ctx.bot.isSleeping })
  }

  createBehavior (selection) {
    const { ctx } = this
    const { bot, say } = ctx
    switch (selection.kind) {
      case 'FLEE': {
        const { target } = selection
        const again = this.lastFlee?.id === target.id && Date.now() - this.lastFlee.at < FLEE_AGAIN_MS
        this.lastFlee = { id: target.id, at: Date.now() }
        if (world.isExplosive(target)) {
          const at = p => `${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)}`
          console.log(`Running from a creeper at ${at(target.position)} (bot at ${at(bot.entity.position)}, ` +
            `${world.inSight(bot, target) ? 'in sight' : 'behind blocks'})`)
        }
        if (!again) say('fleeing')
        if (world.isExplosive(target)) {
          if (again && (this.blocked?.entity === target || (this.detour?.entity === target && this.detour.tries >= MAX_DETOURS))) {
            const announced = this.blocked?.entity === target && this.blocked.announced
            this.blocked = { entity: target, until: Date.now() + BLOCKED_MAX_MS, announced }
            this.endDetour()
          } else this.startDetour(target, again)
        }
        return new Flee(ctx, target)
      }
      case 'WAIT':
        if (!this.blocked.announced) say('creeperInTheWay')
        this.blocked.announced = true
        return new Stay(ctx)
      case 'EAT':
        say('eating')
        return new Eat(ctx)
      case 'DEFEND':
        // A mob that is only near the owner is the owner's news, not a warning about the bot.
        say(world.distanceTo(bot, selection.target) <= THREAT_RADIUS_BOT ? 'enemySpotted' : 'enemyNearYou', selection.target.name)
        return new Attack(ctx, selection.target)
      case 'TASK':
        return this.createTaskBehavior(selection.task)
      case ACTIONS.STAY:
        return new Stay(ctx)
      default:
        return new Follow(ctx)
    }
  }

  createTaskBehavior (task) {
    const { ctx } = this
    const { bot, say } = ctx
    const nearest = filter => world.nearestEntity(bot, filter, TARGET_SEARCH_RADIUS)
    switch (task.action) {
      case ACTIONS.COME_HERE:
        return new ComeHere(ctx)
      case ACTIONS.ATTACK_NEAREST: {
        const { mob } = task.params
        if (!mob) {
          const target = nearest(world.isHostile)
          say(target ? 'attacking' : 'noEnemies')
          return new Attack(ctx, target)
        }
        if (mob === 'creeper') { // it would blow up in the bot's face; a bow is fine ("strzel do creepera")
          say('wontAttackCreeper')
          return new Attack(ctx, null)
        }
        // "zabij świnkę", "atakuj szkieleta": that kind only, never a named one (src/mobs.js)
        const target = world.nearestEntity(bot, e => isHuntable(e, mob), HUNT_RADIUS)
        say(target ? 'huntingMob' : 'noSuchMob', MOBS[mob].label)
        // what it drops is picked up: meat, and in a plan the wool or string it was hunted for ("zabij pająka")
        const hunt = new Attack(ctx, target, { pickUpDrops: Boolean(MOBS[mob].food) || task.plan !== undefined })
        // a plan's hunt with nothing to hunt hasn't been done: on Nov 4 "zabij pająka" counted as done,
        // the bow's craft failed, and the repairs added more hunts for mobs that weren't there
        if (!target) hunt.failed = `nie widzę w pobliżu: ${MOBS[mob].label}`
        return hunt
      }
      case ACTIONS.FLEE: {
        const threat = nearest(e => world.isHostile(e) || world.isAvoided(e) || world.isExplosive(e))
        say(threat ? 'fleeing' : 'nothingToFlee')
        return new Flee(ctx, threat)
      }
      case ACTIONS.PICK_UP: {
        const item = task.params.entityId !== undefined
          ? bot.entities[task.params.entityId] ?? null
          : nearest(world.isDroppedItem)
        say(item ? 'pickingUp' : 'noItem')
        return new PickUp(ctx, item)
      }
      case ACTIONS.COLLECT: {
        if (dropSource(task.params.items)) return new HuntForDrops(ctx, task) // "przynieś skórę": from animals, not the ground
        if (!task.params.food) return new Collect(ctx, task)
        // "szukaj jedzenia": the nearest animal kept for food, and what it drops
        const target = world.nearestEntity(bot, e => isHuntable(e), HUNT_RADIUS)
        say(target ? 'huntingFood' : 'noFoodAnimals')
        return new Attack(ctx, target, { pickUpDrops: true })
      }
      case ACTIONS.HARVEST:
        return new Harvest(ctx, task)
      case ACTIONS.GO_TO:
        return new GoTo(ctx)
      case ACTIONS.SHOOT_BOW: {
        const { mob } = task.params
        const target = mob ? world.nearestEntity(bot, e => isHuntable(e, mob), SHOOT_RADIUS) : world.nearestEntity(bot, e => world.isHostile(e) || world.isExplosive(e), SHOOT_RADIUS)
        return new Shoot(ctx, target)
      }
      case ACTIONS.STORE:
        return new Store(ctx, task.params)
      case ACTIONS.TAKE_FROM_CHEST:
        return new TakeFromChest(ctx, task.params)
      case ACTIONS.SURVEY_HOME:
        return new SurveyHome(ctx, task.params)
      case ACTIONS.SET_CHEST:
        return new SetChest(ctx, task.params)
      case ACTIONS.SMELT:
        return new Smelt(ctx, task.params)
      case ACTIONS.GIVE:
        return new Give(ctx, task.params)
      case ACTIONS.CRAFT:
        return new Craft(ctx, task.params)
      case ACTIONS.RECOVER_ITEMS:
        return new RecoverItems(ctx)
      case ACTIONS.REPORT_INVENTORY:
        return new ReportInventory(ctx, task.params)
      case ACTIONS.EQUIP_BEST:
        return new EquipBest(ctx)
      case ACTIONS.SET_MINE:
        return new SetMine(ctx, task.params)
      case ACTIONS.SET_HOME:
        return new SetHome(ctx, task.params)
      case ACTIONS.GO_HOME:
        return new GoHome(ctx, task.params)
      case ACTIONS.LEAD_HOME:
        return new LeadHome(ctx, task.params)
      case ACTIONS.SET_SPAWN:
        return task.params.here ? new SetSpawnPoint(ctx) : new UseBed(ctx, 'spawn')
      case ACTIONS.SLEEP:
        return new UseBed(ctx, 'sleep')
      default:
        throw new Error(`No behavior for action ${task.action}`)
    }
  }
}

module.exports = { TaskManager }
