const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Vec3 } = require('vec3')
const { pickLoot, isProtected, facing, compassName, turned, legTarget, leastExplored, describeLoot, DIRECTIONS } = require('../src/items/loot')
const { LootMemory } = require('../src/memory/lootMemory')
const { LootChests } = require('../src/behaviors/lootChests')
const { parseCommand } = require('../src/commands/chatParser')
const { describeActivity } = require('../src/tasks/status')
const { ACTIONS } = require('../src/actions')

const OVERWORLD = 'overworld' // as botDimension() names it; places and the memory keep it so
const noGear = { worn: { head: null, torso: null, legs: null, feet: null }, weapon: 0, hasBow: false }

test('treasure is taken, plain stuff left', () => {
  const items = [
    { slot: 0, name: 'diamond', count: 2 },
    { slot: 1, name: 'bread', count: 3 },
    { slot: 2, name: 'rotten_flesh', count: 5 },
    { slot: 3, name: 'enchanted_book', count: 1 },
    { slot: 4, name: 'iron_ingot', count: 4 },
    { slot: 5, name: 'music_disc_cat', count: 1 },
    { slot: 6, name: 'golden_apple', count: 1 },
    { slot: 7, name: 'wheat', count: 9 }
  ]
  assert.deepStrictEqual(pickLoot(items, noGear).map(p => p.name), ['diamond', 'enchanted_book', 'iron_ingot', 'music_disc_cat', 'golden_apple'])
  assert.ok(pickLoot(items, noGear).every(p => !p.forBot))
})

test('better armor and weapons are the bot\'s; worse ones are left unless enchanted', () => {
  const gear = { worn: { head: null, torso: { name: 'iron_chestplate' }, legs: null, feet: null }, weapon: 3, hasBow: true }
  const picks = pickLoot([
    { slot: 0, name: 'iron_helmet', count: 1 }, // nothing on the head: an upgrade
    { slot: 1, name: 'golden_chestplate', count: 1 }, // worse than iron
    { slot: 2, name: 'golden_chestplate', count: 1, enchanted: true }, // worse, but enchanted: the player's
    { slot: 3, name: 'stone_sword', count: 1 }, // worse than its iron sword
    { slot: 4, name: 'diamond_sword', count: 1 }, // better
    { slot: 5, name: 'arrow', count: 12 } // for its bow
  ], gear)
  assert.deepStrictEqual(picks.map(p => [p.slot, p.forBot]), [[0, true], [2, false], [4, true], [5, true]])
})

test('of two upgrades for one slot only the better one is the bot\'s', () => {
  const picks = pickLoot([
    { slot: 0, name: 'chainmail_helmet', count: 1 },
    { slot: 1, name: 'diamond_helmet', count: 1 }
  ], noGear)
  // the diamond one is the bot's; the chainmail one isn't treasure, so it stays
  assert.deepStrictEqual(picks.map(p => [p.name, p.forBot]), [['diamond_helmet', true]])
})

test('a bow it lacks is taken with the arrows beside it, whatever their order', () => {
  const picks = pickLoot([{ slot: 0, name: 'arrow', count: 8 }, { slot: 1, name: 'bow', count: 1 }], noGear)
  assert.deepStrictEqual(picks.map(p => [p.name, p.forBot]), [['arrow', true], ['bow', true]])
})

test('chests by a home or its own chest are protected, the mine and far ones are not', () => {
  const places = [
    { name: 'home', position: new Vec3(0, 64, 0), dimension: OVERWORLD },
    { name: 'home2', position: new Vec3(1000, 64, 0), dimension: OVERWORLD },
    { name: 'chest', position: new Vec3(0, 64, 500), dimension: OVERWORLD },
    { name: 'mine', position: new Vec3(-500, 40, 0), dimension: OVERWORLD }
  ]
  assert.strictEqual(isProtected(new Vec3(30, 60, 30), OVERWORLD, places), true)
  assert.strictEqual(isProtected(new Vec3(1040, 64, 0), OVERWORLD, places), true)
  assert.strictEqual(isProtected(new Vec3(10, 64, 520), OVERWORLD, places), true)
  assert.strictEqual(isProtected(new Vec3(-500, 30, 0), OVERWORLD, places), false)
  assert.strictEqual(isProtected(new Vec3(200, 64, 0), OVERWORLD, places), false)
  assert.strictEqual(isProtected(new Vec3(10, 64, 10), 'the_nether', places), false)
})

test('directions: yaw, compass names, turns, legs', () => {
  const north = facing(0)
  assert.ok(Math.abs(north.x) < 1e-9 && Math.abs(north.z + 1) < 1e-9)
  assert.strictEqual(compassName(north), 'północ')
  assert.strictEqual(compassName(facing(-Math.PI / 2)), 'wschód') // yaw grows to the west
  assert.strictEqual(compassName(facing(Math.PI / 2)), 'zachód')
  assert.strictEqual(compassName({ x: 0.7, z: 0.7 }), 'południowy wschód')
  assert.strictEqual(compassName(turned(north, 1)), 'północny wschód')
  assert.strictEqual(compassName(turned(north, -1)), 'północny zachód')
  assert.deepStrictEqual(legTarget({ x: 10, y: 64.5, z: 10 }, north, 2, 96), { x: 10, y: 64, z: -182 })
})

test('out of the player\'s sight it goes the way least searched', () => {
  const origin = { x: 0, y: 64, z: 0 }
  assert.deepStrictEqual(leastExplored(origin, [], 4, 96), DIRECTIONS[0])
  // north and the north-east already searched: not there
  const areas = [{ x: 0, z: -96 }, { x: 0, z: -192 }, { x: 68, z: -68 }, { x: 136, z: -136 }]
  const way = leastExplored(origin, areas, 4, 96)
  assert.notStrictEqual(compassName(way), 'północ')
  assert.notStrictEqual(compassName(way), 'północny wschód')
})

test('what was taken, in a line', () => {
  const names = { diamond: 'Diament', name_tag: 'Znacznik' }
  assert.strictEqual(describeLoot({ name_tag: 1, diamond: 3 }, n => names[n]), '3× Diament, Znacznik')
  assert.strictEqual(describeLoot({ music_disc_cat: 1 }), 'music disc cat')
  assert.strictEqual(describeLoot({}), '')
})

test('the memory of chests survives a restart', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loot-')), 'loot.json')
  const memory = new LootMemory(file)
  memory.addChest(new Vec3(10.5, 40, -3.2), OVERWORLD)
  memory.addArea({ x: 100.4, z: -7 }, OVERWORLD)
  const again = new LootMemory(file)
  assert.strictEqual(again.looted({ x: 10, y: 40, z: -4 }, OVERWORLD), true)
  assert.strictEqual(again.looted({ x: 10, y: 40, z: -4 }, 'the_nether'), false)
  assert.deepStrictEqual(again.areasIn(OVERWORLD).map(({ x, z }) => [x, z]), [[100, -7]])
})

test('commands for a trip after chests', () => {
  for (const text of ['Poszukaj skrzyń', 'idź szukać skarbów', 'przeszukaj skrzynie w okolicy', 'znajdź skrzynie ze skarbami', 'przynieś łup', 'idź na wyprawę po skarby']) {
    assert.strictEqual(parseCommand(text)?.action, ACTIONS.LOOT_CHESTS, text)
  }
  assert.strictEqual(parseCommand('poszukaj w skrzyni kości'), null)
  assert.strictEqual(parseCommand('weź 12 węgla ze skrzyni').action, ACTIONS.TAKE_FROM_CHEST)
  assert.strictEqual(parseCommand('znajdź łupkowe złoże złota').action, ACTIONS.COLLECT)
  assert.strictEqual(parseCommand('szukaj diamentów').action, ACTIONS.COLLECT)
})

test('"co robisz?" on a trip', () => {
  const task = { action: ACTIONS.LOOT_CHESTS, params: {}, loot: { chests: 3, returning: null } }
  assert.strictEqual(describeActivity({ kind: 'TASK', task }), 'Szukam skrzyń ze skarbami, przeszukałem już 3 skrzynie.')
  task.loot.returning = 'dusk'
  assert.strictEqual(describeActivity({ kind: 'TASK', task }), 'Wracam z wyprawy po skarby.')
})

// A flat world with chests at the given spots, holding the given items. The pathfinder walks anywhere
// within `reach` of the start; the owner stands at the start, looking north, seen from 64 blocks.
function fakeWorld ({ chests = [], timeOfDay = 1000, reach = Infinity, spawners = [] } = {}) {
  const tooFar = goal => Math.hypot(goal.x ?? 0, goal.z ?? 0) > reach
  const registry = {
    blocksByName: { chest: { id: 1 }, barrel: { id: 2 }, spawner: { id: 3 }, stone_pressure_plate: { id: 4 }, tripwire: { id: 5 } },
    itemsByName: {}
  }
  const inventory = { slotsArr: [], items: () => inventory.slotsArr.filter(Boolean), slots: [] }
  const entity = { position: new Vec3(0, 64, 0) }
  const ownerEntityObj = { position: new Vec3(0, 64, 0), yaw: 0, height: 1.8 }
  const chestAt = pos => chests.find(c => c.position.equals(new Vec3(pos.x, pos.y, pos.z).floored()))
  const tossed = []
  const opened = []
  const bot = {
    entity,
    registry,
    inventory,
    entities: {},
    players: { Owner: { get entity () { return ownerEntityObj.position.distanceTo(entity.position) <= 64 ? ownerEntityObj : null } } },
    game: { dimension: `minecraft:${OVERWORLD}` },
    time: { timeOfDay },
    getEquipmentDestSlot: () => 99,
    blockAt: pos => {
      const chest = chestAt(pos)
      if (chest) return { name: chest.name ?? 'chest', position: chest.position, boundingBox: 'block', getProperties: () => ({ type: 'single' }) }
      return { name: 'air', position: new Vec3(pos.x, pos.y, pos.z), boundingBox: 'empty' }
    },
    findBlocks: ({ maxDistance }) => chests.filter(c => c.position.distanceTo(entity.position) <= maxDistance).map(c => c.position),
    findBlock: ({ point }) => spawners.find(s => s.distanceTo(point) <= 8) ? { name: 'spawner' } : null,
    pathfinder: {
      movements: {},
      setMovements (m) { this.movements = m },
      * getPathFromTo (movements, start, goal) {
        yield { result: tooFar(goal) ? { status: 'noPath', path: [], time: 0, visitedNodes: 0 } : { status: 'success', path: [goal], time: 0, visitedNodes: 1 } }
      },
      async goto (goal) {
        if (tooFar(goal)) throw new Error('No path')
        entity.position = new Vec3(goal.x ?? entity.position.x, goal.y ?? entity.position.y, goal.z ?? entity.position.z)
      },
      setGoal () {}
    },
    async openContainer (block) {
      const chest = chestAt(block.position)
      opened.push(chest.position)
      const slots = chest.items.map((item, slot) => ({ ...item, slot }))
      return {
        slots,
        containerItems: () => slots.filter(Boolean),
        emptySlotCount: () => 36 - inventory.items().length,
        close () {}
      }
    },
    async clickWindow (slot) {
      // the window opened last; the stack moves into the pack whole
      const window = bot.lastWindow
      const item = window.slots[slot]
      window.slots[slot] = null
      inventory.slotsArr.push({ name: item.name, count: item.count })
    },
    async lookAt () {},
    async tossStack (item) {
      tossed.push(item.name)
      inventory.slotsArr = inventory.slotsArr.filter(i => i !== item)
    },
    async equip () {}
  }
  const open = bot.openContainer
  bot.openContainer = async block => (bot.lastWindow = await open(block))
  return { bot, tossed, opened }
}

function runTrip (bot, { places = [], memory = new LootMemory(null), task = { action: ACTIONS.LOOT_CHESTS, params: {} } } = {}) {
  const said = []
  const placeList = { all: () => places }
  const ctx = { bot, owner: 'Owner', places: placeList, lootMemory: memory, movements: {}, say: (key, ...args) => said.push([key, ...args]) }
  const behavior = new LootChests(ctx, task)
  behavior.start()
  return new Promise(resolve => {
    const check = setInterval(() => {
      if (!behavior.done) return
      clearInterval(check)
      resolve({ said, task, memory })
    }, 5)
  })
}

test('a trip: loots the chests in reach, walks on, comes back and hands over the loot', async () => {
  const { bot, tossed, opened } = fakeWorld({
    reach: 60, // no leg gets anywhere: back after looking around once
    chests: [
      { position: new Vec3(20, 40, 5), items: [{ name: 'diamond', count: 2 }, { name: 'bread', count: 4 }] },
      { position: new Vec3(-30, 64, 10), items: [{ name: 'iron_helmet', count: 1 }, { name: 'wheat', count: 3 }] }
    ]
  })
  const { said, task, memory } = await runTrip(bot)
  assert.strictEqual(opened.length, 2)
  assert.deepStrictEqual(said[0], ['lootSettingOff', 'północ'])
  assert.ok(said.some(([key, , what]) => key === 'lootTaken' && what === '2× diamond'))
  assert.deepStrictEqual(task.loot.taken, { diamond: 2 })
  assert.deepStrictEqual(task.loot.kept, { iron_helmet: 1 }) // a helmet over a bare head: its own
  assert.deepStrictEqual(tossed, ['diamond']) // only the player's share
  assert.strictEqual(task.loot.returning, 'blocked')
  assert.ok(said.some(([key, why, what]) => key === 'lootReturning' && why === 'blocked' && what === '2× diamond, iron helmet'))
  assert.ok(memory.looted(new Vec3(20, 40, 5), OVERWORLD) && memory.looted(new Vec3(-30, 64, 10), OVERWORLD))
  assert.ok(bot.inventory.items().some(i => i.name === 'iron_helmet'))
})

test('a chest by home, one already looted and one by a spawner (unarmed) are left alone', async () => {
  const { bot, opened, tossed } = fakeWorld({
    reach: 60,
    chests: [
      { position: new Vec3(10, 64, 0), items: [{ name: 'diamond', count: 64 }] }, // the player's, at home
      { position: new Vec3(-50, 64, -45), items: [{ name: 'emerald', count: 1 }] }, // looked into before
      { position: new Vec3(40, 30, 40), items: [{ name: 'gold_ingot', count: 3 }] } // a dungeon's
    ],
    spawners: [new Vec3(42, 30, 40)]
  })
  const memory = new LootMemory(null)
  memory.addChest(new Vec3(-50, 64, -45), OVERWORLD)
  const { said, task } = await runTrip(bot, { memory, places: [{ name: 'home', position: new Vec3(0, 64, 0), dimension: OVERWORLD }] })
  assert.deepStrictEqual(opened, [])
  assert.deepStrictEqual(tossed, [])
  assert.ok(said.some(([key, , what]) => key === 'lootReturning' && what === ''))
  assert.deepStrictEqual(task.loot.skipped, ['40,30,40'])
})

test('at dusk it doesn\'t set off', async () => {
  const { bot, opened } = fakeWorld({ timeOfDay: 12500, chests: [{ position: new Vec3(5, 64, 5), items: [{ name: 'diamond', count: 1 }] }] })
  const { said, task } = await runTrip(bot)
  assert.deepStrictEqual(said, [['tooDarkToLoot']])
  assert.strictEqual(task.loot, undefined)
  assert.deepStrictEqual(opened, [])
})

test('the legs go on the way the player looks until the trip is long enough', async () => {
  const { bot } = fakeWorld()
  const { said, task } = await runTrip(bot)
  assert.strictEqual(task.loot.leg, 4)
  assert.strictEqual(task.loot.returning, 'far')
  assert.deepStrictEqual(said.at(-1), ['lootReturning', 'far', ''])
  // north: every leg end further north, then back along them to the start
  assert.deepStrictEqual(bot.entity.position.floored(), new Vec3(0, 64, 0))
})
