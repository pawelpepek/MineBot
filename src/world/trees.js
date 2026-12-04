const { Vec3 } = require('vec3')
const { isNaturalTerrain } = require('./resources')

const TREE_LEAVES_REACH = 3 // natural leaves this close to a log mean it's a tree, not a house wall
const TREE_LEAVES_ABOVE = 6

const FACES = [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 1, 0), new Vec3(0, -1, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)]
// What grows on or around a tree besides logs, leaves, terrain and things with no collision box
// (air, water, plants, vines).
const TREE_NEIGHBOURS = new Set(['moss_block', 'pale_moss_block', 'mud', 'mangrove_roots', 'muddy_mangrove_roots',
  'bee_nest', 'cocoa', 'creaking_heart', 'brown_mushroom_block', 'red_mushroom_block', 'mushroom_stem'])

// Natural leaves are not persistent; leaves a player places are. A log with natural leaves
// around and above it belongs to a tree — unless it touches something a player builds with:
// the spruce beams of a house next to a spruce tree passed the leaves test, and the bot stood by
// the wall planning a way up to them that never came (Nov 1).
function isNaturalTree (bot, logPosition) {
  if (FACES.some(face => isBuilt(bot.blockAt(logPosition.plus(face))))) return false
  for (let dy = 0; dy <= TREE_LEAVES_ABOVE; dy++) {
    for (let dx = -TREE_LEAVES_REACH; dx <= TREE_LEAVES_REACH; dx++) {
      for (let dz = -TREE_LEAVES_REACH; dz <= TREE_LEAVES_REACH; dz++) {
        const block = bot.blockAt(logPosition.offset(dx, dy, dz))
        if (block?.name.endsWith('_leaves') && block.getProperties().persistent === false) return true
      }
    }
  }
  return false
}

function isBuilt (block) {
  if (!block || block.boundingBox === 'empty') return false
  const { name } = block
  return !(name.endsWith('_log') || name.endsWith('_wood') || name.endsWith('_leaves') ||
    isNaturalTerrain(name) || TREE_NEIGHBOURS.has(name))
}

module.exports = { isNaturalTree }
