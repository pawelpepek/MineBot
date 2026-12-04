const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { attachDigLog } = require('../src/logging/digLog')

test('why a dig failed is logged, once a minute per block and reason', async () => {
  const bot = { entity: { position: new Vec3(1, 64, 1) }, heldItem: { name: 'stone_pickaxe' }, dig: async () => { throw new Error('Block not in view') } }
  attachDigLog(bot)
  const lines = []
  const log = console.log
  console.log = line => lines.push(line)
  try {
    const block = { name: 'coal_ore', position: new Vec3(5, 60, 5) }
    for (let i = 0; i < 3; i++) await assert.rejects(bot.dig(block), /Block not in view/)
  } finally {
    console.log = log
  }
  assert.deepStrictEqual(lines, ['Dig of coal_ore at (5, 60, 5) failed: Block not in view (bot at (1, 64, 1), holding stone_pickaxe)'])
})

test('a dig started while another runs is logged with who started it', async () => {
  const finishes = []
  const bot = { entity: { position: new Vec3(0, 64, 0) }, heldItem: null, dig: () => new Promise(resolve => finishes.push(resolve)) }
  attachDigLog(bot)
  const lines = []
  const log = console.log
  console.log = line => lines.push(line)
  try {
    const first = bot.dig({ name: 'stone', position: new Vec3(1, 64, 0) })
    const second = bot.dig({ name: 'stone', position: new Vec3(2, 64, 0) })
    for (const finish of finishes) finish()
    await Promise.all([first, second])
  } finally {
    console.log = log
  }
  assert.match(lines[0], /^Dig of stone at \(2, 64, 0\) failed: started while 1 other dig\(s\) ran, from /)
})
