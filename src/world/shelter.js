const { Vec3 } = require('vec3')
const { botDimension } = require('../movement/ownerLocator')

const HOME_AREA = 32 // the bot this close to a home ("tu jest dom") may be inside it
const MAX_CELLS = 4096 // a room with more open cells than this counts as open
const MAX_REACH = 20 // nor one reaching further from the bot than this, in any direction
const REFRESH_MS = 1000 // a door opened or closed counts after this long at most
// Blocks a mob gets through although minecraft-data gives them a full box: it climbs them.
const CLIMBABLE = new Set(['ladder', 'scaffolding'])

// Cells (x, y, z of a block) a mob could get through from `start` (feet and head cells are open
// whatever is in them: a carpet or a slab under the feet), or null when the space is open:
// isOpen(cell) said null (not loaded), or it reaches further than maxReach or has more than
// maxCells cells. 6 neighbours: a mob doesn't squeeze between the corners of two blocks.
function enclosedSpace (isOpen, starts, { maxCells = MAX_CELLS, maxReach = MAX_REACH } = {}) {
  const origin = starts[0]
  const seen = new Set()
  const queue = []
  for (const cell of starts) {
    seen.add(cellKey(cell))
    queue.push(cell)
  }
  for (let i = 0; i < queue.length; i++) {
    for (const next of neighbours(queue[i])) {
      const key = cellKey(next)
      if (seen.has(key)) continue
      const open = isOpen(next)
      if (open === null) return null
      if (!open) continue
      if (Math.abs(next.x - origin.x) > maxReach || Math.abs(next.y - origin.y) > maxReach ||
          Math.abs(next.z - origin.z) > maxReach) return null
      seen.add(key)
      if (seen.size > maxCells) return null
      queue.push(next)
    }
  }
  return seen
}

// Vec3s: bot.blockAt calls .floored() on what it gets, and a plain { x, y, z } crashed the bot on
// its first tick (Nov 22).
function neighbours ({ x, y, z }) {
  return [
    new Vec3(x + 1, y, z), new Vec3(x - 1, y, z), new Vec3(x, y + 1, z),
    new Vec3(x, y - 1, z), new Vec3(x, y, z + 1), new Vec3(x, y, z - 1)
  ]
}

function cellKey ({ x, y, z }) {
  return `${x},${y},${z}`
}

// Can a mob get through this block? Air, water, plants, torches; a door, gate or trapdoor only when
// open (a closed door is the house wall — zombies don't open doors); a ladder. null: not loaded.
function passable (block) {
  if (!block) return null
  if (block.name.endsWith('_door') || block.name.endsWith('_fence_gate') || block.name.endsWith('_trapdoor')) {
    return Boolean(block.getProperties?.().open)
  }
  return block.boundingBox === 'empty' || CLIMBABLE.has(block.name)
}

// Feet and head cells of an entity.
function cellsOf (entity) {
  const feet = entity.position.floored()
  return [feet, feet.offset(0, 1, 0)]
}

// Is the bot shut in its home? While it is inside a closed house (doors shut, no holes), mobs
// outside can't get to it, and it has no reason to run from them or go out to fight them: in game it
// kept shouting "Uciekam, bo zombie jest za blisko" at zombies behind the wall and ran outside into
// them (Nov 22). A mob inside the house — the door was left open, it is in the basement — still
// counts. Only near a home: anywhere else being boxed in is too rare to pay for the look.
class Shelter {
  constructor (ctx, now = Date.now) {
    this.ctx = ctx
    this.now = now
    this.room = null // Set of cell keys the bot is shut in, or null
    this.checkedAt = -Infinity
    this.checkedFrom = null // cell key of the bot's feet when the room was looked at
  }

  // The cells the bot is shut in, or null when it isn't (not at home, or a way out is open).
  interior () {
    const { bot } = this.ctx
    const [feet, head] = cellsOf(bot.entity)
    const fresh = this.now() - this.checkedAt < REFRESH_MS
    // Walking about inside the room doesn't change it; stepping out of it does.
    if (fresh && (this.checkedFrom === cellKey(feet) || this.room?.has(cellKey(feet)))) return this.room
    this.checkedAt = this.now()
    this.checkedFrom = cellKey(feet)
    this.room = this.atHome() ? enclosedSpace(cell => passable(bot.blockAt(cell)), [feet, head]) : null
    return this.room
  }

  // Within HOME_AREA of a home in this dimension.
  atHome () {
    const { bot, places } = this.ctx
    if (!places?.all) return false
    const dimension = bot.game?.dimension ? botDimension(bot) : null
    return places.all().some(place => /^home\d*$/.test(place.name) && place.dimension === dimension &&
      place.position.distanceTo(bot.entity.position) <= HOME_AREA)
  }

  // Is the entity in the room the bot is shut in? False when the bot isn't shut in.
  inside (entity) {
    const room = this.interior()
    return room !== null && cellsOf(entity).some(cell => room.has(cellKey(cell)))
  }

  // Is the entity kept from the bot by the walls of its home?
  shutOut (entity) {
    const room = this.interior()
    return room !== null && !cellsOf(entity).some(cell => room.has(cellKey(cell)))
  }
}

module.exports = { Shelter, enclosedSpace, passable, HOME_AREA, MAX_CELLS, MAX_REACH }
