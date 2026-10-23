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
    this.handOpenable = new Set(bot.registry.blocksArray.filter(b => isHandOpenable(b.name)).map(b => b.id))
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
