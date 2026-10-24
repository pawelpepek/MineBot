const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { Follow } = require('../src/behaviors/follow')

function fakeBot () {
  const bot = new EventEmitter()
  Object.assign(bot, {
    entity: { position: new Vec3(0, 64, 0) },
    players: {},
    game: { dimension: 'minecraft:overworld' },
    pathfinder: { setGoal () {} },
    chat () {}
  })
  return bot
}

const settle = () => new Promise(resolve => setImmediate(resolve))

// Runs one locate round, as if LOCATE_EVERY_MS had passed since the last one.
async function locateAgain (follow) {
  follow.lastLocate = 0
  follow.update()
  await settle()
}

test('an owner who logged off is reported once, not on every locate', async () => {
  const bot = fakeBot()
  const said = []
  const follow = new Follow({ bot, owner: 'Owner', say: key => said.push(key) })

  follow.start()
  await settle()
  await locateAgain(follow)
  await locateAgain(follow)
  assert.deepStrictEqual(said, ['cantSeeYou'])
})

test('losing the owner again after seeing them is reported again', async () => {
  const bot = fakeBot()
  const said = []
  const follow = new Follow({ bot, owner: 'Owner', say: key => said.push(key) })

  follow.start()
  await settle()
  bot.players.Owner = { entity: { id: 1, position: new Vec3(2, 64, 0) } }
  follow.update()
  delete bot.players.Owner
  follow.update()
  await settle()
  assert.deepStrictEqual(said, ['cantSeeYou', 'cantSeeYou'])
})
