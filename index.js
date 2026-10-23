const { loadConfig } = require('./src/config')
const { createBot } = require('./src/bot')

const RECONNECT_MIN_MS = 5000
const RECONNECT_MAX_MS = 60000

const config = loadConfig()
if (!config.owner) console.log('Warning: config.json has no "owner" - the bot will ignore all commands.')

let bot = null
let shuttingDown = false
let reconnectDelay = RECONNECT_MIN_MS

function connect () {
  bot = createBot(config)
  bot.once('spawn', () => { reconnectDelay = RECONNECT_MIN_MS })
  bot.once('end', () => {
    if (shuttingDown) return
    console.log(`Reconnecting in ${reconnectDelay / 1000} s`)
    setTimeout(connect, reconnectDelay)
    reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_MS)
  })
}

function shutdown () {
  shuttingDown = true
  bot.quit()
  setTimeout(() => process.exit(0), 500)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

connect()
