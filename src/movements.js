const { Movements } = require('mineflayer-pathfinder')

// Doors and fence gates a player opens by hand (iron doors need redstone).
function isHandOpenable (name) {
  return (name.endsWith('_door') || name.endsWith('_fence_gate')) && name !== 'iron_door'
}

// Pathfinder movements for a companion: never digs or pillars through the player's builds,
// and plans paths through doors and gates as if they were open — src/doors.js opens them on the way.
// Stock pathfinder treats doors as walls, so with digging off the bot couldn't leave a house.
class CompanionMovements extends Movements {
  constructor (bot) {
    super(bot)
    this.canDig = false
    this.allow1by1towers = false
    this.liquidCost = 3 // swim only when there's no reasonable way around: getting out of water is fiddly
    this.handOpenable = new Set(bot.registry.blocksArray.filter(b => isHandOpenable(b.name)).map(b => b.id))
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
    return block
  }
}

module.exports = { CompanionMovements, isHandOpenable }
