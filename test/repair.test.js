const test = require('node:test')
const assert = require('node:assert')
const { ACTIONS } = require('../src/actions')
const { parseCommand } = require('../src/commands/chatParser')
const { repairUnits, repairLevels, pickaxeToRepair, TOO_EXPENSIVE } = require('../src/items/repair')

const pickaxe = (name, used, repairCost = 0, maxDurability = 250) => ({ name, durabilityUsed: used, maxDurability, repairCost })

test('the anvil is shown, forgotten, and mends the pickaxe on request', () => {
  assert.deepStrictEqual(parseCommand('Tu masz kowadło.'), { action: ACTIONS.SET_ANVIL, params: {} })
  assert.deepStrictEqual(parseCommand('to jest kowadło'), { action: ACTIONS.SET_ANVIL, params: {} })
  assert.deepStrictEqual(parseCommand('kowadło jest tutaj'), { action: ACTIONS.SET_ANVIL, params: {} })
  assert.deepStrictEqual(parseCommand('Zapomnij kowadło.'), { action: ACTIONS.SET_ANVIL, params: { clear: true } })
  assert.deepStrictEqual(parseCommand('Napraw kilof.'), { action: ACTIONS.REPAIR_PICKAXE, params: {} })
  assert.deepStrictEqual(parseCommand('napraw swój kilof na kowadle'), { action: ACTIONS.REPAIR_PICKAXE, params: {} })
})

test('a question about an anvil does not set it', () => {
  assert.notStrictEqual(parseCommand('Gdzie tu jest kowadło?')?.action, ACTIONS.SET_ANVIL)
  assert.notStrictEqual(parseCommand('masz kowadło?')?.action, ACTIONS.SET_ANVIL)
})

test('a pickaxe is mended with as many ingots as it needs, at most four', () => {
  assert.strictEqual(repairUnits(pickaxe('iron_pickaxe', 62)), 1)
  assert.strictEqual(repairUnits(pickaxe('iron_pickaxe', 130)), 3)
  assert.strictEqual(repairUnits(pickaxe('iron_pickaxe', 240)), 4)
})

test('the levels asked grow with every repair, and a much repaired pickaxe is too expensive', () => {
  assert.strictEqual(repairLevels(pickaxe('iron_pickaxe', 240)), 4)
  assert.strictEqual(repairLevels(pickaxe('iron_pickaxe', 240, 7)), 11)
  assert.ok(repairLevels(pickaxe('iron_pickaxe', 240, 63)) >= TOO_EXPENSIVE)
})

test('only a half worn iron or golden pickaxe goes to the anvil, the most worn first', () => {
  assert.strictEqual(pickaxeToRepair([pickaxe('iron_pickaxe', 100)]), null, 'not half worn yet')
  assert.strictEqual(pickaxeToRepair([pickaxe('diamond_pickaxe', 1500, 0, 1561)]), null, 'diamonds stay for the player')
  const worn = pickaxe('iron_pickaxe', 230)
  assert.strictEqual(pickaxeToRepair([pickaxe('iron_pickaxe', 130), worn, { name: 'stone' }]), worn)
  assert.strictEqual(pickaxeToRepair([pickaxe('iron_pickaxe', 10)], { minWear: 0 })?.durabilityUsed, 10, 'asked, any wear')
  assert.strictEqual(pickaxeToRepair([pickaxe('iron_pickaxe', 0)], { minWear: 0 }), null, 'an unworn one needs nothing')
})
