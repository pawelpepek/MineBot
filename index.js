const { loadConfig } = require('./src/config')
const { createBot } = require('./src/bot')

const config = loadConfig()
const bot = createBot(config)

function shutdown () {
  bot.quit()
  setTimeout(() => process.exit(0), 500)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
