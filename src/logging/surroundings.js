const { WET } = require('../world/waterBlocks')

const SNAPSHOT_RADIUS = 3

// What a stuck.log entry shows of the bot's situation (src/movement/water.js, stuckWatch.js,
// doorUnstick.js, src/logging/hazardLog.js).

const CONTROLS = ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak']

// The names of the controls held. Spreading bot.controlState gave {} every time: mineflayer defines
// its keys as non-enumerable getters, so stuck.log said the drowning bot pressed nothing when it did.
function heldControls (bot) {
  return CONTROLS.filter(name => bot.getControlState?.(name))
}

// The blocks around the bot for a stuck.log entry: the names seen, and the layers as text.
function surroundings (bot) {
  const feet = bot.entity.position.floored()
  const names = new Set()
  const layers = []
  for (let dy = -1; dy <= 3; dy++) {
    const rows = []
    for (let dz = -SNAPSHOT_RADIUS; dz <= SNAPSHOT_RADIUS; dz++) {
      let row = ''
      for (let dx = -SNAPSHOT_RADIUS; dx <= SNAPSHOT_RADIUS; dx++) {
        const block = bot.blockAt(feet.offset(dx, dy, dz))
        if (block && block.name !== 'air') names.add(block.name)
        row += dx === 0 && dz === 0 && (dy === 0 || dy === 1) ? '@' : symbol(block)
      }
      rows.push(row)
    }
    layers.push({ dy, rows })
  }
  return { blocks: [...names], layers }
}

function symbol (block) {
  if (!block) return '?'
  if (block.name === 'lava') return 'L'
  if (WET.has(block.name)) return '~'
  if (block.boundingBox === 'empty') return '.'
  return block.boundingBox === 'block' ? '#' : 'o'
}

module.exports = { surroundings, heldControls }
