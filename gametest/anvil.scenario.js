// The anvil (src/behaviors/repairPickaxe.js): shown with "tu masz kowadło", it mends a worn iron
// pickaxe there with ingots it takes from the chest under the smelter's iron chest.
const { describe, before, after, test } = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { startWorld } = require('./harness')

describe('in game', { timeout: 15 * 60000 }, () => {
  let world = null

  before(async () => {
    world = await startWorld()
  }, { timeout: 300000 })

  after(async () => {
    await world?.stop()
  })

  test('a worn pickaxe is mended on the anvil with ingots from under the smelter', { timeout: 180000 }, async () => {
    const { owner, bot, botName, GROUND } = world
    const z = 60
    await world.reset({ ownerAt: [0, GROUND, z], botAt: [3, GROUND, z] })
    await world.run(`fill -4 ${GROUND} ${z - 4} 6 ${GROUND + 4} ${z + 6} air`)
    // the smelter's iron chest up on a pillar, and the ingot chest at the pillar's foot
    await world.run(`fill 0 ${GROUND} ${z + 4} 0 ${GROUND + 2} ${z + 4} stone`)
    await world.run(`setblock 0 ${GROUND + 3} ${z + 4} chest`)
    await world.run(`setblock 1 ${GROUND} ${z + 4} chest{Items:[{Slot:0b,id:"minecraft:iron_ingot",count:12}]}`)
    await world.run(`setblock 4 ${GROUND} ${z - 2} anvil`)

    await world.run(`tp ${world.ownerName} 0 ${GROUND} ${z + 2}`)
    await world.sleep(1000)
    await owner.lookAt(new Vec3(0.5, GROUND + 3.5, z + 4.5), true)
    await world.sleep(500)
    await world.say('to skrzynia na żelazo')
    await world.run(`tp ${world.ownerName} 4 ${GROUND} ${z - 3}`)
    await world.sleep(1000)
    await world.say('tu masz kowadło')
    await world.say('zostań')

    await world.run(`item replace entity ${botName} hotbar.0 with iron_pickaxe[damage=200]`)
    await world.run(`xp add ${botName} 10 levels`)
    await world.until(() => bot.inventory.items().some(item => item.name === 'iron_pickaxe') && bot.experience.level >= 10,
      { what: 'the bot to get the pickaxe and the levels' })

    await world.say('napraw kilof')
    const pickaxe = () => bot.inventory.items().find(item => item.name === 'iron_pickaxe')
    await world.until(() => pickaxe()?.durabilityUsed === 0, { timeout: 90000, what: 'the pickaxe to be mended' })
    await world.sleep(1000)
    assert.strictEqual(bot.experience.level, 6, 'four levels for four ingots')
    assert.strictEqual(world.count('iron_ingot'), 0, 'it took only the four ingots it needed')
    await world.run(`tp ${world.ownerName} 2 ${GROUND} ${z + 2}`) // within reach of the ingot chest
    await world.sleep(1000)
    const window = await owner.openContainer(owner.blockAt(new Vec3(1, GROUND, z + 4)))
    const left = window.containerItems().filter(item => item.name === 'iron_ingot').reduce((sum, item) => sum + item.count, 0)
    window.close()
    assert.strictEqual(left, 8)
  })
})
