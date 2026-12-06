const { ACTIONS } = require('../actions')
const { KINDS, THREAT_RADIUS_BOT } = require('./selector')
const world = require('../world/world')
const { MOBS, isHuntable } = require('../world/mobs')
const { dropSource } = require('../world/animalDrops')
const { Follow } = require('../behaviors/follow')
const { Stay } = require('../behaviors/stay')
const { ComeHere } = require('../behaviors/comeHere')
const { Attack } = require('../behaviors/attack')
const { Flee } = require('../behaviors/flee')
const { Block } = require('../behaviors/block')
const { Eat } = require('../behaviors/eat')
const { UseBed } = require('../behaviors/useBed')
const { SetSpawnPoint } = require('../behaviors/setSpawnPoint')
const { Collect } = require('../behaviors/collect')
const { Harvest } = require('../behaviors/harvest')
const { Give } = require('../behaviors/give')
const { EquipBest } = require('../behaviors/equipBest')
const { ReportInventory } = require('../behaviors/reportInventory')
const { RecoverItems } = require('../behaviors/recoverItems')
const { LootChests } = require('../behaviors/lootChests')
const { Craft } = require('../behaviors/craft')
const { Smelt } = require('../behaviors/smelt')
const { Store } = require('../behaviors/store')
const { TakeFromChest } = require('../behaviors/takeFromChest')
const { HuntForDrops } = require('../behaviors/huntForDrops')
const { SurveyHome } = require('../behaviors/surveyHome')
const { GoTo } = require('../behaviors/goTo')
const { Shoot } = require('../behaviors/shoot')
const { SetChest } = require('../behaviors/setChest')
const { SetSmelter } = require('../behaviors/setSmelter')
const { ServeSmelter } = require('../behaviors/serveSmelter')
const { SetMine } = require('../behaviors/setMine')
const { SetHome } = require('../behaviors/setHome')
const { SetAnvil } = require('../behaviors/setAnvil')
const { RepairPickaxe } = require('../behaviors/repairPickaxe')
const { GoHome } = require('../behaviors/goHome')
const { LeadHome } = require('../behaviors/leadHome')
const { PickUp } = require('../behaviors/pickUp')
const { Escape } = require('../behaviors/escape')

const TARGET_SEARCH_RADIUS = 16
const HUNT_RADIUS = 32 // a named animal is looked for further than any hostile
const SHOOT_RADIUS = 40 // a bow reaches further than a sword

// How each action in the task queue becomes a behavior. A new action that runs as a task adds a line here.
const TASK_BEHAVIORS = {
  [ACTIONS.COME_HERE]: ctx => new ComeHere(ctx),
  [ACTIONS.ATTACK_NEAREST]: attackNearest,
  [ACTIONS.FLEE]: fleeFromNearest,
  [ACTIONS.PICK_UP]: pickUp,
  [ACTIONS.COLLECT]: collect,
  [ACTIONS.HARVEST]: (ctx, task) => new Harvest(ctx, task),
  [ACTIONS.GO_TO]: ctx => new GoTo(ctx),
  [ACTIONS.SHOOT_BOW]: shootBow,
  [ACTIONS.STORE]: (ctx, task) => new Store(ctx, task.params),
  [ACTIONS.TAKE_FROM_CHEST]: (ctx, task) => new TakeFromChest(ctx, task.params),
  [ACTIONS.SURVEY_HOME]: (ctx, task) => new SurveyHome(ctx, task.params),
  [ACTIONS.SET_CHEST]: (ctx, task) => new SetChest(ctx, task.params),
  [ACTIONS.SET_SMELTER]: (ctx, task) => new SetSmelter(ctx, task.params),
  [ACTIONS.SERVE_SMELTER]: (ctx, task) => new ServeSmelter(ctx, task.params),
  [ACTIONS.SET_ANVIL]: (ctx, task) => new SetAnvil(ctx, task.params),
  [ACTIONS.REPAIR_PICKAXE]: (ctx, task) => new RepairPickaxe(ctx, task.params),
  [ACTIONS.SMELT]: (ctx, task) => new Smelt(ctx, task.params),
  [ACTIONS.GIVE]: (ctx, task) => new Give(ctx, task.params),
  [ACTIONS.CRAFT]: (ctx, task) => new Craft(ctx, task.params),
  [ACTIONS.RECOVER_ITEMS]: ctx => new RecoverItems(ctx),
  [ACTIONS.LOOT_CHESTS]: (ctx, task) => new LootChests(ctx, task),
  [ACTIONS.REPORT_INVENTORY]: (ctx, task) => new ReportInventory(ctx, task.params),
  [ACTIONS.EQUIP_BEST]: ctx => new EquipBest(ctx),
  [ACTIONS.SET_MINE]: (ctx, task) => new SetMine(ctx, task.params),
  [ACTIONS.SET_HOME]: (ctx, task) => new SetHome(ctx, task.params),
  [ACTIONS.GO_HOME]: (ctx, task) => new GoHome(ctx, task.params),
  [ACTIONS.LEAD_HOME]: (ctx, task) => new LeadHome(ctx, task.params),
  [ACTIONS.SET_SPAWN]: (ctx, task) => task.params.here ? new SetSpawnPoint(ctx) : new UseBed(ctx, 'spawn'),
  [ACTIONS.SLEEP]: ctx => new UseBed(ctx, 'sleep')
}

// Makes the behavior for what selectBehavior() picked, finding its target and saying what the bot
// is about to do. It keeps no state: the queue and the memory of fights are the task manager's.
class BehaviorFactory {
  constructor (ctx) {
    this.ctx = ctx
  }

  create (selection) {
    const { ctx } = this
    const { bot, say } = ctx
    switch (selection.kind) {
      case KINDS.FLEE:
        return new Flee(ctx, selection.target)
      case KINDS.BLOCK:
        return new Block(ctx, selection.target)
      case KINDS.WAIT:
        return new Stay(ctx)
      case KINDS.ESCAPE:
        return new Escape(ctx, ctx.stuckWatch?.take() ?? undefined)
      case KINDS.EAT:
        say('eating')
        return new Eat(ctx)
      case KINDS.DEFEND:
        // A mob that is only near the owner is the owner's news, not a warning about the bot.
        say(world.distanceTo(bot, selection.target) <= THREAT_RADIUS_BOT ? 'enemySpotted' : 'enemyNearYou', selection.target.name)
        return new Attack(ctx, selection.target)
      case KINDS.TASK:
        return this.forTask(selection.task)
      case ACTIONS.STAY:
        return new Stay(ctx)
      default:
        return new Follow(ctx)
    }
  }

  forTask (task) {
    const make = TASK_BEHAVIORS[task.action]
    if (!make) throw new Error(`No behavior for action ${task.action}`)
    return make(this.ctx, task)
  }
}

function nearest (ctx, filter, radius = TARGET_SEARCH_RADIUS) {
  return world.nearestEntity(ctx.bot, filter, radius)
}

function attackNearest (ctx, task) {
  const { say } = ctx
  const { mob } = task.params
  if (!mob) {
    const target = nearest(ctx, world.isHostile)
    say(target ? 'attacking' : 'noEnemies')
    return new Attack(ctx, target)
  }
  if (mob === 'creeper') { // it would blow up in the bot's face; a bow is fine ("strzel do creepera")
    say('wontAttackCreeper')
    return new Attack(ctx, null)
  }
  // "zabij świnkę", "atakuj szkieleta": that kind only, never a named one (src/world/mobs.js)
  const target = nearest(ctx, e => isHuntable(e, mob), HUNT_RADIUS)
  say(target ? 'huntingMob' : 'noSuchMob', MOBS[mob].label)
  return new Attack(ctx, target, {
    // what it drops is picked up: meat, and in a plan the wool or string it was hunted for ("zabij pająka")
    pickUpDrops: Boolean(MOBS[mob].food) || task.plan !== undefined,
    // a plan's hunt with nothing to hunt hasn't been done: on Nov 4 "zabij pająka" counted as done,
    // the bow's craft failed, and the repairs added more hunts for mobs that weren't there
    noTarget: `nie widzę w pobliżu: ${MOBS[mob].label}`
  })
}

function fleeFromNearest (ctx) {
  const threat = nearest(ctx, e => world.isHostile(e) || world.isAvoided(e) || world.isExplosive(e))
  ctx.say(threat ? 'fleeing' : 'nothingToFlee')
  return new Flee(ctx, threat)
}

function pickUp (ctx, task) {
  const { entityId } = task.params
  const item = entityId !== undefined ? ctx.bot.entities[entityId] ?? null : nearest(ctx, world.isDroppedItem)
  ctx.say(item ? 'pickingUp' : 'noItem')
  return new PickUp(ctx, item)
}

function collect (ctx, task) {
  if (dropSource(task.params.items)) return new HuntForDrops(ctx, task) // "przynieś skórę": from animals, not the ground
  if (!task.params.food) return new Collect(ctx, task)
  // "szukaj jedzenia": the nearest animal kept for food, and what it drops
  const target = nearest(ctx, e => isHuntable(e), HUNT_RADIUS)
  ctx.say(target ? 'huntingFood' : 'noFoodAnimals')
  return new Attack(ctx, target, { pickUpDrops: true })
}

function shootBow (ctx, task) {
  const { mob } = task.params
  const target = mob
    ? nearest(ctx, e => isHuntable(e, mob), SHOOT_RADIUS)
    : nearest(ctx, e => world.isHostile(e) || world.isExplosive(e), SHOOT_RADIUS)
  return new Shoot(ctx, target)
}

module.exports = { BehaviorFactory, TASK_BEHAVIORS }
