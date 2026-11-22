const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { findHoles } = require('../src/holes')
const { HomeGround, NO_DIG_RADIUS } = require('../src/homeGround')
const { canPlaceFrom, takeNext, fillerCount } = require('../src/behaviors/fillHoles')
const { parseCommand } = require('../src/commands/chatParser')
const { ACTIONS } = require('../src/actions')

const HOME = new Vec3(0, 64, 0) // the player stood here: the ground is stone up to y 63
const SKY = 80

// Stone up to y 63, air above; `dug` cells are air, `put` cells hold the named block. Sky light 15
// down an open column of air, 0 under cover — enough for findHoles.
function world ({ dug = [], put = {} } = {}) {
  const air = new Set(dug.map(([x, y, z]) => `${x},${y},${z}`))
  const nameAt = (x, y, z) => put[`${x},${y},${z}`] ?? (y > 63 || air.has(`${x},${y},${z}`) ? 'air' : 'stone')
  const empty = name => name === 'air' || name.endsWith('torch') || name.endsWith('rail')
  return position => {
    const { x, y, z } = position
    const name = nameAt(x, y, z)
    let skyLight = 0
    if (empty(name)) {
      skyLight = 15
      for (let up = y + 1; up <= SKY; up++) if (!empty(nameAt(x, up, z))) { skyLight = 0; break }
    }
    return { name, boundingBox: empty(name) ? 'empty' : 'block', skyLight }
  }
}

// The way the bot digs down to ore: a staircase east from (5, 63, 0), two blocks high and the
// block above the head on each step down.
function staircase (steps, from = 5) {
  const cells = []
  for (let i = 0; i < steps; i++) {
    const x = from + i
    const feet = 63 - i
    for (const y of [feet, feet + 1, feet + 2]) if (y <= 63) cells.push([x, y, 0])
  }
  return cells
}

const keys = cells => new Set(cells.map(c => `${c.x},${c.y},${c.z}`))
const find = (w, options = {}) => findHoles(w, HOME, { bottom: 40, ...options })

test('a staircase the bot dug by the house is filled, every block of it, lowest first', () => {
  const dug = staircase(7)
  const found = find(world({ dug }))
  assert.strictEqual(found.cells.length, dug.length)
  assert.deepStrictEqual(keys(found.cells), new Set(dug.map(c => c.join(','))))
  assert.strictEqual(found.cells[0].y, 57)
  assert.ok(found.cells.every((cell, i) => i === 0 || found.cells[i - 1].y <= cell.y))
})

test('only under the house: 12 blocks sideways and 16 down; a deeper staircase is plugged', () => {
  // in game the whole no-dig ground (24 sideways, down to bedrock) was 1118 blocks and took the bot
  // to y -54 among skeletons and creepers (Nov 22)
  const shaft = [] // 1 wide, straight down from (3, 63, 0) to y 20, open at the top
  for (let y = 20; y <= 63; y++) shaft.push([3, y, 0])
  const far = staircase(4, 14) // its mouth 14 blocks from home
  const found = find(world({ dug: [...shaft, ...far] }), { bottom: -64 })
  assert.strictEqual(found.cells.length, 16, 'y 48 to 63 of the shaft')
  assert.strictEqual(found.cells[0].y, 48)
  assert.ok(found.cells.every(cell => cell.x === 3))
})

test('its torches go too; a valley, open ground beside the house, does not', () => {
  const valley = []
  for (let x = -10; x <= -5; x++) for (let z = -3; z <= 3; z++) valley.push([x, 63, z])
  const dug = [...staircase(4), ...valley]
  const found = find(world({ dug, put: { '6,62,0': 'wall_torch' } }))
  assert.deepStrictEqual(keys(found.cells), new Set(staircase(4).map(c => c.join(','))))
})

test("a sealed cave is left: no way in; a player's cellar is left: planks or a ladder", () => {
  const cave = []
  for (let x = 2; x <= 4; x++) for (let y = 50; y <= 52; y++) cave.push([x, y, 2])
  assert.deepStrictEqual(find(world({ dug: cave })), { cells: [], caves: 0, cellars: 0, sealed: 1 })

  // a 3×3 room at y 58-59 under the house, a ladder shaft up to the floor
  const cellar = []
  for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) for (const y of [58, 59]) cellar.push([x, y, z])
  for (let y = 60; y <= 63; y++) cellar.push([0, y, 0])
  const walled = { '2,58,0': 'oak_planks' }
  assert.strictEqual(find(world({ dug: cellar, put: walled })).cellars, 1)
  const laddered = { '0,64,0': 'oak_trapdoor' } // the shaft opens into the house through a trapdoor
  const result = find(world({ dug: cellar, put: laddered }))
  assert.strictEqual(result.cellars, 1)
  assert.strictEqual(result.cells.length, 0)
})

test('a cave too big to fill is left and counted', () => {
  const cave = []
  for (let x = 2; x <= 12; x++) for (let z = -5; z <= 5; z++) for (let y = 50; y <= 55; y++) cave.push([x, y, z])
  for (let y = 56; y <= 63; y++) cave.push([2, y, 0]) // open to the surface
  const found = find(world({ dug: cave }), { maxHole: 300 })
  assert.strictEqual(found.caves, 1)
  assert.strictEqual(found.cells.length, 0)
})

test('the house foundation beside the mouth of a staircase does not make it a cellar', () => {
  const found = find(world({ dug: staircase(6), put: { '4,63,0': 'oak_planks', '4,62,0': 'cobblestone' } }))
  assert.strictEqual(found.cells.length, staircase(6).length)
})

test('home ground: round any home, at any depth; not by a mine, not in another dimension', () => {
  const bot = { game: { dimension: 'minecraft:overworld' } }
  const spots = [
    { name: 'home2', position: new Vec3(100, 70, 100), dimension: 'overworld' },
    { name: 'home', position: new Vec3(0, 64, 0), dimension: 'the_nether' },
    { name: 'mine', position: new Vec3(110, 64, 100), dimension: 'overworld' }
  ]
  const places = { all: () => spots }
  const ground = new HomeGround(bot, places)
  assert.ok(ground.protects(new Vec3(100 - NO_DIG_RADIUS, -50, 100)))
  assert.ok(!ground.protects(new Vec3(100 - NO_DIG_RADIUS - 1, 64, 100)))
  assert.ok(!ground.protects(new Vec3(105, 40, 100)), 'by the mine')
  assert.ok(!ground.protects(new Vec3(0, 60, 0)), 'that home is in the Nether')
})

test('it fills from above the cell, within reach, never standing in it', () => {
  const cell = new Vec3(0, 60, 0)
  assert.ok(canPlaceFrom(new Vec3(1, 61, 0), cell), 'one step up')
  assert.ok(canPlaceFrom(new Vec3(0, 62, 0), cell), 'right above, its feet over the next cell up')
  assert.ok(!canPlaceFrom(new Vec3(0, 61, 0), cell), 'its feet on the cell: it would stand in its own block')
  assert.ok(!canPlaceFrom(new Vec3(0, 60, 0), cell))
  assert.ok(!canPlaceFrom(new Vec3(1, 59, 0), cell), 'below it')
  assert.ok(!canPlaceFrom(new Vec3(5, 61, 0), cell), 'out of reach')
})

test('the lowest cell first, the nearest of those', () => {
  const cells = [new Vec3(9, 50, 0), new Vec3(1, 52, 0), new Vec3(2, 50, 0)]
  assert.deepStrictEqual(takeNext(cells, new Vec3(0, 60, 0)), new Vec3(2, 50, 0))
  assert.deepStrictEqual(takeNext(cells, new Vec3(0, 60, 0)), new Vec3(9, 50, 0))
  assert.strictEqual(cells.length, 1)
})

test('it fills with cobblestone and dirt, keeping a few for pillaring', () => {
  const bot = { inventory: { items: () => [{ name: 'cobblestone', count: 30 }, { name: 'dirt', count: 5 }, { name: 'oak_planks', count: 64 }] } }
  assert.strictEqual(fillerCount(bot), 31)
})

test('"zasyp dziury pod domem" and the like', () => {
  assert.deepStrictEqual(parseCommand('Zasyp dziury pod domem.'), { action: ACTIONS.FILL_HOLES, params: {} })
  assert.deepStrictEqual(parseCommand('zakop tunele przy drugim domu'), { action: ACTIONS.FILL_HOLES, params: { home: 2 } })
  assert.deepStrictEqual(parseCommand('załataj dziury'), { action: ACTIONS.FILL_HOLES, params: {} })
  assert.strictEqual(parseCommand('wykop dziurę')?.action, ACTIONS.COLLECT)
  assert.strictEqual(parseCommand('nie zasypuj dziur'), null)
})
