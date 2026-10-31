const { ACTIONS } = require('../actions')
const { selectBehavior, selectionKey, pickThreat } = require('./selector')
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
const { Store } = require('../behaviors/store')
const { GoTo } = require('../behaviors/goTo')
const { Shoot } = require('../behaviors/shoot')
const { SetChest } = require('../behaviors/setChest')
const { SetMine } = require('../behaviors/setMine')
const { SetHome } = require('../behaviors/setHome')
const { GoHome } = require('../behaviors/goHome')
const { LeadHome } = require('../behaviors/leadHome')
const { PickUp } = require('../behaviors/pickUp')
const { describeActivity } = require('./status')
const { MOBS, isHuntable } = require('../mobs')
const { combatGear } = require('../equipment')

const TICK_MS = 250
const REFLEX_PAUSE_MS = 10000 // after "stój" the bot doesn't pick new fights for a while
const THREAT_RADIUS_BOT = 8
const THREAT_RADIUS_OWNER = 10
const THREAT_CLOSE = 4
const CREEPER_RADIUS = 8 // a creeper this close sends the bot away; it blows up at 3 and hurts up to ~6
const TARGET_SEARCH_RADIUS = 16
const HUNT_RADIUS = 32 // a named animal is looked for further than any hostile
const SHOOT_RADIUS = 40 // a bow reaches further than a sword
const INTERJECTIONS = new Set([ACTIONS.GIVE, ACTIONS.EQUIP_BEST]) // done in between, then back to the task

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
    this.nextTaskId = 1
    this.timer = null
    this.waking = false
    this.observer = null // (state, selection) on every tick: the shadow Basal (src/decision/situationShadow.js)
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
    for (const { action, params } of actions) {
      switch (action) {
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
            ? [task, ...this.queue.filter(queued => !INTERJECTIONS.has(queued.action))]
            : [task]
        }
      }
    }
    this.tick()
  }

  // Called on death: forget everything, keep the base mode.
  reset () {
    this.stopRunning()
    this.queue = []
  }

  snapshot () {
    const { bot, owner } = this.ctx
    const ownerEntity = world.ownerEntity(bot, owner)
    const nearBot = world.nearestEntity(bot, world.isHostile, THREAT_RADIUS_BOT)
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
    const gear = combatGear(bot)
    return {
      health: bot.health,
      food: bot.food,
      hasFood: world.bestFood(bot) !== null,
      armed: gear.weapon !== null,
      armor: gear.armor,
      danger: world.nearestEntity(bot, world.isAvoided, SAFE_DISTANCE) ??
        world.nearestEntity(bot, world.isExplosive, CREEPER_RADIUS) ??
        (fleeingFrom && world.isExplosive(fleeingFrom) ? fleeingFrom : null),
      threat,
      threatNearBot: threat !== null && threat === nearBot,
      threatClose: threat !== null && world.distanceTo(bot, threat) < THREAT_CLOSE,
      enemyDistance: enemy ? world.distanceTo(bot, enemy) : null,
      enemyMelee: enemy ? world.isMelee(enemy) : false,
      defending,
      fighting: this.running instanceof Attack && !this.running.done && Boolean(this.running.task),
      reflexesPaused: Date.now() < this.reflexPauseUntil,
      task: this.queue[0] ?? null,
      base: this.base
    }
  }

  tick () {
    const { bot } = this.ctx
    if (!bot.entity || bot.health <= 0) return

    if (this.running) {
      this.running.update?.()
      if (this.running.done) this.finishRunning()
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
    if (this.running.task && this.queue[0] === this.running.task) this.queue.shift()
    if (this.running.staysAfter) this.base = ACTIONS.STAY // "wróć do domu": it waits there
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
    return describeActivity({
      kind: selection?.kind,
      task: selection?.task,
      target: selection?.target ?? this.running?.target,
      pending: this.queue[0] ?? null,
      base: this.base,
      sleeping: this.ctx.bot.isSleeping
    })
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
      case 'FLEE':
        say('fleeing')
        return new Flee(ctx, selection.target)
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
        return new Attack(ctx, target, { pickUpDrops: Boolean(MOBS[mob].food) })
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
        return new GoHome(ctx)
      case ACTIONS.LEAD_HOME:
        return new LeadHome(ctx)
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
