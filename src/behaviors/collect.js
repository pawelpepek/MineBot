const { resolveResource, resolveItems, resolveOreGroup } = require('../world/resources')
const { makeSpace, tierOf, MIN_FREE_SLOTS } = require('../items/inventorySpace')
const { botDimension } = require('../movement/ownerLocator')
const { choosePortal } = require('../movement/portals')
const { lightUp } = require('../world/torches')
const { nextTick } = require('../delay')
const { walkFar } = require('../movement/longWalk')
const { goals } = require('mineflayer-pathfinder')
const { Job } = require('./job')
const { PICKAXE_RESERVE, hasPickaxe, pickaxeUsesLeft } = require('../items/pickaxe')
const { collectGoal } = require('./collect/goal')
const { TargetFinder, CLOSE_BELOW, IN_MINE_DEPTH } = require('./collect/targets')
const { TargetWatch } = require('./collect/targetWatch')
const { prepareTorches } = require('./collect/torches')

const AT_MINE = 8 // closer to the mine entrance than this, the bot is already there
const VEIN_EXTRA = 12 // at most this many more blocks than asked for (the largest veins are ~10)
// Ore further below the bot than FAR_BELOW is dug down to in stretches of DESCENT_LEG blocks
// (descendTo), until it is no more than CLOSE_BELOW under the bot.
const FAR_BELOW = 16
const DESCENT_LEG = 12
const DESCENT_ARRIVE = 2 // a stretch ends this close to its end point
const DESCENT_FAILS = 3 // this many ores it couldn't dig down to: it stops trying

// Mines a resource with mineflayer-collectblock until the bot holds the requested amount more
// than when the task began, then finishes. One block at a time, so it can be interrupted
// between blocks; progress lives on the task, so a resumed task continues the count.
// Ores and stone, when the player has shown a mine ("tu jest kopalnia"), are mined from there:
// the bot walks to the entrance and takes the blocks nearest to it, instead of digging a new hole
// where it stands (one such hole kept flooding). Ore right beside the bot comes first, though:
// walking to the mine with iron right beside it is a waste (asked for in game). Not stone, which
// is beside it almost everywhere.
// Its parts (src/behaviors/collect/): what it is after and how far it got (goal.js), which block
// next (targets.js), giving up a block the way to which leads nowhere (targetWatch.js), and torches
// before going underground (torches.js).
class Collect extends Job {
  constructor (ctx, task) {
    super(ctx, task.params)
    this.task = task
    this.watch = new TargetWatch(ctx.bot, task)
    this.nested = null // the collect or smelt for torch materials, while it runs (collect/torches.js)
  }

  // the block it is after, for "co robisz?"
  get target () {
    return this.watch.target
  }

  // Called every tick by the task manager.
  update () {
    this.watch.update()
    this.nested?.update?.()
  }

  start () {
    this.watch.attach()
    super.start()
  }

  async run () {
    const { bot, say, movements } = this.ctx
    const { params } = this.task
    if (!params.resource && !params.items && !params.ores) return say('whatToCollect')
    const resource = resolveWanted(bot.registry, params)
    if (resource.blockIds.length === 0) return say('wontMine', params.label)
    this.resource = this.watch.resource = resource
    const goal = collectGoal(bot, this.task, resource)
    const failed = this.task.failed ??= new Set()
    const finder = new TargetFinder(this.ctx, failed, { deep: params.deep })

    const tools = harvestTools(bot, resource)
    const pickaxeNeeded = tools && [...tools].some(name => name.endsWith('_pickaxe'))
    if (pickaxeNeeded && pickaxeUsesLeft(bot) < PICKAXE_RESERVE && hasPickaxe(bot)) return say('pickaxeAlmostBroken')
    if (tools && !bot.inventory.items().some(item => tools.has(item.name))) {
      // the task manager turns this into a plan that makes the pickaxe first (needsPlan), with an LLM
      this.needsPlan = `wykop ${params.count ?? resource.defaultCount} ${resource.label}; nie mam ${hasPickaxe(bot) ? 'dość dobrego kilofa' : 'kilofa'}`
      return say(hasPickaxe(bot) ? 'needBetterTool' : 'needTool')
    }
    if (resource.dimension && resource.dimension !== botDimension(bot) && !await this.crossTo(resource)) return
    if (goal.progressAtStart === 0) this.announce('collecting', resource.label)
    this.useMovements('mining')
    // a smelter trip makes no torches (params.torches false): the coal goes to the smelter
    if (resource.underground && params.torches !== false) await prepareTorches(this, resource.label)
    if (this.stopped) return
    const mine = resource.underground ? finder.mine() : null
    if (mine && bot.entity.position.distanceTo(mine) > AT_MINE && !finder.inMine(mine) && !finder.oreNearby(resource)) {
      say('goingToMine')
      try {
        await this.watch.walk(() => this.goNear(mine))
      } catch (err) {
        if (this.stopped) return
        console.log(`Collect: walking to the mine: ${err.message}`)
        return say('cantReachMine')
      }
    }
    if (this.stopped) return
    this.ctx.collecting = resource.drops // making space never drops what is being collected
    const forTier = Math.max(...[...resource.drops].map(tierOf))

    const mined = [] // where it took blocks: the vein it is in
    const entrance = mine ?? bot.entity.position.clone() // the way out, if the pickaxe wears down
    let veinExtra = 0
    let descentFails = 0
    while (!this.stopped) {
      // Enough — but ore comes in veins, and leaving half a vein of diamonds behind is a waste:
      // the rest of the vein it is in still gets mined (only that vein, not every ore in sight).
      const { collected, enough, active, wanted, extras, deep = true } = goal.round()
      this.task.progress = collected
      if (enough && (!resource.ore || veinExtra >= VEIN_EXTRA)) return this.announce('collected', collected)
      if (pickaxeNeeded && pickaxeUsesLeft(bot) < PICKAXE_RESERVE) return this.leaveBeforePickaxeBreaks(entrance, collected)
      if (bot.inventory.emptySlotCount() <= MIN_FREE_SLOTS) {
        // room for stone may cost junk, not blocks or gear; room for ore or logs may cost more
        const dropped = await makeSpace(bot, { owner: this.ctx.owner, keep: resource.drops, forTier })
        if (dropped.length > 0) say('droppingJunk')
        if (this.stopped) return
      }
      if (bot.inventory.emptySlotCount() === 0) return say('noRoomFor', resource.label)

      let block = enough ? finder.inVein(active, mined) : finder.beside(extras) ?? finder.next(wanted, mine, { deep })
      if (!block && enough) return this.announce('collected', collected)
      if (!block && !deep) { // none of what comes first (coal for the smelter) up here: on with the rest
        console.log(`Collect: no more ${wanted.blockIds.map(id => bot.registry.blocks[id].name).join(', ')} near ${bot.entity.position.floored()}, going on with the rest`)
        this.task.firstPassed = true
        continue
      }
      // in a plan, why the step isn't done goes to the repair: "zetnij 4 drewna" with no tree near
      // was rewritten twice into the same steps (Nov 4)
      if (!block) return this.endShort(collected, 'nothingToCollect', `nie widzę w pobliżu: ${resource.label}`)
      if (enough) veinExtra++

      if (isFarBelow(bot, block)) {
        if (!this.task.descending) say('diggingDown', resource.label)
        this.task.descending = true
        const reached = await this.descendTo(block, wanted, finder)
        if (this.stopped) return
        if (!reached) {
          failed.add(block.position.toString())
          if (++descentFails < DESCENT_FAILS) continue
          return this.endShort(collected, 'cantDigDown', `nie mogę się dokopać do: ${resource.label}`)
        }
        block = reached
      }

      movements.mining.allowedTargets = new Set([block.position.toString()])
      const dug = await this.dig(block)
      if (dug === 'noTool') return say(hasPickaxe(bot) ? 'needBetterTool' : 'needTool')
      if (this.stopped) return
      if (dug === 'mined') {
        mined.push(block.position)
        this.task.oreBlocks = (this.task.oreBlocks ?? 0) + 1
      }
      if (resource.underground) {
        // a dark corridor fills with mobs: twice in game the bot died to zombies 50 blocks down
        await lightUp(bot, { craft: this.task.params.torches !== false }).catch(err => console.log(`Collect: no torch placed (${err.message})`))
      }
      await nextTick() // never spin without letting physics, chat and timers run
    }
  }

  // Mines one block; one it can't is never tried again in this task. → 'mined', 'failed', or
  // 'noTool' when nothing it carries harvests it (nothing when stopped).
  async dig (block) {
    const { bot } = this.ctx
    const failed = this.task.failed
    this.watch.aim(block)
    try {
      await bot.collectBlock.collect(block)
      // collectblock quietly leaves a block alone when it won't break it (water or gravel next to
      // it, a tool that can't harvest it) and resolves as if it had worked. Retrying such a block
      // spun the loop until Node ran out of memory, so a block still in place counts as failed.
      if (bot.blockAt(block.position)?.type === block.type) {
        failed.add(block.position.toString())
        console.log(`Collect: ${block.name} at ${block.position} was left in place (${this.whyLeft(block)}), skipping it`)
        return 'failed'
      }
      return 'mined'
    } catch (err) {
      if (this.stopped) return
      if (err.name === 'NoItem') return 'noTool'
      failed.add(block.position.toString())
      console.log(`Collect: skipping ${block.name} at ${block.position} (${err.message})`)
      return 'failed'
    } finally {
      this.watch.clear()
    }
  }

  // Why collectblock left the block alone, for the log: pathfinder's rule against breaking it (a
  // liquid beside it, gravel over it — the finder skips those, but the world changes on the way), the
  // tool in hand, or neither (out of reach, or the dig never finished).
  whyLeft (block) {
    const { bot, movements } = this.ctx
    const refusal = movements.mining.breakRefusal?.(bot.blockAt(block.position) ?? block)
    if (refusal) return refusal
    if (bot.heldItem && !block.canHarvest(bot.heldItem.type)) return `${bot.heldItem.name} can't harvest it`
    return `not dug, bot at ${bot.entity.position.floored()}`
  }

  // Nothing more to take: what it got so far, or — with nothing at all — why, for a plan's repair.
  endShort (collected, key, why) {
    return collected > 0 ? this.announce('collectedSome', collected) : this.fail(key, why, this.resource.label)
  }

  // The last pickaxe nearly worn out: mining stops while it can still dig the way back up to the
  // mine entrance, or to where the task began. A pickaxe that broke 60 blocks down left the bot shut
  // in deepslate for two weeks (src/items/pickaxe.js).
  async leaveBeforePickaxeBreaks (entrance, collected) {
    const { bot, say } = this.ctx
    if (collected === 0) this.failed = 'kilof prawie się zepsuł'
    if (bot.entity.position.y >= entrance.y - IN_MINE_DEPTH) return say('pickaxeAlmostBroken')
    say('pickaxeWornOutLeaving')
    console.log(`Collect: ${pickaxeUsesLeft(bot)} pickaxe uses left, leaving for ${entrance.floored()} from ${bot.entity.position.floored()}`)
    const reached = await walkFar(bot, new goals.GoalNear(entrance.x, entrance.y, entrance.z, AT_MINE / 2), {
      stopped: () => this.stopped,
      label: 'Collect out of the mine'
    })
    if (this.stopped) return
    say(reached ? 'outOfMine' : 'cantReachMine')
  }

  // Ore far below the bot (diamonds at y -58, the bot at 63) is too far for one path: collectblock
  // gives pathfinder 20 s, and a way through 120 blocks of rock takes far longer to find — every
  // block dug costs more than the distance promises, so A* spreads through the rock. So the bot digs
  // down towards it in stretches of DESCENT_LEG blocks, each found whole before a step is taken
  // (src/movement/longWalk.js): a staircase (straight down it never digs, src/movement/movements.js), lit as it goes.
  // Ore of the kind it passes on the way is mined first. Stuck on the way, pathfinder lets go and
  // the stretch fails (TargetWatch). → the block to mine, or null when a stretch has no way.
  descendTo (block, resource, finder) {
    const { bot } = this.ctx
    return this.watch.walk(async () => {
      while (!this.stopped && isFarBelow(bot, block, CLOSE_BELOW)) {
        const from = bot.entity.position.floored()
        const way = block.position.minus(from)
        const end = from.plus(way.scaled(Math.min(1, DESCENT_LEG / way.norm()))).floored()
        const arrived = await walkFar(bot, new goals.GoalNear(end.x, end.y, end.z, DESCENT_ARRIVE), {
          stopped: () => this.stopped,
          label: `Collect down to ${block.name} at ${block.position}`
        })
        if (this.stopped) return null
        if (!arrived) {
          console.log(`Collect: no way down to ${block.name} at ${block.position} from ${bot.entity.position.floored()}`)
          return null
        }
        await lightUp(bot, { craft: this.task.params.torches !== false }).catch(err => console.log(`Collect: no torch placed (${err.message})`))
        const passed = finder.nearby(resource)
        if (passed) return passed
      }
      return this.stopped ? null : block
    })
  }

  // What a torch-material collect says of itself: nothing about starting or being done — the player
  // asked for ore, and "Szukam drewna… Gotowe! Mam 3." sounded like another job (Nov 20).
  announce (key, ...args) {
    if (!this.task.quiet) this.ctx.say(key, ...args)
  }

  // A nested collect for what torches are made of; it doesn't prepare again, and leaves mining movements set.
  // It gets the same care as this one: its own stuck and water watch, the per-block timeout
  // (update()), and stop(). Without stop(), a fight that pre-empted the collect left the nested one
  // running: after the fight a new collect started beside it, the two pulled pathfinder both ways,
  // and the bot stood in a doorway giving up 48 coal ores one after another (Nov 1).
  async fetch (params) {
    const nested = this.nested = new Collect(this.ctx, { params, prepared: true, quiet: true })
    nested.watch.attach()
    try {
      await nested.run()
    } finally {
      nested.watch.detach()
      this.nested = null
      if (!this.stopped) this.useMovements('mining') // the nested collect set them, and so would its end
    }
  }

  // A resource found only in another dimension (ancient debris in the Nether): through the nearest
  // portal it went through before (src/memory/portalMemory.js), or one in sight. → true once there.
  async crossTo (resource) {
    const { bot, portals, say } = this.ctx
    const what = this.task.params.label ?? resource.label // "pradawne zgliszcza", as it was named
    const portal = choosePortal(bot, portals, resource.dimension)?.position
    if (!portal) {
      say('onlyInNether', what)
      return false
    }
    say('collectThroughPortal', what, portal)
    if (await this.throughPortal(portal, resource.dimension)) return true
    if (!this.stopped) say('cantReachPortal', portal)
    return false
  }

  cleanUp () {
    this.watch.detach()
    this.ctx.movements.mining.allowedTargets = new Set()
    this.ctx.collecting = null
  }

  // Not Job's stop: the path belongs to collectblock here, and cancelTask() ends it.
  stop () {
    this.stopped = true
    this.nested?.stop()
    this.ctx.bot.collectBlock.cancelTask().catch(() => {})
    this.restoreMovements()
    this.cleanUp()
  }
}

// What the command names: a built-in resource, a group of ores ("szukaj wszystkich rud", "wykop
// cenne rudy"), or blocks in the game's words ("wykop andezyt").
function resolveWanted (registry, params) {
  if (params.resource) return resolveResource(registry, params.resource)
  if (!params.ores) return resolveItems(registry, params.items, params.label)
  const group = resolveOreGroup(registry, params.ores)
  if (params.label) group.label = params.label // "rud dla huty", not every ore by name
  return group
}

// The block lies more than `depth` blocks below the bot's feet.
function isFarBelow (bot, block, depth = FAR_BELOW) {
  return block.position.y < bot.entity.position.y - depth
}

// Names of the tools that can harvest every block of the resource, or null when bare hands do
// (stone and ores need a pickaxe; without one collectblock silently mines nothing).
function harvestTools (bot, resource) {
  let tools = null
  for (const id of resource.blockIds) {
    const needed = bot.registry.blocks[id].harvestTools
    if (!needed) return null
    const names = new Set(Object.keys(needed).map(itemId => bot.registry.items[itemId].name))
    tools = tools ? new Set([...tools].filter(name => names.has(name))) : names
  }
  return tools
}

module.exports = { Collect }
