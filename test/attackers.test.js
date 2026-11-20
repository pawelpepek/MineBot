const test = require('node:test')
const assert = require('node:assert')
const { Vec3 } = require('vec3')
const { Attackers, MEMORY_MS, RADIUS } = require('../src/tasks/attackers')

function setup () {
  let time = 0
  const bot = { entity: { position: new Vec3(0, 64, 0) }, entities: {} }
  const mob = (id, name, x) => {
    bot.entities[id] = { id, name, type: 'hostile', isValid: true, position: new Vec3(x, 64, 0) }
    return bot.entities[id]
  }
  return { bot, mob, attackers: new Attackers(() => time), advance: ms => { time += ms } }
}

test('the nearest mob that hurt the bot lately', () => {
  const { bot, mob, attackers } = setup()
  const far = mob(1, 'skeleton', 14)
  const near = mob(2, 'stray', 10)
  mob(3, 'skeleton', 5) // never hit the bot
  assert.strictEqual(attackers.nearest(bot), null)
  attackers.noteHurt(bot, bot.entity, far)
  assert.strictEqual(attackers.nearest(bot), far)
  attackers.noteHurt(bot, bot.entity, near)
  assert.strictEqual(attackers.nearest(bot), near)
})

test('forgotten some time after its last hit, once dead, or out of range', () => {
  const { bot, mob, attackers, advance } = setup()
  const skeleton = mob(1, 'skeleton', 12)
  attackers.noteHurt(bot, bot.entity, skeleton)
  advance(MEMORY_MS - 1000)
  attackers.noteHurt(bot, bot.entity, skeleton) // hit again: remembered from now
  advance(MEMORY_MS - 1000)
  assert.strictEqual(attackers.nearest(bot), skeleton)
  advance(1001)
  assert.strictEqual(attackers.nearest(bot), null)

  attackers.noteHurt(bot, bot.entity, skeleton)
  skeleton.position = new Vec3(RADIUS + 1, 64, 0) // further than the bot runs from it
  assert.strictEqual(attackers.nearest(bot), null)
  skeleton.position = new Vec3(12, 64, 0)
  assert.strictEqual(attackers.nearest(bot), skeleton, 'still remembered when it comes back')
  skeleton.isValid = false
  assert.strictEqual(attackers.nearest(bot), null)
})

test('only hostile mobs hurting the bot itself count', () => {
  const { bot, mob, attackers } = setup()
  const skeleton = mob(1, 'skeleton', 12)
  const piglin = mob(2, 'zombified_piglin', 6) // neutral: fighting it brings the whole group
  attackers.noteHurt(bot, { id: 5 }, skeleton) // someone else was shot
  attackers.noteHurt(bot, bot.entity, piglin)
  attackers.noteHurt(bot, bot.entity, null) // fall damage, lava
  assert.strictEqual(attackers.nearest(bot), null)
  attackers.reset()
  attackers.noteHurt(bot, bot.entity, skeleton)
  attackers.reset() // died
  assert.strictEqual(attackers.nearest(bot), null)
})
