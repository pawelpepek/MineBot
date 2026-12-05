const { Movements } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')
const { isNaturalTerrain } = require('../world/resources')
const { airDistance } = require('./airRoute')

// Water and what grows or rises in it (no collision box, the bot swims there).
const WATER = ['water', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant', 'bubble_column']

const AVOID_RADIUS = 10 // round a creeper in the way: past where it sends the bot running (8)
// Per block stepped in the zone, counted up to three times a move. Dear enough to walk or dig round,
// not so dear (over 100 a move) that a corridor with no way round has no path at all.
const AVOID_COST = 20

// Floors that burn what stands on them. Pathfinder only avoids blocks the bot stands in (fire, lava),
// never the one under it: on Nov 20 the bot mined down onto magma in the Nether and died there.
// src/movement/hotFloor.js makes it sneak while it stands on one (sneaking takes no damage from magma).
const HOT_FLOORS = ['magma_block']
// Per move onto a hot floor: dear enough to walk round a patch, not so dear that a magma-floored
// cave has no path at all — walking over it hurts only a little.
const HOT_FLOOR_COST = 10
// Furthest a path goes under water from where the head is in the air, in blocks swum (K).
const MAX_AIR_DISTANCE = 5
// Already further than K (it fell in, or the water rose): how far it looks to tell which way is
// closer to air. Further than this it can't tell, and no way is barred.
const DEEP_AIR_DISTANCE = 16
const AIR_CACHE_MS = 2000 // water and rock change slowly; a search runs in slices over up to 20 s

// Doors and fence gates a player opens by hand (iron doors need redstone).
function isHandOpenable (name) {
  return (name.endsWith('_door') || name.endsWith('_fence_gate')) && name !== 'iron_door'
}

// Pathfinder movements for a companion. It never breaks anything a player builds with: only natural
// terrain (stone, dirt, sand, ores, natural leaves) — see safeToBreak. Walking digs or pillars only
// as a last resort (high costs): enough to get out of a hole, not enough to tunnel through a hill
// instead of walking round it. With digging off entirely the bot was trapped by any hole deeper than
// a block. Paths go through doors and gates as if they were open — src/movement/doors.js opens them on the way.
class CompanionMovements extends Movements {
  constructor (bot) {
    super(bot)
    this.canDig = true
    // × dig time: a dirt block costs ~6 steps of walking, stone by hand ~47. Pathfinder drops any
    // move costing over 100, and a step up breaks two blocks — at 5, stone by hand was "impossible"
    // and the bot stayed stuck in a stone hole.
    this.digCost = 2
    this.allow1by1towers = true // jump and place dirt/cobblestone from the inventory under itself
    this.placeCost = 10
    // No parkour jumps. Pathfinder trims a fresh path to where it thinks the bot already is, and a
    // long jump fools it: below the mine entrance it planned a step up, then a jump over a pit,
    // dropped the step, and the bot stood in the nook facing a node two blocks up, re-planning the
    // same path for minutes (logs/stuck.log, Oct 31). Gaps get walked round, bridged or dug past.
    this.allowParkour = false
    // what it bridges gaps, water and lava with (and pillars up): pathfinder's dirt and cobblestone,
    // cobbled deepslate — what mining below y 0 gives instead of cobblestone — and netherrack, the
    // block it would have in the Nether, where the lakes are lava
    this.scafoldingBlocks.push(bot.registry.itemsByName.cobbled_deepslate.id, bot.registry.itemsByName.netherrack.id)
    this.liquidCost = 3 // swim only when there's no reasonable way around: getting out of water is fiddly
    this.allowedTargets = new Set() // "(x, y, z)" of a block the bot may break although it isn't terrain
    this.homeGround = null // src/movement/homeGround.js: the ground round the homes, never dug (set in setUpMovements)
    // Escaping a pocket (src/behaviors/escape.js) the bot may dig home ground too: on Dec 4 Follow led
    // it up an old tunnel under the house into a dead end, and with every way out a block of dirt
    // away, the safe-spot and dig-up rungs found no way either (logs/stuck.log).
    this.escaping = false
    // walking through them hurts: in game the bot lost health to berry bushes while following
    this.blocksToAvoid.add(bot.registry.blocksByName.sweet_berry_bush.id)
    this.handOpenable = new Set(bot.registry.blocksArray.filter(b => isHandOpenable(b.name)).map(b => b.id))
    // Standing in a nether portal for 4 s takes the bot to the other dimension, so paths go round
    // portals — following the owner it could stop in one beside them. Follow turns this on to walk
    // into the portal the owner took.
    this.portal = bot.registry.blocksByName.nether_portal.id
    this.enterPortals = false
    // Plants that grow under water stand in water: the bot swims there as in any water. Pathfinder
    // took them for air, so a drop into a lake fell through the seagrass to the bottom and the path
    // went on under water, where the floating bot never got (logs/stuck.log, Nov 2).
    this.water = new Set(WATER.map(name => bot.registry.blocksByName[name].id))
    for (const id of this.water) this.liquids.add(id)
    this.hotFloors = new Set(HOT_FLOORS.map(name => bot.registry.blocksByName[name].id))
    this.airCache = new Map()
    this.airCacheSince = -Infinity
  }

  // Every move that ends standing on a hot floor costs more, so paths go round magma when they can.
  // No move under water further than MAX_AIR_DISTANCE from air (see airDistanceAt).
  getNeighbors (node) {
    const moves = super.getNeighbors(node).filter(move => this.withinBreath(node, move))
    for (const move of moves) {
      if (this.hotFloors.has(this.getBlock(move, 0, -1, 0).type)) move.cost += HOT_FLOOR_COST
    }
    return moves
  }

  // Pathfinder knows nothing of breath: water costs liquidCost a block whether the head is under or
  // not, so a long flooded tunnel was cheaper than the way round. On Nov 20 Collect took the bot
  // through one to the mine and it drowned. A* can't count the blocks under water along a path (it
  // keeps one way to each cell), but how far a cell is from air depends on the cell alone: in a
  // flooded tunnel the middle is furthest, so with no cell over 5 blocks from air no stretch under
  // water is longer than about 10 — swum in well under the 15 s the air lasts. Already further out,
  // the bot may still go anywhere no further from air.
  withinBreath (node, move) {
    if (this.airDistanceAt(move, MAX_AIR_DISTANCE) <= MAX_AIR_DISTANCE) return true
    if (this.airDistanceAt(node, MAX_AIR_DISTANCE) <= MAX_AIR_DISTANCE) return false // no deeper than K
    const from = this.airDistanceAt(node, DEEP_AIR_DISTANCE)
    return from === Infinity || this.airDistanceAt(move, DEEP_AIR_DISTANCE) <= from
  }

  // Blocks to swim from feet at pos to the head in the air: 0 out of the water, Infinity past max.
  // Kept for a moment: A* asks about the same cells many times in one search.
  airDistanceAt (pos, max) {
    if (!this.water.has(this.getBlock(pos, 0, 1, 0).type)) return 0
    const now = Date.now()
    if (now - this.airCacheSince > AIR_CACHE_MS) {
      this.airCache = new Map()
      this.airCacheSince = now
    }
    const key = `${pos.x},${pos.y},${pos.z},${max}`
    if (!this.airCache.has(key)) this.airCache.set(key, airDistance(this.bot, new Vec3(pos.x, pos.y, pos.z), max))
    return this.airCache.get(key)
  }

  // Paths keep clear of this entity, wherever it walks; null to stop. Only while there is one:
  // any exclusion area turns off pathfinder's path shortcuts.
  avoid (entity) {
    this.exclusionAreasStep = entity
      ? [block => block.position.distanceTo(entity.position) <= AVOID_RADIUS ? AVOID_COST : 0]
      : []
  }

  // Why pathfinder's own rules forbid breaking this block, or null when they allow it: water or lava
  // beside it (it would flow in), gravel or sand over it (it would fall). Not the terrain rule below:
  // Collect allows its target (allowedTargets). collectblock checks the same safeToBreak and quietly
  // leaves such a block alone, so Collect's TargetFinder skips it before walking there — on Dec 5 the
  // bot went to 9 ores in 5 minutes that it then left in place, and to the same coal ore every trip.
  breakRefusal (block) {
    if (super.safeToBreak(block)) return null
    if (!this.canDig) return 'no digging'
    const sides = [[0, 1, 0], [-1, 0, 0], [1, 0, 0], [0, 0, -1], [0, 0, 1]]
    const liquid = sides.map(([dx, dy, dz]) => this.getBlock(block.position, dx, dy, dz)).find(next => next.liquid)
    if (this.dontCreateFlow && liquid) return `${liquid.name} beside it`
    const above = this.getBlock(block.position, 0, 1, 0)
    if (this.dontMineUnderFallingBlock && above.canFall) return `${above.name} over it`
    if (this.dontMineUnderFallingBlock && this.getNumEntitiesAt(block.position, 0, 1, 0) > 0) return 'something standing on it'
    return 'pathfinder will not break it'
  }

  safeToBreak (block) {
    if (!super.safeToBreak(block)) return false
    if (this.allowedTargets.has(block.position.toString())) return true
    if (block.name.endsWith('_leaves')) return block.getProperties?.().persistent === false // placed leaves are persistent
    if (!this.escaping && this.homeGround?.protects(block.position)) return false // no holes round the house (src/movement/homeGround.js)
    return isNaturalTerrain(block.name)
  }

  // Never dig straight down: a vertical shaft is a trap with no way back. Going down through rock
  // still works by the drop-down move, which breaks the blocks ahead and the one below them —
  // a staircase the bot (and the player) can walk back up. Dropping into an open space is fine.
  getMoveDown (node, neighbors) {
    if (!this.getBlock(node, 0, -1, 0).safe) return
    super.getMoveDown(node, neighbors)
  }

  // Straight through doorways only: cutting a corner into or out of a door catches the bot on the
  // door panel or the frame, and it gets stuck in an open doorway.
  getMoveDiagonal (node, dir, neighbors) {
    const cells = [[0, 0], [dir.x, dir.z], [dir.x, 0], [0, dir.z]]
    if (cells.some(([dx, dz]) => this.isDoorway(node, dx, dz))) return
    super.getMoveDiagonal(node, dir, neighbors)
  }

  isDoorway (node, dx, dz) {
    return [0, 1].some(dy => this.handOpenable.has(this.bot.blockAt(node.offset(dx, dy, dz), false)?.type))
  }

  getBlock (pos, dx, dy, dz) {
    const block = super.getBlock(pos, dx, dy, dz)
    if (this.handOpenable.has(block.type)) {
      block.physical = false
      block.safe = true
      block.height = block.position.y
    }
    if (block.type === this.portal && !this.enterPortals) block.safe = false
    if (dx === 0 && dy === -1 && dz === 0 && this.water.has(block.type) && this.isSurfaceWater(pos)) block.height = pos.y
    return block
  }

  // A drop into water lands on the surface. Pathfinder lands it two blocks down, under water, and
  // goes on along the bottom from there; but in water the bot floats up (pathfinder holds jump),
  // never gets within a block of those nodes and stalls. In game it jumped off a pier into a lake
  // and back onto it for minutes (logs/stuck.log, Nov 2).
  getLandingBlock (node, dir) {
    let land = super.getLandingBlock(node, dir)
    while (land?.liquid) {
      const above = this.getBlock(land.position, 0, 1, 0)
      if (!above.liquid) break
      land = above
    }
    return land
  }

  // Floating at the surface, the bot climbs out onto a bank one block higher the way a player does —
  // swimming against it with jump held lifts it out. Pathfinder measures that jump from the bottom
  // of the water, though: in deep water the bank looked two blocks up, too high, and it won't dig
  // next to water either, so it saw no way out of a lake at all. In game the bot swam to the far
  // shore going home and stopped there (logs/stuck.log, Nov 2). So when the bot floats in surface
  // water with more water under it, that water counts as a floor level with the surface.
  isSurfaceWater (pos) {
    const at = dy => this.bot.blockAt(new Vec3(pos.x, pos.y + dy, pos.z), false)
    if (!this.water.has(at(0)?.type)) return false
    const above = at(1)
    return above !== null && above.boundingBox === 'empty' && !this.liquids.has(above.type)
  }
}

// Movements while collecting: the same rules, but digging is ordinary work here, not a last resort,
// and the block being mined may be broken even if it isn't terrain (a log). Swapped in by the
// Collect behavior and back out afterwards.
class MiningMovements extends CompanionMovements {
  constructor (bot) {
    super(bot)
    this.digCost = 1
    this.placeCost = 2
  }
}

// Movements while running away: only ways the bot can take at a run. No digging, pillaring or
// bridging (each stops it in front of the mob), no parkour jumps, no drop it would take damage from
// (falls hurt from 4 blocks; not even into water — missing it or a shallow pool kills), and water
// only when there is no way round: in game the bot fled into a flooded cave and drowned.
class FleeMovements extends CompanionMovements {
  constructor (bot) {
    super(bot)
    this.canDig = false
    this.allow1by1towers = false
    this.scafoldingBlocks = []
    this.maxDropDown = 3
    this.infiniteLiquidDropdownDistance = false
    this.liquidCost = 30
  }
}

// Movements on a farm ("zbierz plony"): farmland turns back to dirt when something lands on it from
// more than half a block, so no parkour jumps and no dropping down onto it (walking and stepping up
// are fine). No digging, pillaring or bridging either: a dirt bridge over a water channel would
// leave the crops around it dry. Swapped in by the Harvest behavior and back out afterwards.
class FarmMovements extends CompanionMovements {
  constructor (bot) {
    super(bot)
    this.canDig = false
    this.allow1by1towers = false
    this.scafoldingBlocks = []
    this.farmland = bot.registry.blocksByName.farmland.id
  }

  getNeighbors (node) {
    return super.getNeighbors(node).filter(move => move.y >= node.y || this.getBlock(move, 0, -1, 0).type !== this.farmland)
  }
}

const PATH_THINK_MS = 20000 // pathfinder's default is 5000

// The bot's movements, made once the registry is known (on the first spawn), into `movements` — the
// object every behavior reads them from (ctx.movements): companion (walking, digging only as a last
// resort), mining (Collect, digging freely), flee. None of them digs round a home (homeGround).
// Pathfinder walks with the companion's; the plugins that would bring their own are pointed at ours.
function setUpMovements (bot, movements, homeGround) {
  movements.companion = new CompanionMovements(bot)
  movements.mining = new MiningMovements(bot)
  movements.flee = new FleeMovements(bot)
  for (const kind of [movements.companion, movements.mining, movements.flee]) kind.homeGround = homeGround
  bot.pathfinder.setMovements(movements.companion)
  // Out of time, pathfinder walks to the node nearest the goal as the crow flies, and a dead end
  // can be that: 29 blocks under a Nether portal, with a lava lake between, the bot stood still
  // for minutes, and Collect gave up ores ("Took to long to decide path to goal"). Measured there
  // (Nov 20): the way up took 9 s to find (16k nodes), 13.5 s with mining movements; at 5 s it
  // timed out. While it thinks it already walks the best path so far, so this delays nothing.
  bot.pathfinder.thinkTimeout = PATH_THINK_MS
  bot.pvp.movements = movements.companion // pvp otherwise chases with its own movements, which may dig
  bot.collectBlock.movements = null // collectblock would switch pathfinder to its own digging movements for good
}

// Blocks (by name) the given movements step round from now on. → a function that lets them be
// stepped on again, as before: only those it added.
function avoidBlocks (bot, movementsList, names) {
  const added = []
  for (const movements of movementsList) {
    if (!movements?.blocksToAvoid) continue
    for (const name of names) {
      const id = bot.registry.blocksByName[name]?.id
      if (id === undefined || movements.blocksToAvoid.has(id)) continue
      movements.blocksToAvoid.add(id)
      added.push([movements, id])
    }
  }
  return () => {
    for (const [movements, id] of added) movements.blocksToAvoid.delete(id)
    added.length = 0
  }
}

module.exports = { setUpMovements, avoidBlocks, CompanionMovements, MiningMovements, FleeMovements, FarmMovements, isHandOpenable, AVOID_RADIUS, HOT_FLOORS, MAX_AIR_DISTANCE }
