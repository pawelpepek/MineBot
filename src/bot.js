const mineflayer = require('mineflayer')
const messages = require('./messages')

function createBot (config) {
  const bot = mineflayer.createBot({
    host: config.server.host,
    port: config.server.port,
    version: config.server.version,
    username: config.bot.username,
    auth: 'offline'
  })

  bot.once('spawn', () => {
    console.log(`Spawned on ${config.server.host}:${config.server.port} (${bot.version}) at ${bot.entity.position}`)
    bot.chat(messages.greeting)
  })

  bot.on('messagestr', (message, position) => {
    if (position !== 'game_info') console.log(`[chat] ${message}`)
  })

  bot.on('kicked', reason => console.log('Kicked:', typeof reason === 'string' ? reason : JSON.stringify(reason)))
  bot.on('error', err => console.log('Error:', err.message))
  bot.on('end', reason => console.log('Disconnected:', reason))

  return bot
}

module.exports = { createBot }
