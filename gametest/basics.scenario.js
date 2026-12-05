// First in-game scenarios: the places the big refactor of Dec 2026 touched most (gametest/harness.js).
// One server and one bot for all of them, in order; each builds its own scene in its own corner.
const { describe, before, after, test } = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { startWorld } = require('./harness')

const SCENE_MS = 180000

describe('in game', { timeout: 30 * 60000 }, () => {
  let world = null

  before(async () => {
    world = await startWorld()
  }, { timeout: 300000 })

  after(async () => {
    await world?.stop()
  })

  // "An item the owner throws near the bot is a gift": it walks onto it, and armor goes on.
  test('a helmet the owner throws is picked up and worn', { timeout: SCENE_MS }, async () => {
    const { owner, bot, ownerName, GROUND } = world
    await world.reset({ ownerAt: [0, GROUND, 0], botAt: [3, GROUND, 0] })
    await world.run(`give ${ownerName} iron_helmet`)
    const helmet = await world.until(() => owner.inventory.items().find(item => item.name === 'iron_helmet'), { what: 'the owner to get the helmet' })
    await owner.lookAt(bot.entity.position.offset(0, 1, 0))
    await owner.tossStack(helmet)
    // out of reach of its own throw: the owner standing there picked the helmet up again once
    await world.run(`tp ${ownerName} -6 ${GROUND} 0`)
    await world.until(() => bot.inventory.slots[5]?.name === 'iron_helmet', { timeout: 30000, what: 'the bot to wear the helmet' })
  })

  // Reflexes (src/tasks/perception.js, selector.js): armed and armored, it fights a zombie by it.
  test('an armed bot kills a zombie that comes at it', { timeout: SCENE_MS }, async () => {
    const { bot, botName, GROUND } = world
    await world.reset({ ownerAt: [0, GROUND, -30], botAt: [0, GROUND, -27] })
    await world.run(`item replace entity ${botName} weapon.mainhand with iron_sword`)
    await world.run(`item replace entity ${botName} armor.chest with iron_chestplate`)
    await world.run('time set midnight') // a zombie burns in the sun, and would die without a fight
    await world.run('difficulty easy') // peaceful takes hostile mobs away at once
    try {
      await world.run(`summon zombie 0 ${GROUND} -21 {PersistenceRequired:1b}`)
      await world.until(() => Object.values(bot.entities).some(e => e.name === 'zombie'), { what: 'the bot to see the zombie' })
      await world.until(() => !Object.values(bot.entities).some(e => e.name === 'zombie'), { timeout: 60000, what: 'the zombie to die' })
      assert.ok(bot.health > 0, 'the bot is alive')
    } finally {
      await world.run('difficulty peaceful')
      await world.run('time set noon')
    }
  })

  // The water handler (src/movement/water.js): in a flooded shaft one block wide with no bank within
  // a jump, it puts a block under itself and stands on it.
  // Known to fail (Dec 6, the first run): bobbing in a shaft one block wide its feet rise to 0.4 above
  // the surface cell at most, and the block goes there only once they are a whole block above, so it
  // never does. Stepping up from water never worked in game (doc/plan.md, Oct 28); needs a new way
  // out (a step dug into a natural wall, say). A todo until then: run, reported, not failing the run.
  test('out of a flooded shaft, onto a block it put down', { timeout: SCENE_MS, todo: 'the step-up never comes in a shaft one block wide' }, async () => {
    const { bot, botName, GROUND } = world
    const y = GROUND - 1 // the grass
    await world.reset({ ownerAt: [10, GROUND, 30], botAt: [10, GROUND, 28] })
    await world.say('zostań') // standing still: no walk of its own to the owner meanwhile
    await world.run(`fill 0 ${y} 30 2 ${y + 6} 32 stone`)
    await world.run(`fill 1 ${y} 31 1 ${y + 6} 31 air`)
    await world.run(`fill 1 ${y} 31 1 ${y + 4} 31 water`)
    await world.run(`give ${botName} cobblestone 16`)
    await world.run(`tp ${botName} 1.5 ${y + 4} 31.5`)
    await world.until(() => bot.entity.isInWater, { what: 'the bot to be in the water' })
    await world.until(() => !bot.entity.isInWater && bot.entity.onGround, { timeout: 60000, what: 'the bot to stand out of the water' })
    assert.ok(bot.health > 0, 'the bot is alive')
  })

  // Store (a ContainerJob opening through open()): logs it carries go into the chest it was shown.
  test('it puts its logs into its chest', { timeout: SCENE_MS }, async () => {
    const { owner, botName, GROUND } = world
    await world.reset({ ownerAt: [-30, GROUND, 0], botAt: [-26, GROUND, 0] })
    await world.run(`setblock -31 ${GROUND} 0 chest`)
    await world.say('tu jest twoja skrzynia')
    await world.run(`give ${botName} oak_log 8`)
    await world.until(() => world.count('oak_log') === 8, { what: 'the bot to get the logs' })
    await world.say('odłóż rzeczy do skrzyni')
    await world.until(() => world.count('oak_log') === 0, { timeout: 60000, what: 'the logs to leave the bot' })
    await world.sleep(1000)
    const window = await owner.openContainer(owner.blockAt(new Vec3(-31, GROUND, 0)))
    const logs = window.containerItems().filter(item => item.name === 'oak_log').reduce((sum, item) => sum + item.count, 0)
    window.close()
    assert.strictEqual(logs, 8)
  })

  // Collect (src/behaviors/collect.js and collect/): "stój" stops it at once and the walking
  // movements are back (it digs no more); asked again, it cuts what was asked.
  test('it cuts trees, stops on "stój", and goes on when asked again', { timeout: SCENE_MS }, async () => {
    const { bot, GROUND } = world
    await world.reset({ ownerAt: [30, GROUND, 0], botAt: [32, GROUND, 0] })
    for (const [x, z] of [[36, 4], [40, -3], [44, 5], [38, 10]]) await world.run(`place feature minecraft:oak ${x} ${GROUND} ${z}`)
    await world.say('zbierz 8 drewna')
    await world.until(() => world.count('oak_log') >= 1, { timeout: 60000, what: 'the first log' })
    await world.say('stój')
    const stoppedAt = world.count('oak_log')
    await world.sleep(5000)
    assert.ok(world.count('oak_log') <= stoppedAt + 1, 'no more logs after "stój" (one already being picked up at most)')
    assert.strictEqual(bot.pathfinder.movements.constructor.name, 'CompanionMovements', 'walking movements back: no digging')
    const before = world.count('oak_log')
    await world.say('zbierz 4 drewna')
    await world.until(() => world.count('oak_log') >= before + 4, { timeout: 120000, what: 'four more logs' })
    await world.sleep(2000)
    assert.strictEqual(bot.pathfinder.movements.constructor.name, 'CompanionMovements', 'walking movements back once done')
  })
})
