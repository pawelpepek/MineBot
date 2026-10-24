const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
const { SetSpawnPoint } = require('../src/behaviors/setSpawnPoint')

function fakeBot ({ ownerVisible }) {
  const bot = new EventEmitter()
  Object.assign(bot, {
    username: 'MineBot',
    entity: { position: new Vec3(10.7, 64, -3.2) },
    players: ownerVisible ? { Owner: { entity: { position: new Vec3(-5.5, 70, 8.9) } } } : {},
    sent: [],
    chat (message) {
      this.sent.push(message)
      if (message.startsWith('/spawnpoint')) {
        setImmediate(() => this.emit('messagestr', 'Set spawn point to -6, 70, 8 [0.0] in minecraft:overworld for MineBot'))
      }
    }
  })
  return bot
}

test('sets the spawn point where the owner stands and confirms it', async () => {
  const bot = fakeBot({ ownerVisible: true })
  const said = []
  const behavior = new SetSpawnPoint({ bot, owner: 'Owner', say: key => said.push(key) })
  behavior.start()
  assert.deepStrictEqual(bot.sent, ['/spawnpoint MineBot -6 70 8'])
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepStrictEqual(said, ['spawnSetHere'])
  assert.ok(behavior.done)
})

test('uses the bot\'s own position when the owner is out of sight', () => {
  const bot = fakeBot({ ownerVisible: false })
  new SetSpawnPoint({ bot, owner: 'Owner', say () {} }).start()
  assert.deepStrictEqual(bot.sent, ['/spawnpoint MineBot 10 64 -4'])
})
