const { Vec3 } = require('vec3')

const SHORE_RADIUS = 6
const SURFACE_SEARCH = 16
const EYE_HEIGHT = 1.62

// What water and lava are where around the bot: where its head is, whether air is straight above,
// a bank to climb out onto, a block to step up on, and what not to go for under water. The water
// handler (src/movement/water.js) acts on it; Collect and RecoverItems keep out of the deep.

// Air only runs out while the head is under. With the head out, a low reading is stale (logs showed
// -1 for minutes while the bot floated at the surface of a pit) and taking over — jumping in place,
// never forward — fought pathfinder's way out of the pool the whole time.
function headInWater (bot) {
  const eyes = bot.entity.position.offset(0, EYE_HEIGHT, 0).floored()
  const block = bot.blockAt(eyes)
  return block !== null && WET.has(block.name)
}

// Only water between the bot's head and open air: swimming straight up is the quickest way out.
// Under ice or a cave ceiling it isn't.
function openAbove (bot) {
  const head = bot.entity.position.floored().offset(0, 1, 0)
  for (let dy = 0; dy < SURFACE_SEARCH; dy++) {
    const block = bot.blockAt(head.offset(0, dy, 0))
    if (!block) return false
    if (WET.has(block.name) && block.name !== 'lava') continue
    return block.boundingBox === 'empty'
  }
  return false
}

// Water two blocks deep over the block itself or one beside it: to mine it, the bot would stand
// with its head under water. In game it drowned three times in a flooded corridor going for ore.
function isDeepWaterAt (bot, position) {
  const water = (dx, dy, dz) => bot.blockAt(position.offset(dx, dy, dz))?.name === 'water'
  return [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => water(dx, 1, dz) && water(dx, 2, dz))
}

// An item under water with no air above it (in a flooded cave): to fetch it the bot would dive and
// not come up. In open water items float to the surface, where it can reach them.
function isSubmerged (bot, position) {
  const at = position.floored()
  if (!WET.has(bot.blockAt(at)?.name)) return false
  for (let dy = 1; dy < SURFACE_SEARCH; dy++) {
    const block = bot.blockAt(at.offset(0, dy, 0))
    if (!block) return true
    if (WET.has(block.name)) continue
    return block.boundingBox !== 'empty'
  }
  return true
}

// The closest spot next to the water where the bot can stand: solid block, two free blocks above.
function nearestBank (bot) {
  const origin = bot.entity.position.floored()
  let best = null
  let bestDistance = Infinity
  for (let dx = -SHORE_RADIUS; dx <= SHORE_RADIUS; dx++) {
    for (let dz = -SHORE_RADIUS; dz <= SHORE_RADIUS; dz++) {
      for (let dy = -1; dy <= 1; dy++) {
        const ground = origin.offset(dx, dy, dz)
        if (!isStandable(bot, ground)) continue
        const distance = Math.hypot(dx, dz)
        if (distance < bestDistance) {
          best = ground.offset(0.5, 1, 0.5)
          bestDistance = distance
        }
      }
    }
  }
  return best
}

// The surface water block the bot floats in (or just above, mid-bob), if a block put there would be a
// step out: open air above it and something solid beside or below it to place the block against.
function stepCell (bot) {
  let cell = bot.entity.position.floored()
  if (bot.blockAt(cell)?.name !== 'water') cell = cell.offset(0, -1, 0)
  if (bot.blockAt(cell)?.name !== 'water') return null
  const room = [1, 2].map(dy => bot.blockAt(cell.offset(0, dy, 0)))
  if (!room.every(block => block && isFree(block))) return null
  return placeAgainst(bot, cell) ? cell : null
}

const SIDES = [new Vec3(0, -1, 0), new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)]

// A full block next to cell and the face of it that looks at cell (placeBlock's arguments).
function placeAgainst (bot, cell) {
  for (const side of SIDES) {
    const block = bot.blockAt(cell.plus(side))
    if (block && block.boundingBox === 'block') return { block, face: new Vec3(0, 0, 0).minus(side) } // not scaled(-1): no -0
  }
  return null
}

function isStandable (bot, ground) {
  const block = bot.blockAt(ground)
  const feet = bot.blockAt(ground.offset(0, 1, 0))
  const head = bot.blockAt(ground.offset(0, 2, 0))
  return block !== null && feet !== null && head !== null &&
    block.boundingBox === 'block' && isFree(feet) && isFree(head)
}

// Water plants have no collision box but stand in water, so they don't make a spot dry.
const WET = new Set(['water', 'lava', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant', 'bubble_column'])

function isFree (block) {
  return block.boundingBox === 'empty' && !WET.has(block.name)
}

module.exports = { WET, isFree, headInWater, openAbove, isDeepWaterAt, isSubmerged, nearestBank, stepCell, placeAgainst }
