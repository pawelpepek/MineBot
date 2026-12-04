const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { RangedFallback, STUCK_MS, LOST_SIGHT_MS } = require('../src/behaviors/rangedFallback')
const { Attack } = require('../src/behaviors/attack')
const { rangedWeapon, isLoaded, shootOnce, bowPitch } = require('../src/items/archery')

const item = (name, extra = {}) => ({ name, count: 1, ...extra })
const loadedCrossbow = () => item('crossbow', {
  componentMap: new Map([['charged_projectiles', { type: 'charged_projectiles', data: { projectiles: [item('arrow')] } }]])
})

// A bot as far as shooting goes: what it holds, what it does with it, and the order.
function archer (items = [item('bow'), item('arrow', { count: 16 })]) {
  const bot = new EventEmitter()
  Object.assign(bot, {
    entity: { position: new Vec3(0, 64, 0), eyeHeight: 1.62 },
    inventory: { items: () => items, slots: [] },
    getEquipmentDestSlot: () => 45,
    heldItem: null,
    log: [],
    async equip (it) { this.heldItem = it; this.log.push(`equip ${it.name}`) },
    async look () { this.log.push('look') },
    activateItem () { this.log.push('activate') },
    deactivateItem () { this.log.push('deactivate') }
  })
  return bot
}

// Runs a shot with setTimeout mocked: the draws and loads take no real time.
async function quickly (t, shot) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const shooting = { settled: false, result: null }
  shot().then(value => Object.assign(shooting, { settled: true, result: value }))
  for (let i = 0; i < 100 && !shooting.settled; i++) {
    await new Promise(resolve => setImmediate(resolve))
    t.mock.timers.tick(100)
  }
  t.mock.timers.reset()
  assert.ok(shooting.settled, 'the shot finished')
  return shooting.result
}

const skeleton = () => ({ id: 3, name: 'skeleton', type: 'hostile', isValid: true, position: new Vec3(10, 68, 0), height: 1.99 })

// A clock the test moves, and hooks that record what the fight was told to do.
function fallback ({ canShoot = true, inSight = true, bot = archer() } = {}) {
  let time = 0
  const calls = []
  const said = []
  const sight = { canShoot, inSight }
  const target = skeleton()
  const ranged = new RangedFallback({ bot, say: (key, ...args) => said.push([key, ...args]) }, target, {
    canShoot: () => sight.canShoot,
    inSight: () => sight.inSight,
    holdStill: () => calls.push('holdStill'),
    toMelee: () => calls.push('toMelee')
  }, () => time)
  ranged.volley = async () => {} // the shooting itself is tested below, on its own
  return { ranged, calls, said, sight, target, bot, advance: ms => { time += ms } }
}

test('a mob it gets no closer to for a while is shot at instead', () => {
  const { ranged, calls, said, advance } = fallback()
  ranged.update(10)
  advance(STUCK_MS - 250)
  ranged.update(9.5) // a little closer is not getting there
  assert.deepStrictEqual(calls, [])
  advance(250)
  ranged.update(9.8)
  assert.deepStrictEqual(calls, ['holdStill'])
  assert.strictEqual(ranged.shooting, true)
  assert.deepStrictEqual(said, [['shootingInstead', 'łuku']])
})

test('while it gets closer it keeps walking, and a mob within reach is hit, not shot', () => {
  const { ranged, calls, advance } = fallback()
  for (const distance of [14, 12.5, 11, 9.5, 8, 6.5, 5]) {
    advance(1000)
    ranged.update(distance)
  }
  for (let i = 0; i < 5; i++) {
    advance(1000)
    ranged.update(3) // in reach: pvp swings, standing still is fine
  }
  assert.deepStrictEqual(calls, [])
})

test('without a bow, arrows or sight of the mob it goes on trying to walk there', () => {
  const { ranged, calls, sight, advance } = fallback({ canShoot: false })
  ranged.update(10)
  advance(STUCK_MS * 3)
  ranged.update(10)
  assert.deepStrictEqual(calls, [])
  sight.canShoot = true // it came into view
  ranged.update(10)
  assert.deepStrictEqual(calls, ['holdStill'])
})

test('back to the sword when the mob comes down to it, and bow again only after another wait', () => {
  const { ranged, calls, said, advance } = fallback()
  ranged.update(10)
  advance(STUCK_MS)
  ranged.update(10)
  ranged.update(3)
  assert.deepStrictEqual(calls, ['holdStill', 'toMelee'])
  assert.strictEqual(ranged.shooting, false)
  ranged.update(6) // back up on its ledge
  advance(STUCK_MS - 250)
  ranged.update(6)
  assert.deepStrictEqual(calls, ['holdStill', 'toMelee'], 'not at once: it gets a chance to walk up')
  advance(250)
  ranged.update(6)
  assert.deepStrictEqual(calls, ['holdStill', 'toMelee', 'holdStill'])
  assert.strictEqual(said.length, 1, 'said once a fight')
})

test('a mob out of sight for a moment is still shot at; gone for longer, it is chased again', () => {
  const { ranged, calls, sight, advance } = fallback()
  ranged.update(10)
  advance(STUCK_MS)
  ranged.update(10)
  sight.inSight = false
  ranged.update(10)
  advance(LOST_SIGHT_MS - 250)
  ranged.update(10)
  sight.inSight = true
  ranged.update(10)
  sight.inSight = false
  ranged.update(10)
  advance(LOST_SIGHT_MS - 250)
  ranged.update(10)
  assert.deepStrictEqual(calls, ['holdStill'], 'seen again in between: the wait starts over')
  advance(250)
  ranged.update(10)
  assert.deepStrictEqual(calls, ['holdStill', 'toMelee'])
})

test('stopping lets go of the bow at once', () => {
  const { ranged, bot, advance } = fallback()
  ranged.update(10)
  advance(STUCK_MS)
  ranged.update(10)
  ranged.stop()
  assert.strictEqual(ranged.shooting, false)
  assert.deepStrictEqual(bot.log, ['deactivate'])
  ranged.stop()
  assert.deepStrictEqual(bot.log, ['deactivate'], 'once')
})

test('out of arrows mid-fight: after the mob on foot again', async () => {
  const bot = archer([item('bow')])
  const calls = []
  const ranged = new RangedFallback({ bot, say () {} }, skeleton(), {
    canShoot: () => true, inSight: () => true, holdStill: () => calls.push('holdStill'), toMelee: () => calls.push('toMelee')
  })
  ranged.shooting = true
  await ranged.volley()
  assert.deepStrictEqual(calls, ['toMelee'])
  assert.strictEqual(ranged.shooting, false)
})

test('the weapon: a loaded crossbow first, then a bow, then a crossbow — the last two with arrows', () => {
  assert.strictEqual(rangedWeapon(archer([item('bow'), item('crossbow'), item('arrow')])).name, 'bow')
  assert.strictEqual(rangedWeapon(archer([item('crossbow'), item('spectral_arrow')])).name, 'crossbow')
  assert.strictEqual(rangedWeapon(archer([item('bow'), item('crossbow')])), null, 'no arrows')
  assert.strictEqual(rangedWeapon(archer([item('arrow'), item('iron_sword')])), null, 'nothing to shoot with')
  const loaded = loadedCrossbow()
  assert.strictEqual(rangedWeapon(archer([item('bow'), item('arrow'), loaded])), loaded)
  assert.strictEqual(rangedWeapon(archer([loaded])), loaded, 'loaded: no arrows needed for this shot')
  assert.strictEqual(isLoaded(item('crossbow')), false)
  assert.strictEqual(isLoaded(item('crossbow', { componentMap: new Map() })), false)
})

test('a bow is drawn, aimed and released', async t => {
  const bot = archer()
  assert.strictEqual(await quickly(t, () => shootOnce(bot, skeleton(), bot.inventory.items()[0])), true)
  assert.deepStrictEqual(bot.log, ['equip bow', 'activate', 'look', 'deactivate'])
})

test('an empty crossbow is loaded, then aimed and fired; a loaded one is fired at once', async t => {
  const empty = archer([item('crossbow'), item('arrow')])
  assert.strictEqual(await quickly(t, () => shootOnce(empty, skeleton(), empty.inventory.items()[0])), true)
  assert.deepStrictEqual(empty.log, ['equip crossbow', 'look', 'activate', 'deactivate', 'look', 'activate', 'deactivate'])

  const loaded = archer([loadedCrossbow()])
  await quickly(t, () => shootOnce(loaded, skeleton(), loaded.inventory.items()[0]))
  assert.deepStrictEqual(loaded.log, ['equip crossbow', 'look', 'activate', 'deactivate'])
})

test('a shot stopped while drawing touches nothing more', async t => {
  const bot = archer()
  let stopped = false
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const shot = shootOnce(bot, skeleton(), bot.inventory.items()[0], () => stopped)
  await new Promise(resolve => setImmediate(resolve))
  stopped = true
  t.mock.timers.tick(1200)
  assert.strictEqual(await shot, false)
  assert.deepStrictEqual(bot.log, ['equip bow', 'activate'])
})

test('a crossbow arrow flies a little faster: aimed a little lower', () => {
  assert.ok(bowPitch(30, 0, 3.15) < bowPitch(30, 0, 3))
})

// The fight itself: pvp's chase let go of while shooting, taken up again after.
function fightBot () {
  const bot = archer()
  Object.assign(bot, {
    world: { raycast: () => null }, // nothing in the way
    pathfinder: { setGoal (goal) { bot.goal = goal } },
    pvp: {
      target: undefined,
      attacks: 0,
      attack (target) { this.target = target; this.attacks++ },
      forceStop () {
        if (this.target === undefined) return
        this.target = undefined
        bot.emit('stoppedAttacking')
      }
    }
  })
  return bot
}

test('in a fight: stuck below a skeleton on a ledge, it shoots; when the skeleton jumps down, the sword', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const bot = fightBot()
  const target = skeleton()
  const attack = new Attack({ bot, say () {} }, target)
  attack.ranged.volley = async () => {}
  attack.start()
  assert.strictEqual(bot.pvp.target, target)
  attack.update()
  t.mock.timers.tick(STUCK_MS)
  attack.update()
  assert.strictEqual(bot.pvp.target, undefined, 'the chase let go of')
  assert.strictEqual(attack.done, false, 'the fight goes on')
  target.position = new Vec3(2, 64, 0)
  attack.update()
  assert.strictEqual(bot.pvp.target, target)
  assert.strictEqual(bot.pvp.attacks, 2)
  attack.stop()
})

test('animals are hunted on foot, never shot at', () => {
  const bot = fightBot()
  const cow = { id: 4, name: 'cow', type: 'animal', isValid: true, position: new Vec3(10, 64, 0) }
  assert.strictEqual(new Attack({ bot, say () {} }, cow).ranged, null)
})
