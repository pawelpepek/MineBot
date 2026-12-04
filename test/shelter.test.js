const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { Shelter, enclosedSpace, passable } = require('../src/world/shelter')

// A 5×5 house (inside x, z 1..3, y 64..65) on a stone floor, walls and roof of planks, a door at
// (2, 64, 0) and (2, 65, 0). Everything else is air above ground (y >= 64), stone below.
function house ({ doorOpen = false, hole = null } = {}) {
  const blocks = new Map()
  for (let x = 0; x <= 4; x++) {
    for (let z = 0; z <= 4; z++) {
      for (let y = 64; y <= 66; y++) {
        const wall = x === 0 || x === 4 || z === 0 || z === 4 || y === 66
        if (wall) blocks.set(`${x},${y},${z}`, { name: 'oak_planks', boundingBox: 'block' })
      }
    }
  }
  for (const y of [64, 65]) {
    blocks.set(`2,${y},0`, { name: 'oak_door', boundingBox: 'block', getProperties: () => ({ open: doorOpen }) })
  }
  if (hole) blocks.delete(hole)
  return position => {
    const cell = position.floored() // as mineflayer's bot.blockAt: a plain { x, y, z } crashed the bot
    const block = blocks.get(`${cell.x},${cell.y},${cell.z}`)
    if (block) return block
    return cell.y < 64 ? { name: 'stone', boundingBox: 'block' } : { name: 'air', boundingBox: 'empty' }
  }
}

const inside = [new Vec3(2, 64, 2), new Vec3(2, 65, 2)]
const isOpen = blockAt => cell => passable(blockAt(cell))

test('a house with its door shut is a closed room', () => {
  const room = enclosedSpace(isOpen(house()), inside)
  assert.ok(room)
  assert.strictEqual(room.size, 18) // 3 × 3 × 2
  assert.ok(room.has('1,64,1'))
  assert.ok(!room.has('2,64,-1'), 'in front of the door is outside')
})

test('an open door or a hole in the wall opens the room', () => {
  assert.strictEqual(enclosedSpace(isOpen(house({ doorOpen: true })), inside), null)
  assert.strictEqual(enclosedSpace(isOpen(house({ hole: '4,65,2' })), inside), null)
})

test('an unloaded block counts as a way out', () => {
  const blockAt = house()
  assert.strictEqual(enclosedSpace(cell => cell.x === 1 && cell.z === 1 ? null : passable(blockAt(cell)), inside), null)
})

test('a carpet or a slab under the feet does not shut the bot in the floor', () => {
  // the bot stands on a carpet at (2, 64, 2): its feet cell is the carpet
  const blockAt = house()
  const carpeted = cell => cell.x === 2 && cell.y === 64 && cell.z === 2 ? { name: 'white_carpet', boundingBox: 'block' } : blockAt(cell)
  const room = enclosedSpace(isOpen(carpeted), inside)
  assert.ok(room)
  assert.ok(room.has('1,64,1'))
})

test('ladders, open trapdoors and water let mobs through; closed trapdoors and glass panes do not', () => {
  assert.strictEqual(passable({ name: 'ladder', boundingBox: 'block' }), true)
  assert.strictEqual(passable({ name: 'water', boundingBox: 'empty' }), true)
  assert.strictEqual(passable({ name: 'oak_trapdoor', boundingBox: 'block', getProperties: () => ({ open: true }) }), true)
  assert.strictEqual(passable({ name: 'oak_trapdoor', boundingBox: 'block', getProperties: () => ({ open: false }) }), false)
  assert.strictEqual(passable({ name: 'glass_pane', boundingBox: 'block' }), false)
  assert.strictEqual(passable(null), null)
})

function shelterAt (position, { doorOpen = false, home = new Vec3(2, 64, 2), dimension = 'overworld' } = {}) {
  const blockAt = house({ doorOpen })
  const bot = {
    entity: { position },
    game: { dimension: 'minecraft:overworld' },
    blockAt
  }
  const places = { all: () => [{ name: 'home', position: home, dimension }] }
  let time = 0
  const shelter = new Shelter({ bot, places }, () => time)
  return { bot, shelter, advance: ms => { time += ms } }
}

const mob = (x, y, z) => ({ position: new Vec3(x, y, z) })

test('shut in at home, a mob outside is shut out and one inside is not', () => {
  const { shelter } = shelterAt(new Vec3(2.5, 64, 2.5))
  assert.ok(shelter.shutOut(mob(2.5, 64, -1.5)), 'at the door outside')
  assert.ok(shelter.shutOut(mob(6.5, 64, 2.5)), 'behind the wall')
  assert.ok(!shelter.shutOut(mob(1.5, 64, 3.5)), 'in the house')
  assert.ok(shelter.inside(mob(1.5, 64, 1.5)))
})

test('with the door open, or away from home, nothing is shut out', () => {
  assert.ok(!shelterAt(new Vec3(2.5, 64, 2.5), { doorOpen: true }).shelter.shutOut(mob(6.5, 64, 2.5)))
  assert.ok(!shelterAt(new Vec3(2.5, 64, 2.5), { home: new Vec3(200, 64, 2) }).shelter.shutOut(mob(6.5, 64, 2.5)))
  assert.ok(!shelterAt(new Vec3(2.5, 64, 2.5), { dimension: 'the_nether' }).shelter.shutOut(mob(6.5, 64, 2.5)))
})

test('the bot walking out of the house is no longer shut in', () => {
  const { bot, shelter } = shelterAt(new Vec3(2.5, 64, 2.5))
  assert.ok(shelter.shutOut(mob(6.5, 64, 2.5)))
  bot.entity.position = new Vec3(2.5, 64, -2.5) // out through the door, at once
  assert.ok(!shelter.shutOut(mob(6.5, 64, 2.5)))
})
