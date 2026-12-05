const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { attachGiftPickup } = require('../src/items/pickups')

function giftBot () {
  const bot = new EventEmitter()
  bot.entity = { position: new Vec3(0, 64, 0) }
  bot.players = { Owner: { entity: { position: new Vec3(3, 64, 0) } } }
  const gifts = []
  attachGiftPickup(bot, { owner: 'Owner', onGift: item => gifts.push(item.id) })
  return { bot, gifts }
}

// An item just thrown by a player is over their head: 1–2 blocks up, right above them.
const thrown = (id, x, z = 0) => ({ id, position: new Vec3(x, 65.5, z) })

test('an item the owner throws near the bot is picked up, once', () => {
  const { bot, gifts } = giftBot()
  bot.emit('itemDrop', thrown(1, 3))
  bot.emit('itemDrop', thrown(1, 3)) // emitted again on every metadata update
  assert.deepStrictEqual(gifts, [1])
})

test('not a gift: thrown far off, lying on the ground, or with the owner out of sight', () => {
  const { bot, gifts } = giftBot()
  bot.players.Owner.entity.position = new Vec3(12, 64, 0)
  bot.emit('itemDrop', thrown(2, 12))
  bot.players.Owner.entity.position = new Vec3(3, 64, 0)
  bot.emit('itemDrop', { id: 3, position: new Vec3(3, 64, 0) })
  bot.players.Owner = {}
  bot.emit('itemDrop', thrown(4, 3))
  assert.deepStrictEqual(gifts, [])
})

test('an item gone and its id used again counts anew', () => {
  const { bot, gifts } = giftBot()
  bot.emit('itemDrop', thrown(5, 3))
  bot.emit('entityGone', { id: 5 })
  bot.emit('itemDrop', thrown(5, 3))
  assert.deepStrictEqual(gifts, [5, 5])
})
