const { Vec3 } = require('vec3')
const { RESOURCES, resolveResource, resolveItems, resolveOreGroup, richYOf, isNaturalTerrain } = require('../resources')
const { makeSpace, tierOf, MIN_FREE_SLOTS } = require('../inventorySpace')
const { botDimension } = require('../ownerLocator')
const { portalJoins, findPortal } = require('../portals')
const { isDeepWaterAt } = require('../water')
const { lightUp, hasTorches, craftTorches, craftPlanks, torchMaterialsMissing } = require('../torches')
const { nextTick } = require('../delay')
const { walkFar } = require('../longWalk')
const { goals } = require('mineflayer-pathfinder')
const { Job } = require('./job')
const { Smelt } = require('./smelt')
const { PICKAXE_RESERVE, hasPickaxe, pickaxeUsesLeft } = require('../pickaxe')

const SEARCH_RADIUS = 32
const MINE_RADIUS = 64 // ore in a mine lies deeper than 32 blocks from its entrance (iron peaks at y 16, diamonds below 0)
const TREE_LEAVES_REACH = 3 // natural leaves this close to a log mean it's a tree, not a house wall
const AT_MINE = 8 // closer to the mine entrance than this, the bot is already there
const ORE_NEARBY = 8 // ore this close to the bot is mined where it is, even with a mine shown
const VEIN_REACH = 2 // an ore this close to one it mined belongs to the same vein
const VEIN_SEARCH = 12
const VEIN_EXTRA = 12 // at most this many more blocks than asked for (the largest veins are ~10)
const PREP_TREES = 24 // trees further than this aren't worth the walk for torches
const PREP_COAL = 32
const STUCK_RESETS = 3 // pathfinder gave up this many times on the same spot: the block is given up
const STUCK_SPOT = 1 // "the same spot": within this many blocks of the last such reset
const VEIN_GIVE_UP = 3 // given up while stuck, the ore this close to that block goes with it
const EXTRA_REACH = 5 // ore of a kind set aside (Collect's params.aside) is dug only this close to the bot
const IN_MINE_DEPTH = 8 // this far below the mine entrance (and near it), the bot is down in the mine
// One block may take this long, walking and digging to it included. In game the bot went for coal
// 10 blocks below it and was still at it 6 minutes later, silently (Nov 1).
const TARGET_TIMEOUT_MS = 120000
const DIG_ERRORS = 20 // pathfinder failing to dig this often on the way to one block: the block is given up
// Ore further below the bot than FAR_BELOW is dug down to in stretches of DESCENT_LEG blocks
// (descendTo), until it is no more than CLOSE_BELOW under the bot.
const FAR_BELOW = 16
const CLOSE_BELOW = 8
const DESCENT_LEG = 12
const DESCENT_ARRIVE = 2 // a stretch ends this close to its end point
const DESCENT_FAILS = 3 // this many ores it couldn't dig down to: it stops trying

// Mines a resource with mineflayer-collectblock until the bot holds the requested amount more
// than when the task began, then finishes. One block at a time, so it can be interrupted
// between blocks; progress lives on the task, so a resumed task continues the count.
// Ores and stone, when the player has shown a mine ("tu jest kopalnia"), are mined from there:
// the bot walks to the entrance and takes the blocks nearest to it, instead of digging a new hole
// where it stands (one such hole kept flooding). Ore within ORE_NEARBY of the bot comes first,
// though: walking to the mine with iron right beside it is a waste (asked for in game). Not stone,
// which is beside it almost everywhere.
class Collect extends Job {
  constructor (ctx, task) {
    super(ctx, task.params)
    this.task = task
    this.target = null
    // Out of air or in lava on the way to a block: that block is given up, and the water handler
    // gets the bot out. Going back for it is how it drowned three times in one flooded corridor.
    this.onWaterEmergency = () => this.giveUpTarget('water emergency')
    // Pathfinder resets a path when it reaches no node for 3.5 s, then plans the same one again.
    // Under the mine entrance that went on for minutes, the bot standing in one nook with "6 z 64"
    // (logs/stuck.log, Oct 31). After STUCK_RESETS of them in one spot the block is given up.
    this.stuck = null // { at, count } for the current target
    this.resets = {} // why pathfinder reset its path, per reason, for the current target (for the log)
    this.walking = false // on the way to the mine: no target yet, but it can get stuck all the same
    this.onPathReset = reason => {
      this.resets[reason] = (this.resets[reason] ?? 0) + 1
      // a dig on the way that keeps failing won't stop failing: ~1800 times in 2 minutes at one coal
      // ore, the bot standing in a doorway (Nov 4); src/digLog.js says why
      if (reason === 'dig_error' && this.resets.dig_error === DIG_ERRORS && this.target) {
        return this.giveUpTarget(`digging on the way failed ${DIG_ERRORS} times`)
      }
      if (reason !== 'stuck' || (!this.target && !this.walking)) return
      const at = this.ctx.bot.entity.position.clone()
      const same = this.stuck && this.stuck.at.distanceTo(at) <= STUCK_SPOT
      this.stuck = { at, count: same ? this.stuck.count + 1 : 1 }
      if (this.stuck.count < STUCK_RESETS) return
      if (this.target) this.giveUpTarget(`stuck at ${at.floored()}`, { vein: true })
      else this.ctx.bot.pathfinder.setGoal(null) // goto() rejects: "Nie mogę dojść do kopalni."
    }
    this.nested = null // the collect for torch materials, while it runs (prepareTorches)
  }

  // Gives up the block it is on the way to: never tried again in this task. vein: and the blocks of
  // its kind around it, which lie behind the same obstacle — on Nov 22 the bot gave up 13 coal ores
  // of one vein one after another, 11 s each, stuck in the same spot.
  giveUpTarget (why, { vein = false } = {}) {
    if (!this.target) return
    const { bot } = this.ctx
    this.task.failed?.add(this.target.position.toString())
    const near = vein && this.resource?.ore
      ? bot.findBlocks({ point: this.target.position, matching: this.resource.blockIds, maxDistance: VEIN_GIVE_UP, count: 64 }) ?? []
      : []
    const around = near.filter(position => position.distanceTo(this.target.position) <= VEIN_GIVE_UP)
    for (const position of around) this.task.failed?.add(position.toString())
    console.log(`Collect: giving up ${this.target.name} at ${this.target.position}${around.length > 1 ? ` and ${around.length - 1} more around it` : ''} (${why}; path resets: ${JSON.stringify(this.resets)})`)
    this.ctx.bot.collectBlock.cancelTask().catch(() => {})
  }

  // Called every tick by the task manager: a block that takes too long is given up.
  update () {
    if (this.target && Date.now() - this.targetSince > TARGET_TIMEOUT_MS) {
      this.giveUpTarget(`no block after ${TARGET_TIMEOUT_MS / 1000} s`)
      this.targetSince = Date.now() // once per timeout: the cancel ends the collect of this block
    }
    this.nested?.update?.()
  }

  addListeners () {
    this.ctx.bot.on('waterEmergency', this.onWaterEmergency)
    this.ctx.bot.on('path_reset', this.onPathReset)
  }

  start () {
    this.addListeners()
    super.start()
  }

  removeListeners () {
    this.ctx.bot.removeListener('waterEmergency', this.onWaterEmergency)
    this.ctx.bot.removeListener('path_reset', this.onPathReset)
  }

  async run () {
    const { bot, say, movements } = this.ctx
    const { params } = this.task
    if (!params.resource && !params.items && !params.ores) return say('whatToCollect')

    const resource = params.resource
      ? resolveResource(bot.registry, params.resource)
      : params.ores
        ? resolveOreGroup(bot.registry, params.ores) // "szukaj wszystkich rud", "wykop cenne rudy"
        : resolveItems(bot.registry, params.items, params.label) // "wykop andezyt": named in the game's words
    if (resource.blockIds.length === 0) return say('wontMine', params.label)
    if (params.ores && params.label) resource.label = params.label // "rud dla huty", not every ore by name
    this.resource = resource
    // read afresh each round: the same command said again may change the count (src/tasks/taskManager.js)
    const goalNow = () => params.count ?? resource.defaultCount
    const goal = goalNow()
    const failed = this.task.failed ?? (this.task.failed = new Set())
    const progressAtStart = this.task.progress ?? 0
    const itemsAtStart = countItems(bot, resource.drops)
    const tools = harvestTools(bot, resource)
    const pickaxeNeeded = tools && [...tools].some(name => name.endsWith('_pickaxe'))
    if (pickaxeNeeded && pickaxeUsesLeft(bot) < PICKAXE_RESERVE && hasPickaxe(bot)) return say('pickaxeAlmostBroken')
    if (tools && !bot.inventory.items().some(item => tools.has(item.name))) {
      // the task manager turns this into a plan that makes the pickaxe first (needsPlan), with an LLM
      this.needsPlan = `wykop ${goal} ${resource.label}; nie mam ${hasPickaxe(bot) ? 'dość dobrego kilofa' : 'kilofa'}`
      return say(hasPickaxe(bot) ? 'needBetterTool' : 'needTool')
    }
    if (resource.dimension && resource.dimension !== botDimension(bot) && !await this.crossTo(resource)) return
    if (progressAtStart === 0) this.announce('collecting', resource.label)
    bot.pathfinder.setMovements(movements.mining)
    if (resource.underground) await this.prepareTorches(resource.label)
    if (this.stopped) return
    const mine = resource.underground ? this.mine() : null
    if (mine && bot.entity.position.distanceTo(mine) > AT_MINE && !this.inMine(mine) && !this.oreNearby(resource, failed)) {
      say('goingToMine')
      this.walking = true
      this.stuck = null
      try {
        await this.goNear(mine)
      } catch (err) {
        if (this.stopped) return
        console.log(`Collect: walking to the mine: ${err.message}`)
        return say('cantReachMine')
      } finally {
        this.walking = false
      }
    }
    if (this.stopped) return
    this.ctx.collecting = resource.drops // making space never drops what is being collected
    const forTier = Math.max(...[...resource.drops].map(tierOf))

    // Shares of an ore group (params.each — "obsługuj hutę": 8 coal, 16 iron, and the other ores on
    // the way): a kind that has its share is left alone, or coal, which is everywhere, would fill the
    // count; it is done when every share is. Kinds without a share are mined as they come, nearest
    // first ("niech kopie to, co jest najbliżej"), except those in params.aside — the least wanted
    // (copper) — which are mined only right beside it. So is a kind once it has its share: more coal
    // within reach is still worth taking ("to ma brać", Nov 22), just not a detour.
    const shares = params.each && resource.parts
      ? Object.entries(params.each).map(([key, count]) => ({ count, part: resource.parts[key], atStart: countItems(bot, resource.parts[key].drops) }))
      : null
    const got = share => countItems(bot, share.part.drops) - share.atStart
    // params.enough ({ blocks, full, anyFull }, src/smelter.js): the trip also ends with some shares
    // open, once `blocks` ore blocks of any kind are dug, every share in `full` is done and one in
    // `anyFull` is. Blocks dug count over the whole task, a resumed one too.
    const shareOf = shares ? Object.fromEntries(Object.keys(params.each).map((key, i) => [key, shares[i]])) : {}
    const shareDone = key => shareOf[key] && got(shareOf[key]) >= shareOf[key].count
    const enoughDug = () => params.enough && (this.task.oreBlocks ?? 0) >= params.enough.blocks &&
      params.enough.full.every(shareDone) && params.enough.anyFull.some(shareDone)
    const aside = params.aside ?? []
    const free = shares
      ? Object.entries(resource.parts).filter(([key]) => !(key in params.each) && !aside.includes(key)).map(([, part]) => part)
      : []
    const asideParts = shares ? Object.entries(resource.parts).filter(([key]) => aside.includes(key)).map(([, part]) => part) : []
    // params.deep: the level the trip goes down to first (diamonds and gold), src/smelter.js
    this.deep = params.deep

    const mined = [] // where it took blocks: the vein it is in
    const entrance = mine ?? bot.entity.position.clone() // the way out, if the pickaxe wears down
    let veinExtra = 0
    let descentFails = 0
    while (!this.stopped) {
      const open = shares?.filter(share => got(share) < share.count)
      const collected = shares
        ? progressAtStart + shares.reduce((sum, share) => sum + Math.min(got(share), share.count), 0)
        : progressAtStart + countItems(bot, resource.drops) - itemsAtStart
      this.task.progress = collected
      // "co robisz?" names each share: "węgiel 8 z 8, żelazo 0 z 16" (src/tasks/status.js)
      if (shares) this.task.shares = Object.keys(params.each).map((key, i) => ({ key, got: Math.min(got(shares[i]), shares[i].count), count: shares[i].count }))
      // Enough — but ore comes in veins, and leaving half a vein of diamonds behind is a waste:
      // the rest of the vein it is in still gets mined (only that vein, not every ore in sight).
      const enough = shares ? open.length === 0 || enoughDug() : collected >= goalNow()
      if (shares && enough && open.length > 0 && !this.task.enoughLogged) {
        this.task.enoughLogged = true
        console.log(`Collect: ${this.task.oreBlocks} ore blocks dug, coming back with ` +
          this.task.shares.map(share => `${share.key} ${share.got}/${share.count}`).join(', '))
      }
      const active = shares ? withoutDone(bot.registry, resource, shares, open) : resource
      const wanted = shares ? kindsOf(bot.registry, resource, [...open.map(share => share.part), ...free]) : resource
      const extras = shares
        ? kindsOf(bot.registry, resource, [...asideParts, ...shares.filter(share => !open.includes(share)).map(share => share.part)])
        : null
      if (enough && (!resource.ore || veinExtra >= VEIN_EXTRA)) return this.announce('collected', collected)
      if (pickaxeNeeded && pickaxeUsesLeft(bot) < PICKAXE_RESERVE) return this.leaveBeforePickaxeBreaks(entrance, collected)
      if (bot.inventory.emptySlotCount() <= MIN_FREE_SLOTS) {
        // room for stone may cost junk, not blocks or gear; room for ore or logs may cost more
        const dropped = await makeSpace(bot, { owner: this.ctx.owner, keep: resource.drops, forTier })
        if (dropped.length > 0) say('droppingJunk')
        if (this.stopped) return
      }
      if (bot.inventory.emptySlotCount() === 0) return say('noRoomFor', resource.label)

      const beside = !enough && extras?.blockIds.length > 0
        ? this.firstUsable(extras, failed, [{ point: undefined, maxDistance: EXTRA_REACH }])
        : null
      let block = enough ? this.nextInVein(active, failed, mined) : beside ?? this.nextTarget(wanted, failed, mine)
      if (!block && enough) return this.announce('collected', collected)
      if (!block) {
        // in a plan, why the step isn't done goes to the repair: "zetnij 4 drewna" with no tree near
        // was rewritten twice into the same steps (Nov 4)
        if (collected === 0) this.failed = `nie widzę w pobliżu: ${resource.label}`
        return collected > 0 ? this.announce('collectedSome', collected) : say('nothingToCollect', resource.label)
      }
      if (enough) veinExtra++

      if (isFarBelow(bot, block)) {
        if (!this.task.descending) say('diggingDown', resource.label)
        this.task.descending = true
        const reached = await this.descendTo(block, wanted, failed)
        if (this.stopped) return
        if (!reached) {
          failed.add(block.position.toString())
          if (++descentFails < DESCENT_FAILS) continue
          if (collected === 0) this.failed = `nie mogę się dokopać do: ${resource.label}`
          return collected > 0 ? this.announce('collectedSome', collected) : say('cantDigDown', resource.label)
        }
        block = reached
      }

      movements.mining.allowedTargets = new Set([block.position.toString()])
      this.target = block
      this.targetSince = Date.now()
      this.stuck = null
      this.resets = {}
      try {
        await bot.collectBlock.collect(block)
        // collectblock quietly leaves a block alone when it won't break it (water or gravel next to
        // it, a tool that can't harvest it) and resolves as if it had worked. Retrying such a block
        // spun the loop until Node ran out of memory, so a block still in place counts as failed.
        if (bot.blockAt(block.position)?.type === block.type) {
          failed.add(block.position.toString())
          console.log(`Collect: ${block.name} at ${block.position} was left in place, skipping it`)
        } else {
          mined.push(block.position)
          this.task.oreBlocks = (this.task.oreBlocks ?? 0) + 1
        }
      } catch (err) {
        if (this.stopped) return
        if (err.name === 'NoItem') return say(hasPickaxe(bot) ? 'needBetterTool' : 'needTool')
        failed.add(block.position.toString())
        console.log(`Collect: skipping ${block.name} at ${block.position} (${err.message})`)
      }
      this.target = null
      if (resource.underground && !this.stopped) {
        // a dark corridor fills with mobs: twice in game the bot died to zombies 50 blocks down
        await lightUp(bot).catch(err => console.log(`Collect: no torch placed (${err.message})`))
      }
      await nextTick() // never spin without letting physics, chat and timers run
    }
  }

  // The last pickaxe nearly worn out: mining stops while it can still dig the way back up to the
  // mine entrance, or to where the task began. A pickaxe that broke 60 blocks down left the bot shut
  // in deepslate for two weeks (src/pickaxe.js).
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

  // The blocks nearest to the mine entrance, or to the bot without one. A mine runs deeper than
  // SEARCH_RADIUS from its entrance, so when nothing is left there the search widens, and then
  // continues around the bot, which by now stands far from the entrance. Ore right by the bot
  // comes before the mine.
  // Ore that lies deep (resource.richY: diamonds around y -58) is searched for there too, under the
  // mine entrance and under the bot: from y 63 a search 64 blocks round barely reaches y 0, and the
  // bot said "Nie widzę tu diamentów." every time (Nov 20). Nearer ore still comes first.
  // Down in the mine already, the ore nearest the bot comes first: on Nov 22, at y 35 by the mine,
  // it chose the iron nearest the entrance, climbed to it under the home, failed there, and spent a
  // minute looking for a way back down to iron next to where it had been.
  // A trip with a level to go down to (this.deep, "schodź na poziom diamentów i złota") looks there
  // first, under the bot, while it is still above it; ore right beside it on the way down comes first.
  nextTarget (resource, failed, mine = null) {
    const at = this.ctx.bot.entity.position
    const inMine = mine && this.inMine(mine)
    const searches = mine
      ? (inMine
          ? [{ point: undefined, maxDistance: SEARCH_RADIUS }, { point: undefined, maxDistance: MINE_RADIUS }, { point: mine, maxDistance: MINE_RADIUS }]
          : [{ point: mine, maxDistance: MINE_RADIUS }, { point: undefined, maxDistance: MINE_RADIUS }])
      : [{ point: undefined, maxDistance: SEARCH_RADIUS }, { point: undefined, maxDistance: MINE_RADIUS }]
    if (this.deep !== undefined && at.y > this.deep + CLOSE_BELOW) {
      searches.unshift({ point: new Vec3(Math.floor(at.x), this.deep, Math.floor(at.z)), maxDistance: SEARCH_RADIUS })
    }
    if (mine && resource.ore) searches.unshift({ point: undefined, maxDistance: ORE_NEARBY })
    if (resource.richY !== undefined) {
      if (mine) searches.push({ point: new Vec3(mine.x, resource.richY, mine.z), maxDistance: MINE_RADIUS })
      searches.push({ point: new Vec3(Math.floor(at.x), resource.richY, Math.floor(at.z)), maxDistance: MINE_RADIUS })
    }
    return this.firstUsable(resource, failed, searches)
  }

  // Ore far below the bot (diamonds at y -58, the bot at 63) is too far for one path: collectblock
  // gives pathfinder 20 s, and a way through 120 blocks of rock takes far longer to find — every
  // block dug costs more than the distance promises, so A* spreads through the rock. So the bot digs
  // down towards it in stretches of DESCENT_LEG blocks, each found whole before a step is taken
  // (src/longWalk.js): a staircase (straight down it never digs, src/movements.js), lit as it goes.
  // Ore of the kind it passes on the way is mined first. → the block to mine, or null when a
  // stretch has no way.
  async descendTo (block, resource, failed) {
    const { bot } = this.ctx
    this.walking = true // stuck on the way: pathfinder lets go and the stretch fails (onPathReset)
    this.stuck = null
    try {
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
        await lightUp(bot).catch(err => console.log(`Collect: no torch placed (${err.message})`))
        const passed = this.firstUsable(resource, failed, [{ point: undefined, maxDistance: ORE_NEARBY }])
        if (passed) return passed
      }
      return this.stopped ? null : block
    } finally {
      this.walking = false
    }
  }

  oreNearby (resource, failed) {
    return resource.ore && this.firstUsable(resource, failed, [{ point: undefined, maxDistance: ORE_NEARBY }]) !== null
  }

  firstUsable (resource, failed, searches) {
    const { bot } = this.ctx
    for (const search of searches) {
      for (const position of bot.findBlocks({ matching: resource.blockIds, count: 64, ...search })) {
        if (failed.has(position.toString())) continue
        const block = bot.blockAt(position)
        if (block.name.endsWith('_log') && !isNaturalTree(bot, position)) continue
        // no holes round the house: only a tree's logs are taken there (src/homeGround.js)
        if (!block.name.endsWith('_log') && this.ctx.homeGround?.protects(position)) continue
        if (isDeepWaterAt(bot, position)) continue // it would mine it with its head under water
        return block
      }
    }
    return null
  }

  // What a torch-material collect says of itself: nothing about starting or being done — the player
  // asked for ore, and "Szukam drewna… Gotowe! Mam 3." sounded like another job (Nov 20).
  announce (key, ...args) {
    if (!this.task.quiet) this.ctx.say(key, ...args)
  }

  // Before mining underground without torches or anything to make them from: logs from a tree
  // within 24 blocks (for sticks), and coal — mined nearby, or charcoal smelted from a log — so the
  // corridors can be lit (src/torches.js). With no tree near it goes without, and says so. Once per task.
  // It says what it fetches first and that the ore comes after ("co robisz?" says so too, task.preparing).
  async prepareTorches (what) {
    const { bot, say } = this.ctx
    if (this.task.prepared || hasTorches(bot)) return
    if (await craftTorches(bot)) return
    const { wood, coal } = torchMaterialsMissing(bot)
    if (wood && !this.nearby(RESOURCES.wood, PREP_TREES)) {
      this.task.prepared = true
      return say('noTorches')
    }
    if (!this.task.preparing) say('preparingTorches', what, wood && coal ? 'both' : wood ? 'wood' : coal ? 'coal' : null)
    this.task.preparing = true
    await this.makeTorches(wood, coal)
    // Stopped half-way (a fight, eating), the task resumes and prepares again, without saying so
    // twice. After a stop this run must not touch the task: the resumed one owns it.
    if (this.stopped) return
    this.task.preparing = false
    this.task.prepared = true
  }

  async makeTorches (wood, coal) {
    const { bot, say } = this.ctx
    if (wood) await this.fetch({ resource: 'wood', count: 3 })
    if (coal && !this.stopped) {
      if (this.nearby(RESOURCES.coal, PREP_COAL)) {
        await this.fetch({ resource: 'coal', count: 2 })
      } else {
        await craftPlanks(bot) // fuel for the furnace: the logs themselves are what turns into charcoal
        const smelt = this.nested = new Smelt(this.ctx, { charcoal: true, count: 1 })
        try {
          await smelt.run()
        } finally {
          smelt.close()
          this.nested = null
        }
      }
    }
    if (this.stopped) return
    if (!await craftTorches(bot).catch(() => false)) say('noTorches')
  }

  // A nested collect for what torches are made of; it doesn't prepare again, and leaves mining movements set.
  // It gets the same care as this one: its own stuck and water listeners, the per-block timeout
  // (update()), and stop(). Without stop(), a fight that pre-empted the collect left the nested one
  // running: after the fight a new collect started beside it, the two pulled pathfinder both ways,
  // and the bot stood in a doorway giving up 48 coal ores one after another (Nov 1).
  async fetch (params) {
    const nested = this.nested = new Collect(this.ctx, { params, prepared: true, quiet: true })
    nested.addListeners()
    try {
      await nested.run()
    } finally {
      nested.removeListeners()
      this.nested = null
      if (!this.stopped) this.ctx.bot.pathfinder.setMovements(this.ctx.movements.mining)
    }
  }

  nearby (resource, maxDistance) {
    const { bot } = this.ctx
    const ids = bot.registry.blocksArray.filter(b => resource.blocks(b.name)).map(b => b.id)
    return bot.findBlocks({ matching: ids, maxDistance, count: 16 })
      .some(position => !bot.blockAt(position)?.name.endsWith('_log') || isNaturalTree(bot, position))
  }

  // A block of the resource touching (or one block from) a block already mined: the same vein.
  nextInVein (resource, failed, mined) {
    const { bot } = this.ctx
    if (mined.length === 0) return null
    const last = mined[mined.length - 1]
    for (const position of bot.findBlocks({ matching: resource.blockIds, count: 64, point: last, maxDistance: VEIN_SEARCH })) {
      if (failed.has(position.toString())) continue
      if (!mined.some(done => done.distanceTo(position) <= VEIN_REACH)) continue
      if (isDeepWaterAt(bot, position)) continue
      return bot.blockAt(position)
    }
    return null
  }

  // The mine entrance in this dimension, or null.
  // A resource found only in another dimension (ancient debris in the Nether): through the nearest
  // portal it went through before (src/portalMemory.js), or one in sight. → true once there.
  async crossTo (resource) {
    const { bot, portals, say } = this.ctx
    const what = this.task.params.label ?? resource.label // "pradawne zgliszcza", as it was named
    const here = botDimension(bot)
    const joins = portalJoins(here, resource.dimension)
    const portal = joins
      ? portals?.nearest(here, bot.entity.position, resource.dimension)?.position ?? findPortal(bot)?.position
      : null
    if (!portal) {
      say('onlyInNether', what)
      return false
    }
    say('collectThroughPortal', what, portal)
    if (await this.throughPortal(portal, resource.dimension)) return true
    if (!this.stopped) say('cantReachPortal', portal)
    return false
  }

  mine () {
    const place = this.ctx.places?.get('mine')
    return place && place.dimension === botDimension(this.ctx.bot) ? place.position : null
  }

  // Below the mine entrance and within its reach: where the mine's own tunnels are.
  inMine (mine) {
    const at = this.ctx.bot.entity.position
    return at.y < mine.y - IN_MINE_DEPTH && Math.hypot(at.x - mine.x, at.z - mine.z) <= MINE_RADIUS
  }

  cleanUp () {
    this.removeListeners()
    const { bot, movements } = this.ctx
    movements.mining.allowedTargets = new Set()
    bot.pathfinder.setMovements(movements.companion)
    this.ctx.collecting = null
  }

  // Not Job's stop: the path belongs to collectblock here, and cancelTask() ends it.
  stop () {
    this.stopped = true
    this.nested?.stop()
    this.ctx.bot.collectBlock.cancelTask().catch(() => {})
    this.cleanUp()
  }
}

// The block lies more than `depth` blocks below the bot's feet.
// The group narrowed to these kinds (resolveResource results), searched as deep as they lie.
function kindsOf (registry, resource, parts) {
  const blockIds = parts.flatMap(part => part.blockIds)
  return { ...resource, blockIds, richY: richYOf(blockIds.map(id => registry.blocks[id])) }
}

// The group without the kinds whose share is done (Collect's shares), searched as deep as what is left lies.
function withoutDone (registry, resource, shares, open) {
  const done = new Set(shares.filter(share => !open.includes(share)).flatMap(share => share.part.blockIds))
  if (done.size === 0) return resource
  const blockIds = resource.blockIds.filter(id => !done.has(id))
  return { ...resource, blockIds, richY: richYOf(blockIds.map(id => registry.blocks[id])) }
}

function isFarBelow (bot, block, depth = FAR_BELOW) {
  return block.position.y < bot.entity.position.y - depth
}

function countItems (bot, names) {
  return bot.inventory.items().filter(item => names.has(item.name)).reduce((sum, item) => sum + item.count, 0)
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

// Natural leaves are not persistent; leaves a player places are. A log with natural leaves
// around and above it belongs to a tree — unless it touches something a player builds with:
// the spruce beams of a house next to a spruce tree passed the leaves test, and the bot stood by
// the wall planning a way up to them that never came (Nov 1).
function isNaturalTree (bot, logPosition) {
  if (FACES.some(face => isBuilt(bot.blockAt(logPosition.plus(face))))) return false
  for (let dy = 0; dy <= 6; dy++) {
    for (let dx = -TREE_LEAVES_REACH; dx <= TREE_LEAVES_REACH; dx++) {
      for (let dz = -TREE_LEAVES_REACH; dz <= TREE_LEAVES_REACH; dz++) {
        const block = bot.blockAt(logPosition.offset(dx, dy, dz))
        if (block?.name.endsWith('_leaves') && block.getProperties().persistent === false) return true
      }
    }
  }
  return false
}

const FACES = [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 1, 0), new Vec3(0, -1, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)]
// What grows on or around a tree besides logs, leaves, terrain and things with no collision box
// (air, water, plants, vines).
const TREE_NEIGHBOURS = new Set(['moss_block', 'pale_moss_block', 'mud', 'mangrove_roots', 'muddy_mangrove_roots',
  'bee_nest', 'cocoa', 'creaking_heart', 'brown_mushroom_block', 'red_mushroom_block', 'mushroom_stem'])

function isBuilt (block) {
  if (!block || block.boundingBox === 'empty') return false
  const { name } = block
  return !(name.endsWith('_log') || name.endsWith('_wood') || name.endsWith('_leaves') ||
    isNaturalTerrain(name) || TREE_NEIGHBOURS.has(name))
}

module.exports = { Collect, isNaturalTree }
