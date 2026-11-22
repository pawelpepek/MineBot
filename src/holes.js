const { Vec3 } = require('vec3')
const { isNaturalTerrain } = require('./resources')

// Under the house and just round it, no deeper than this below its floor. With the whole ground it
// doesn't dig (24 sideways, down to bedrock) it found 1118 blocks to fill and went down to y -54,
// 23 blocks off, among skeletons and creepers (Nov 22). A hole going deeper is plugged this deep:
// what is below is cut off from the house.
const FILL_RADIUS = 12
const FILL_DEPTH = 16
const MAX_HOLE = 600 // a hole bigger than this is a cave: hours of work and stacks of cobblestone
const OPEN_SKY = 15

const LIQUIDS = new Set(['water', 'lava', 'bubble_column', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant'])
// Air and what a placed block simply replaces.
const EMPTY = new Set(['air', 'cave_air', 'short_grass', 'tall_grass', 'fern', 'large_fern', 'vine', 'glow_lichen',
  'snow', 'dead_bush', 'hanging_roots'])
// Blocks round a hole that a player didn't put there: rock of caves and dungeons, and what the bot
// fills with. Anything else beside a hole (planks, glass, a chest…) is someone's cellar or a
// mineshaft, and stays as it is.
const NATURAL = new Set(['bedrock', 'cobblestone', 'mossy_cobblestone', 'cobbled_deepslate', 'moss_block',
  'dripstone_block', 'pointed_dripstone', 'amethyst_block', 'budding_amethyst', 'smooth_basalt', 'obsidian',
  'magma_block', 'spawner', 'mud', 'ice', 'packed_ice', 'blue_ice', 'infested_stone', 'infested_deepslate',
  'sculk', 'sandstone', 'red_sandstone', 'terracotta', 'mossy_stone_bricks'])
// A way into a hole from the house above it: the hole is the player's cellar.
const ENTRANCES = /(^ladder$|_door$|_trapdoor$|^scaffolding$)/
// Left in a hole only by a player: rails, signs, redstone…
const BUILT_IN_HOLE = /(rail$|_sign$|_button$|_pressure_plate$|^redstone_wire$|^lever$|^tripwire|_banner$|_torch$|^torch$|^lantern$)/
// …except the torches the bot itself lights its tunnels with.
const OWN_TORCHES = new Set(['torch', 'wall_torch'])

const SIDES = [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)]
const FACES = [...SIDES, new Vec3(0, 1, 0), new Vec3(0, -1, 0)]

// Can a block go into this cell? Air, plants, the bot's torches (broken first) and the like.
function isHollow (block) {
  return block !== null && block.boundingBox === 'empty' && !LIQUIDS.has(block.name)
}

// The holes under and round a home: every hollow cell below the ground the house stands on
// (y < home.y, within `radius` blocks sideways and `depth` down) that is under cover, or open to the sky but only a
// block wide — a shaft, a trench, the top of a staircase, not a valley. Holes are sets of such cells joined
// by a face; one is filled only when it
//  - opens onto the world (the bot gets in without digging: a sealed cave holds no danger it could reach),
//  - is no bigger than maxHole (a cave would take hours and stacks of blocks),
//  - and is no player's: nothing but natural rock round it (a ladder or trapdoor overhead, planks
//    in its walls, a rail or a sign in it: a cellar or a mineshaft).
// read(Vec3) → { name, boundingBox, skyLight } or null for a block not loaded.
// → { cells: Vec3[] lowest first, caves, cellars, sealed } (the last three: holes left, by why)
function findHoles (read, home, { radius = FILL_RADIUS, depth = FILL_DEPTH, bottom = -64, maxHole = MAX_HOLE } = {}) {
  const top = Math.floor(home.y) - 1
  bottom = Math.max(bottom, top - depth + 1)
  const cx = Math.floor(home.x)
  const cz = Math.floor(home.z)
  const seen = new Map() // cell key → block, for every hollow cell of the area
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      if (dx * dx + dz * dz > radius * radius) continue
      for (let y = bottom; y <= top; y++) {
        const cell = new Vec3(cx + dx, y, cz + dz)
        const block = read(cell)
        if (isHollow(block)) seen.set(key(cell), { cell, block })
      }
    }
  }
  const openSky = ({ block }) => (block.skyLight ?? 0) >= OPEN_SKY
  // Under the open sky, a cell is in a hole when it is a block wide: open beside it along one axis
  // at most (a trench, a staircase's mouth). Open along both, it is low ground — a valley, a beach.
  const inHole = entry => {
    if (!openSky(entry)) return true
    const open = side => { const next = seen.get(key(entry.cell.plus(side))); return Boolean(next) && openSky(next) }
    return !((open(SIDES[0]) || open(SIDES[1])) && (open(SIDES[2]) || open(SIDES[3])))
  }
  const holeCells = new Map([...seen].filter(([, entry]) => inHole(entry)))

  const result = { cells: [], caves: 0, cellars: 0, sealed: 0 }
  const done = new Set()
  for (const [start, entry] of holeCells) {
    if (done.has(start)) continue
    const hole = [entry]
    done.add(start)
    for (let i = 0; i < hole.length; i++) {
      for (const face of FACES) {
        const k = key(hole[i].cell.plus(face))
        if (holeCells.has(k) && !done.has(k)) {
          done.add(k)
          hole.push(holeCells.get(k))
        }
      }
    }
    const keys = new Set(hole.map(e => key(e.cell)))
    const why = holeKind(read, hole, keys, seen, top)
    if (why === null && hole.length > maxHole) result.caves++
    else if (why === null) result.cells.push(...hole.map(e => e.cell))
    else result[why]++
  }
  result.cells.sort((a, b) => a.y - b.y)
  return result
}

// null for a hole to fill, else why not: 'cellars' (a player's), 'sealed' (no way in). Built blocks
// in the top two layers don't count: the house's foundation, a path or a field beside the mouth of
// a staircase the bot dug. A cellar goes deeper, or has a ladder or trapdoor over it.
function holeKind (read, hole, keys, seen, top) {
  let open = false
  for (const { cell, block } of hole) {
    if (BUILT_IN_HOLE.test(block.name) && !OWN_TORCHES.has(block.name)) return 'cellars'
    for (const face of FACES) {
      const next = cell.plus(face)
      if (keys.has(key(next))) continue
      const neighbour = seen.get(key(next))?.block ?? read(next)
      if (neighbour === null || LIQUIDS.has(neighbour.name)) continue
      if (isHollow(neighbour)) {
        open = true
        continue
      }
      if (face.y === 1 ? ENTRANCES.test(neighbour.name) : next.y < top - 1 && !isNaturalTerrain(neighbour.name) && !NATURAL.has(neighbour.name)) return 'cellars'
    }
  }
  return open ? null : 'sealed'
}

function key ({ x, y, z }) {
  return `${x},${y},${z}`
}

// findHoles' read() over the bot's world: no Block objects, a few hundred thousand cells are read.
function worldReader (bot) {
  return position => {
    if (!bot.world.getColumnAt(position)) return null
    const info = bot.registry.blocksByStateId[bot.world.getBlockStateId(position)]
    if (!info) return null
    return { name: info.name, boundingBox: info.boundingBox, skyLight: bot.world.getSkyLight(position) }
  }
}

module.exports = { findHoles, worldReader, isHollow, EMPTY, FILL_RADIUS, FILL_DEPTH, MAX_HOLE }
