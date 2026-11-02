const { Movements } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')
const { isNaturalTerrain } = require('./resources')

// Doors and fence gates a player opens by hand (iron doors need redstone).
function isHandOpenable (name) {
  return (name.endsWith('_door') || name.endsWith('_fence_gate')) && name !== 'iron_door'
}

// Pathfinder movements for a companion. It never breaks anything a player builds with: only natural
// terrain (stone, dirt, sand, ores, natural leaves) — see safeToBreak. Walking digs or pillars only
// as a last resort (high costs): enough to get out of a hole, not enough to tunnel through a hill
// instead of walking round it. With digging off entirely the bot was trapped by any hole deeper than
// a block. Paths go through doors and gates as if they were open — src/doors.js opens them on the way.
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
    // walking through them hurts: in game the bot lost health to berry bushes while following
    this.blocksToAvoid.add(bot.registry.blocksByName.sweet_berry_bush.id)
    this.handOpenable = new Set(bot.registry.blocksArray.filter(b => isHandOpenable(b.name)).map(b => b.id))
    // Standing in a nether portal for 4 s takes the bot to the other dimension, so paths go round
    // portals — following the owner it could stop in one beside them. Follow turns this on to walk
    // into the portal the owner took.
    this.portal = bot.registry.blocksByName.nether_portal.id
    this.enterPortals = false
  }

  safeToBreak (block) {
    if (!super.safeToBreak(block)) return false
    if (this.allowedTargets.has(block.position.toString())) return true
    if (block.name.endsWith('_leaves')) return block.getProperties?.().persistent === false // placed leaves are persistent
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
    if (dx === 0 && dy === -1 && dz === 0 && block.liquid && this.isSurfaceWater(pos)) block.height = pos.y
    return block
  }

  // Floating at the surface, the bot climbs out onto a bank one block higher the way a player does —
  // swimming against it with jump held lifts it out. Pathfinder measures that jump from the bottom
  // of the water, though: in deep water the bank looked two blocks up, too high, and it won't dig
  // next to water either, so it saw no way out of a lake at all. In game the bot swam to the far
  // shore going home and stopped there (logs/stuck.log, Nov 2). So when the bot floats in surface
  // water with more water under it, that water counts as a floor level with the surface.
  isSurfaceWater (pos) {
    const at = dy => this.bot.blockAt(new Vec3(pos.x, pos.y + dy, pos.z), false)
    if (at(0)?.name !== 'water') return false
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

module.exports = { CompanionMovements, MiningMovements, FleeMovements, FarmMovements, isHandOpenable }
