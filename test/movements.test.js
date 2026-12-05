const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { Movements, goals } = require('mineflayer-pathfinder')
const AStar = require('mineflayer-pathfinder/lib/astar')
const Move = require('mineflayer-pathfinder/lib/move')
const { CompanionMovements, MiningMovements, FleeMovements, isHandOpenable, AVOID_RADIUS, MAX_AIR_DISTANCE } = require('../src/movement/movements')

const VERSION = '1.21.11'
const registry = require('prismarine-registry')(VERSION)
const Block = require('prismarine-block')(registry)

// A 3×3 cobblestone hut (a building block, never dug) on a stone floor, with a closed door
// (or a wall) in the east wall. The bot starts inside; the goal is outside.
function hutBot (doorName) {
  const blocks = new Map()
  const set = (x, y, z, name, properties = {}) => {
    const block = Block.fromProperties(name, properties, 0)
    block.position = new Vec3(x, y, z)
    blocks.set(`${x},${y},${z}`, block)
  }
  for (let x = -6; x <= 6; x++) {
    for (let z = -6; z <= 6; z++) set(x, 63, z, 'stone')
  }
  for (let x = -2; x <= 2; x++) {
    for (let z = -2; z <= 2; z++) {
      const wall = Math.abs(x) === 2 || Math.abs(z) === 2
      for (let y = 64; y <= 66; y++) if (wall || y === 66) set(x, y, z, 'cobblestone')
    }
  }
  if (doorName) {
    set(2, 64, 0, doorName, { half: 'lower', open: false, facing: 'east' })
    set(2, 65, 0, doorName, { half: 'upper', open: false, facing: 'east' })
  }
  const air = name => pos => {
    const block = Block.fromProperties(name, {}, 0)
    block.position = pos
    return block
  }
  return fakeBot(blocks, air)
}

function fakeBot (blocks, air) {
  return {
    registry,
    version: VERSION,
    game: { minY: -64, height: 384 },
    entity: { position: new Vec3(0, 64, 0), height: 1.8, effects: {} },
    pathfinder: { bestHarvestTool: () => null },
    inventory: { items: () => [], slots: [] },
    blockAt: pos => blocks.get(`${pos.x},${pos.y},${pos.z}`) ?? air('air')(pos.clone())
  }
}

// Solid ground of `ground` up to y 63, with a 1×1 shaft from the surface down to y 61.
function holeBot (ground) {
  const blocks = new Map()
  for (let x = -6; x <= 6; x++) {
    for (let z = -6; z <= 6; z++) {
      for (let y = 58; y <= 63; y++) {
        if (x === 0 && z === 0 && y >= 61) continue
        const block = Block.fromProperties(ground, {}, 0)
        block.position = new Vec3(x, y, z)
        blocks.set(`${x},${y},${z}`, block)
      }
    }
  }
  return fakeBot(blocks, name => pos => {
    const block = Block.fromProperties(name, {}, 0)
    block.position = pos
    return block
  })
}

function climbOut (movements, scaffoldingBlocks = 0) {
  const start = new Move(0, 61, 0, scaffoldingBlocks, 0)
  return new AStar(start, movements, new goals.GoalBlock(4, 64, 0), 3000).compute()
}

// AStar works in slices of tickTimeout ms and answers 'partial' until it is done.
function complete (astar) {
  let result = astar.compute()
  while (result.status === 'partial') result = astar.compute()
  return result
}

function findPath (movements) {
  const start = new Move(0, 64, 0, 0, 0)
  const astar = new AStar(start, movements, new goals.GoalBlock(5, 64, 0), 2000)
  return astar.compute()
}

function noDig (movements) {
  movements.canDig = false
  movements.allow1by1towers = false
  return movements
}

test('stock no-dig movements cannot leave a house through a closed door', () => {
  assert.notStrictEqual(findPath(noDig(new Movements(hutBot('oak_door')))).status, 'success')
})

test('companion movements plan a path through a closed door', () => {
  const result = findPath(new CompanionMovements(hutBot('oak_door')))
  assert.strictEqual(result.status, 'success')
  assert.ok(result.path.some(node => node.x === 2 && node.y === 64 && node.z === 0), 'path goes through the door')
})

test('paths go straight through a doorway, never diagonally', () => {
  const movements = new CompanionMovements(hutBot('oak_door'))
  const astar = new AStar(new Move(1, 64, 1, 0, 0), movements, new goals.GoalBlock(5, 64, 3), 2000)
  const result = astar.compute()
  assert.strictEqual(result.status, 'success')
  const nodes = [{ x: 1, y: 64, z: 1 }, ...result.path]
  const door = nodes.findIndex(node => node.x === 2 && node.z === 0)
  assert.ok(door > 0, 'path goes through the door')
  for (const [a, b] of [[nodes[door - 1], nodes[door]], [nodes[door], nodes[door + 1]]]) {
    assert.ok(a.x === b.x || a.z === b.z, `diagonal step ${a.x},${a.z} → ${b.x},${b.z}`)
  }
})

test('paths never go through sweet berry bushes: they hurt', () => {
  const berries = registry.blocksByName.sweet_berry_bush.id
  assert.ok(new CompanionMovements(hutBot('oak_door')).blocksToAvoid.has(berries))
  assert.ok(new MiningMovements(hutBot('oak_door')).blocksToAvoid.has(berries))
})

test('swimming costs more than walking', () => {
  assert.ok(new CompanionMovements(hutBot('oak_door')).liquidCost > 1)
})

test('only natural terrain and the target block may be broken', () => {
  const movements = new MiningMovements(hutBot('oak_door'))
  const at = (name, x, properties = {}) => {
    const block = Block.fromProperties(name, properties, 0)
    block.position = new Vec3(x, 70, 40)
    return block
  }
  assert.ok(movements.safeToBreak(at('stone', 0)))
  assert.ok(movements.safeToBreak(at('iron_ore', 1)))
  assert.ok(!movements.safeToBreak(at('cobblestone', 2)))
  assert.ok(!movements.safeToBreak(at('oak_planks', 3)))
  assert.ok(!movements.safeToBreak(at('oak_log', 4)), 'a log is only broken when it is the target')
  movements.allowedTargets = new Set([new Vec3(4, 70, 40).toString()])
  assert.ok(movements.safeToBreak(at('oak_log', 4)))
  assert.ok(movements.safeToBreak(at('oak_leaves', 5, { persistent: false })))
  assert.ok(!movements.safeToBreak(at('oak_leaves', 6, { persistent: true })), 'placed leaves are part of a build')
  const walking = new CompanionMovements(hutBot('oak_door'))
  assert.ok(walking.safeToBreak(at('stone', 0)), 'walking may dig terrain, as a last resort')
  assert.ok(!walking.safeToBreak(at('oak_planks', 3)), 'but never a build')
})

test('no terrain is broken on home ground; a tree there still may be, and the ground by a mine', () => {
  const { HomeGround } = require('../src/movement/homeGround')
  const bot = hutBot()
  bot.game.dimension = 'minecraft:overworld'
  const spots = [
    { name: 'home', position: new Vec3(0, 64, 0), dimension: 'overworld' },
    { name: 'mine', position: new Vec3(30, 64, 0), dimension: 'overworld' }
  ]
  const places = { all: () => spots }
  const movements = new MiningMovements(bot)
  movements.homeGround = new HomeGround(bot, places)
  const at = (name, x, y, properties = {}) => {
    const block = Block.fromProperties(name, properties, 0)
    block.position = new Vec3(x, y, 0)
    return block
  }
  assert.ok(!movements.safeToBreak(at('stone', 5, 40)), 'under the house, however deep')
  assert.ok(!movements.safeToBreak(at('iron_ore', -20, 60)))
  assert.ok(movements.safeToBreak(at('oak_leaves', 3, 70, { persistent: false })), 'a tree by the house')
  movements.allowedTargets = new Set([new Vec3(4, 70, 0).toString()])
  assert.ok(movements.safeToBreak(at('oak_log', 4, 70)))
  assert.ok(movements.safeToBreak(at('stone', 20, 40)), 'by the mine the player showed')
  assert.ok(movements.safeToBreak(at('stone', -30, 40)), 'away from home')
})

test('digging and pillaring cost far more when walking than when mining', () => {
  const walking = new CompanionMovements(hutBot())
  const mining = new MiningMovements(hutBot())
  assert.ok(walking.digCost > mining.digCost && walking.placeCost > mining.placeCost)
})

test('climbs out of a hole in natural ground by digging steps', () => {
  // In game the bot sat at the bottom of a hole it had dug while mining, unable to get out.
  const result = climbOut(new CompanionMovements(holeBot('stone')))
  assert.strictEqual(result.status, 'success')
})

test('does not dig its way out of a hole lined with a build', () => {
  assert.notStrictEqual(climbOut(new CompanionMovements(holeBot('oak_planks'))).status, 'success')
})

test('pillars out of such a hole with blocks from its inventory', () => {
  assert.strictEqual(climbOut(new CompanionMovements(holeBot('oak_planks')), 5).status, 'success')
})

test('mines down to an ore as a staircase, never a vertical shaft', () => {
  // In game the bot dug straight down to what it mined and left a shaft nobody could climb out of.
  const bot = holeBot('stone')
  const start = new Move(4, 64, 4, 0, 0) // on the surface, away from the test hole
  const result = complete(new AStar(start, new MiningMovements(bot), new goals.GoalBlock(4, 59, -1), 5000))
  assert.strictEqual(result.status, 'success')
  const nodes = [start, ...result.path]
  for (let i = 1; i < nodes.length; i++) {
    const [a, b] = [nodes[i - 1], nodes[i]]
    if (b.y < a.y) assert.ok(a.x !== b.x || a.z !== b.z, `straight down at ${a.x},${a.y},${a.z}`)
    assert.ok(Math.abs(b.y - a.y) <= 1, `a step of ${a.y - b.y} blocks can't be walked back`)
  }
})

test('stock movements would have dug the vertical shaft', () => {
  const bot = holeBot('stone')
  const stock = new Movements(bot)
  stock.allow1by1towers = false
  const start = new Move(4, 64, 4, 0, 0)
  const result = complete(new AStar(start, stock, new goals.GoalBlock(4, 59, 4), 5000))
  assert.ok(result.path.some((b, i) => {
    const a = i === 0 ? start : result.path[i - 1]
    return b.y < a.y && a.x === b.x && a.z === b.z
  }))
})

// The nook under the mine entrance of Oct 31 (logs/stuck.log), around the bot at (0, 0, 0): rows run
// north to south, columns west to east. A step up to the east, a pit to the west, open above.
const NOOK = [
  { dy: -1, rows: ['.......', '#######', '#######', '##.####', '#..####', '#######', '#######'] },
  { dy: 0, rows: ['.......', '######.', '#######', '##..###', '##.####', '#######', '#####..'] },
  { dy: 1, rows: ['.......', '#####..', '#######', '##...##', '#######', '###...#', '##.....'] }
]

function nookBot () {
  const blocks = new Map()
  for (let x = -8; x <= 8; x++) {
    for (let z = -8; z <= 8; z++) {
      for (let y = -6; y <= 1; y++) {
        const layer = NOOK.find(l => l.dy === y)
        const inside = layer && Math.abs(x) <= 3 && Math.abs(z) <= 3
        if (inside && layer.rows[z + 3][x + 3] === '.') continue
        const block = Block.fromProperties('stone', {}, 0)
        block.position = new Vec3(x, y, z)
        blocks.set(`${x},${y},${z}`, block)
      }
    }
  }
  return fakeBot(blocks, name => pos => {
    const block = Block.fromProperties(name, {}, 0)
    block.position = pos
    return block
  })
}

function outOfNook (movements) {
  return complete(new AStar(new Move(0, 0, 0, 0, 0), movements, new goals.GoalBlock(-4, 2, -3), 5000))
}

test('stock movements leave the mine nook by a parkour jump over the pit', () => {
  // A step up east, then 3 blocks west and 1 up. Pathfinder dropped the step from the path, and
  // the bot stood in the nook for minutes facing a node 2 blocks above it.
  const result = outOfNook(new Movements(nookBot()))
  assert.strictEqual(result.status, 'success')
  assert.ok(result.path.some(node => node.parkour))
})

test('walking and mining movements never jump parkour: they walk round the pit', () => {
  for (const movements of [new CompanionMovements(nookBot()), new MiningMovements(nookBot())]) {
    const result = outOfNook(movements)
    assert.strictEqual(result.status, 'success')
    assert.ok(!result.path.some(node => node.parkour))
  }
})

test('walks round instead of tunnelling when there is a way round', () => {
  // A hut with an open doorway: digging through its stone floor would also get out, but costs more.
  const result = findPath(new CompanionMovements(hutBot('oak_door')))
  assert.strictEqual(result.path.flatMap(node => node.toBreak).length, 0)
})

test('iron doors stay walls', () => {
  // The only way out left is tunnelling under the stone floor — never through the iron door.
  const result = findPath(new CompanionMovements(hutBot('iron_door')))
  assert.ok(!(result.path ?? []).some(node => node.x === 2 && node.y === 64 && node.z === 0))
})

test('which blocks open by hand', () => {
  assert.ok(isHandOpenable('oak_door'))
  assert.ok(isHandOpenable('copper_door'))
  assert.ok(isHandOpenable('spruce_fence_gate'))
  assert.ok(!isHandOpenable('iron_door'))
  assert.ok(!isHandOpenable('oak_trapdoor'))
})

test('it bridges with dirt, cobblestone, cobbled deepslate and netherrack', () => {
  const ids = new CompanionMovements(hutBot('oak_door')).scafoldingBlocks
  for (const name of ['dirt', 'cobblestone', 'cobbled_deepslate', 'netherrack']) assert.ok(ids.includes(registry.itemsByName[name].id), name)
  assert.ok(new MiningMovements(hutBot('oak_door')).scafoldingBlocks.includes(registry.itemsByName.netherrack.id))
})

// A stone cliff: standing ground at y 64 for x <= 0, then a pool 6 blocks lower (water at y 58).
function cliffBot () {
  const blocks = new Map()
  const set = (x, y, z, name) => {
    const block = Block.fromProperties(name, {}, 0)
    block.position = new Vec3(x, y, z)
    blocks.set(`${x},${y},${z}`, block)
  }
  for (let x = -6; x <= 6; x++) {
    for (let z = -6; z <= 6; z++) {
      for (let y = 52; y <= (x <= 0 ? 63 : 57); y++) set(x, y, z, 'stone')
      if (x > 0) set(x, 58, z, 'water')
    }
  }
  return fakeBot(blocks, name => pos => {
    const block = Block.fromProperties(name, {}, 0)
    block.position = pos
    return block
  })
}

test('fleeing takes no drop that hurts, not even into water', () => {
  const down = movements => complete(new AStar(new Move(0, 64, 0, 0, 0), movements, new goals.GoalBlock(4, 58, 0), 2000))
  assert.strictEqual(down(noDig(new CompanionMovements(cliffBot()))).status, 'success', 'walking jumps into the pool')
  assert.notStrictEqual(down(new FleeMovements(cliffBot())).status, 'success')
})

test('fleeing never digs, pillars or bridges: each would stop the bot in front of the mob', () => {
  assert.notStrictEqual(climbOut(new FleeMovements(holeBot('stone')), 5).status, 'success')
  const flee = new FleeMovements(hutBot('oak_door'))
  assert.strictEqual(flee.allowParkour, false)
  assert.deepStrictEqual(flee.scafoldingBlocks, [])
})

// A lake 7 blocks wide and 6 deep (water y 57–62, x -3..3) between dirt banks whose top is one
// block above the water (standing at y 63). With seagrass, tall seagrass grows at x -3 at y 60–61,
// just under the surface.
function lakeBot ({ seagrass = false } = {}) {
  const blocks = new Map()
  for (let x = -8; x <= 8; x++) {
    for (let z = -6; z <= 6; z++) {
      for (let y = 55; y <= 62; y++) {
        const plant = seagrass && x === -3 && (y === 60 || y === 61)
        const name = plant ? 'tall_seagrass' : Math.abs(x) <= 3 && y >= 57 ? 'water' : 'dirt'
        const block = Block.fromProperties(name, plant ? { half: y === 60 ? 'lower' : 'upper' } : {}, 0)
        block.position = new Vec3(x, y, z)
        blocks.set(`${x},${y},${z}`, block)
      }
    }
  }
  return fakeBot(blocks, name => pos => {
    const block = Block.fromProperties(name, {}, 0)
    block.position = pos
    return block
  })
}

test('swims across a deep lake and climbs out onto a bank one block higher', () => {
  const across = movements => complete(new AStar(new Move(-6, 63, 0, 0, 0), movements, new goals.GoalBlock(6, 63, 0), 2000))
  assert.notStrictEqual(across(new Movements(lakeBot())).status, 'success', 'stock movements see no way out')
  const result = across(new CompanionMovements(lakeBot()))
  assert.strictEqual(result.status, 'success')
  assert.ok(result.path.every(node => node.toBreak.length === 0 && node.toPlace.length === 0), 'no digging or bridging')
})

test('a drop into water lands on the surface, not under it: the bot floats up', () => {
  const into = movements => movements.getNeighbors(new Move(-4, 63, 0, 0, 0)).filter(move => move.x === -3)
  assert.ok(into(new Movements(lakeBot())).some(move => move.y < 62), 'stock movements land two blocks down')
  const moves = into(new CompanionMovements(lakeBot()))
  assert.ok(moves.length > 0)
  for (const move of moves) assert.strictEqual(move.y, 62, `lands at ${move.x},${move.y},${move.z}`)
})

test('seagrass is water: a drop into it lands on the surface, not on the bottom', () => {
  const into = movements => movements.getNeighbors(new Move(-4, 63, 0, 0, 0)).filter(move => move.x === -3 && move.z === 0)
  assert.ok(into(new Movements(lakeBot({ seagrass: true }))).some(move => move.y < 61), 'stock movements fall through it')
  const moves = into(new CompanionMovements(lakeBot({ seagrass: true })))
  assert.ok(moves.length > 0)
  for (const move of moves) assert.strictEqual(move.y, 62, `lands at ${move.x},${move.y},${move.z}`)
})

test('fleeing swims only when there is no other way', () => {
  const flee = new FleeMovements(hutBot('oak_door'))
  assert.ok(flee.liquidCost > new CompanionMovements(hutBot('oak_door')).liquidCost * 5)
})

// A floor with a row of nether portal blocks across x 2 from z -6 to 6: the only way east.
function portalRowBot () {
  const blocks = new Map()
  const set = (x, y, z, name) => {
    const block = Block.fromProperties(name, {}, 0)
    block.position = new Vec3(x, y, z)
    blocks.set(`${x},${y},${z}`, block)
  }
  for (let x = -6; x <= 6; x++) {
    for (let z = -6; z <= 6; z++) set(x, 63, z, 'bedrock')
  }
  for (let z = -6; z <= 6; z++) {
    for (let y = 64; y <= 66; y++) set(2, y, z, 'nether_portal')
  }
  return fakeBot(blocks, name => pos => {
    const block = Block.fromProperties(name, {}, 0)
    block.position = pos
    return block
  })
}

test('paths go round nether portals unless told to enter them', () => {
  const movements = new CompanionMovements(portalRowBot())
  const astar = () => complete(new AStar(new Move(0, 64, 0, 0, 0), movements, new goals.GoalBlock(2, 64, 0), 2000))
  assert.notStrictEqual(astar().status, 'success')
  movements.enterPortals = true
  assert.strictEqual(astar().status, 'success')
})

// A floor of dirt, solid from y 60 up to 63, and solid dirt up to y 66 when the corridor option is on:
// then the only air is a corridor along z 0.
function fieldBot ({ corridor = false } = {}) {
  const blocks = new Map()
  for (let x = -24; x <= 24; x++) {
    for (let z = -24; z <= 24; z++) {
      const top = corridor && z !== 0 ? 66 : 63
      for (let y = 60; y <= top; y++) {
        const block = Block.fromProperties('dirt', {}, 0)
        block.position = new Vec3(x, y, z)
        blocks.set(`${x},${y},${z}`, block)
      }
    }
  }
  return fakeBot(blocks, name => pos => {
    const block = Block.fromProperties(name, {}, 0)
    block.position = pos
    return block
  })
}

const pastCreeper = movements => complete(new AStar(new Move(-16, 64, 0, 0, 0), movements, new goals.GoalBlock(16, 64, 0), 8000))
const clearOf = (path, creeper) => path.every(node => new Vec3(node.x, node.y, node.z).distanceTo(creeper.position) > AVOID_RADIUS - 1)

test('with a creeper in the way the path walks round it, out of its reach', () => {
  const creeper = { position: new Vec3(0, 64, 0) }
  assert.ok(!clearOf(pastCreeper(new CompanionMovements(fieldBot())).path, creeper), 'the straight way goes past it')
  const movements = new CompanionMovements(fieldBot())
  movements.avoid(creeper)
  const result = pastCreeper(movements)
  assert.strictEqual(result.status, 'success')
  assert.ok(clearOf(result.path, creeper))
  assert.ok(result.path.every(node => node.toBreak.length === 0), 'open ground: nothing to dig')
})

test('in a corridor it digs past the creeper', () => {
  const creeper = { position: new Vec3(0, 64, 0) }
  const movements = new MiningMovements(fieldBot({ corridor: true }))
  movements.avoid(creeper)
  const result = pastCreeper(movements)
  assert.strictEqual(result.status, 'success')
  assert.ok(clearOf(result.path, creeper))
  assert.ok(result.path.some(node => node.toBreak.length > 0), 'a tunnel round it')
})

test('with no way round at all there is still a path: the creeper may move', () => {
  const creeper = { position: new Vec3(0, 64, 0) }
  const bot = fieldBot({ corridor: true })
  const movements = new CompanionMovements(bot)
  movements.canDig = false
  movements.allow1by1towers = false
  movements.avoid(creeper)
  assert.strictEqual(pastCreeper(movements).status, 'success')
})

test('avoiding stops, and the path shortcuts come back', () => {
  const movements = new CompanionMovements(fieldBot())
  movements.avoid({ position: new Vec3(0, 64, 0) })
  assert.strictEqual(movements.exclusionAreasStep.length, 1)
  movements.avoid(null)
  assert.strictEqual(movements.exclusionAreasStep.length, 0)
})

// A dirt floor at y 63 with a strip of magma across x 0, z -magmaHalfWidth..magmaHalfWidth.
function magmaStripBot (magmaHalfWidth) {
  const blocks = new Map()
  for (let x = -12; x <= 12; x++) {
    for (let z = -12; z <= 12; z++) {
      const magma = x === 0 && Math.abs(z) <= magmaHalfWidth
      const block = Block.fromProperties(magma ? 'magma_block' : 'dirt', {}, 0)
      block.position = new Vec3(x, 63, z)
      blocks.set(`${x},63,${z}`, block)
    }
  }
  return fakeBot(blocks, name => pos => {
    const block = Block.fromProperties(name, {}, 0)
    block.position = pos
    return block
  })
}

const acrossStrip = movements => complete(new AStar(new Move(-3, 64, 0, 0, 0), movements, new goals.GoalBlock(3, 64, 0), 4000))
const onMagma = path => path.some(node => node.x === 0 && Math.abs(node.z) <= 1)

test('paths walk round a patch of magma: it burns what stands on it', () => {
  for (const movements of [new CompanionMovements(magmaStripBot(1)), new MiningMovements(magmaStripBot(1))]) {
    const result = acrossStrip(movements)
    assert.strictEqual(result.status, 'success')
    assert.ok(!onMagma(result.path), 'path steps on the magma')
  }
  const stock = complete(new AStar(new Move(-3, 64, 0, 0, 0), new Movements(magmaStripBot(1)), new goals.GoalBlock(3, 64, 0), 4000))
  assert.ok(onMagma(stock.path), 'stock movements walk straight over it')
})

test('with no way round, the path still crosses the magma', () => {
  const result = acrossStrip(new CompanionMovements(magmaStripBot(12)))
  assert.strictEqual(result.status, 'success')
})

// A corridor one block wide along x at z 0 (feet y 64, head y 65) in cobblestone, flooded with water
// for x 1..length under a ceiling: the head is under water all the way through. With `detour`, a dry
// corridor at z 2 joins it at both ends.
function floodedTunnelBot (length, { detour = false } = {}) {
  const cache = new Map()
  const nameAt = ({ x, y, z }) => {
    if (y !== 64 && y !== 65) return 'cobblestone'
    if (x < -5 || x > length + 5) return 'cobblestone'
    if (z === 0) return x >= 1 && x <= length ? 'water' : 'air'
    if (detour && (z === 2 || (z === 1 && (x === -5 || x === length + 5)))) return 'air'
    return 'cobblestone'
  }
  const bot = fakeBot(new Map(), () => null)
  bot.blockAt = pos => {
    const key = `${pos.x},${pos.y},${pos.z}`
    if (!cache.has(key)) {
      const block = Block.fromProperties(nameAt(pos), {}, 0)
      block.position = new Vec3(pos.x, pos.y, pos.z)
      cache.set(key, block)
    }
    return cache.get(key)
  }
  return bot
}

function throughTunnel (length, options, from = -3) {
  const movements = new CompanionMovements(floodedTunnelBot(length, options))
  return complete(new AStar(new Move(from, 64, 0, 0, 0), movements, new goals.GoalBlock(length + 3, 64, 0), 2000))
}

const underWater = node => node.z === 0 && node.x >= 1

test('swims a flooded tunnel no cell of which is more than K blocks from air', () => {
  const length = 2 * MAX_AIR_DISTANCE - 1 // the middle cell is K from either end
  const stock = complete(new AStar(new Move(-3, 64, 0, 0, 0), new Movements(floodedTunnelBot(length)), new goals.GoalBlock(length + 3, 64, 0), 2000))
  assert.strictEqual(stock.status, 'success')
  const result = throughTunnel(length)
  assert.strictEqual(result.status, 'success')
  assert.ok(result.path.some(underWater))
})

test('a longer flooded tunnel is no way at all: pathfinder knows nothing of breath', () => {
  const length = 2 * MAX_AIR_DISTANCE + 1
  const stock = complete(new AStar(new Move(-3, 64, 0, 0, 0), new Movements(floodedTunnelBot(length)), new goals.GoalBlock(length + 3, 64, 0), 2000))
  assert.strictEqual(stock.status, 'success', 'stock movements swim it, like the bot that drowned on Nov 20')
  assert.notStrictEqual(throughTunnel(length).status, 'success')
})

test('round a long flooded tunnel by the dry way, however much longer', () => {
  const length = 2 * MAX_AIR_DISTANCE + 1
  const result = throughTunnel(length, { detour: true })
  assert.strictEqual(result.status, 'success')
  assert.ok(!result.path.some(node => underWater(node) && node.x <= length), 'not through the water')
})

test('already deep under water, it may still swim towards air', () => {
  const length = 4 * MAX_AIR_DISTANCE
  const result = throughTunnel(length, {}, 2 * MAX_AIR_DISTANCE) // the middle: K + 1 from either end
  assert.strictEqual(result.status, 'success')
})

test('why a block may not be broken: a liquid beside it, gravel over it; an ore in plain rock may be', () => {
  const blocks = new Map()
  const set = (x, y, z, name) => {
    const block = Block.fromProperties(name, {}, 0)
    block.position = new Vec3(x, y, z)
    blocks.set(`${x},${y},${z}`, block)
    return block
  }
  for (let x = 8; x <= 16; x++) {
    for (let y = 18; y <= 24; y++) set(x, y, 0, 'stone')
  }
  const plain = set(9, 20, 0, 'coal_ore')
  const wet = set(12, 20, 0, 'coal_ore')
  set(13, 20, 0, 'water')
  const buried = set(15, 20, 0, 'iron_ore')
  set(15, 21, 0, 'gravel')
  const movements = new MiningMovements(fakeBot(blocks, name => pos => {
    const block = Block.fromProperties(name, {}, 0)
    block.position = pos
    return block
  }))
  assert.strictEqual(movements.breakRefusal(plain), null)
  assert.strictEqual(movements.breakRefusal(wet), 'water beside it')
  assert.strictEqual(movements.breakRefusal(buried), 'gravel over it')
  assert.ok(!movements.safeToBreak(wet) && !movements.safeToBreak(buried), 'the same blocks safeToBreak refuses')
})
