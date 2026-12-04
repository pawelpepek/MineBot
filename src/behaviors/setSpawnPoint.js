const { ownerEntity } = require('../world/world')
const { waitForMessage } = require('../chat')
const { Job } = require('./job')

const REPLY_TIMEOUT_MS = 2000

// Sets the bot's respawn point where the owner stands (or where the bot stands if the owner
// is out of sight) with /spawnpoint — no bed needed, and it doesn't break with the bed. Needs op.
class SetSpawnPoint extends Job {
  async run () {
    const { bot, owner, say } = this.ctx
    const where = (ownerEntity(bot, owner) ?? bot.entity).position.floored()
    const confirmed = waitForMessage(bot, /Set spawn point/i, REPLY_TIMEOUT_MS)
    bot.chat(`/spawnpoint ${bot.username} ${where.x} ${where.y} ${where.z}`)
    const ok = await confirmed
    say(ok ? 'spawnSetHere' : 'cantSetSpawn')
    if (!ok) console.log('/spawnpoint got no confirmation - is the bot op?')
  }
}

module.exports = { SetSpawnPoint }
