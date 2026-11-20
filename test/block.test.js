const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { Block, MAX_BLOCK_MS } = require('../src/behaviors/block')

function fakeBot ({ offHand = null, items = [] } = {}) {
  const calls = []
  const bot = {
    entity: { position: new Vec3(0, 64, 0) },
    inventory: { slots: { 45: offHand }, items: () => items },
    getEquipmentDestSlot: () => 45,
    usingHeldItem: false,
    pathfinder: { setGoal: goal => calls.push(['goal', goal]) },
    lookAt: () => Promise.resolve(),
    async equip (item, destination) {
      calls.push(['equip', item.name, destination])
      bot.inventory.slots[45] = item
    },
    activateItem (offHand) {
      calls.push(['raise', offHand])
      bot.usingHeldItem = true
    },
    deactivateItem () {
      calls.push(['lower'])
      bot.usingHeldItem = false
    }
  }
  return { bot, calls }
}

const creeper = () => ({ id: 8, name: 'creeper', isValid: true, position: new Vec3(5, 64, 0) })

test('a carried shield goes into the off-hand, then up; down again when it stops', async () => {
  const { bot, calls } = fakeBot({ offHand: { name: 'torch' }, items: [{ name: 'shield' }] })
  const block = new Block({ bot }, creeper())
  block.start()
  await new Promise(setImmediate)
  assert.deepStrictEqual(calls, [['goal', null], ['equip', 'shield', 'off-hand'], ['raise', true]])
  block.stop()
  assert.deepStrictEqual(calls.at(-1), ['lower'])
})

test('a shield lowered by a hand change goes up again; done when the creeper is gone or time is up', () => {
  const { bot, calls } = fakeBot({ offHand: { name: 'shield' } })
  const target = creeper()
  const block = new Block({ bot }, target)
  block.start()
  bot.usingHeldItem = false
  block.update()
  assert.deepStrictEqual(calls.filter(call => call[0] === 'raise').length, 2)

  target.isValid = false // blown up
  block.update()
  assert.ok(block.done)
  assert.ok(!block.timedOut)

  const waiting = new Block({ bot }, creeper())
  waiting.start()
  waiting.startedAt -= MAX_BLOCK_MS + 1
  waiting.update()
  assert.ok(waiting.done && waiting.timedOut)
})

test('without a shield there is nothing to do', () => {
  const { bot } = fakeBot()
  const block = new Block({ bot }, creeper())
  block.start()
  assert.ok(block.done)
})
