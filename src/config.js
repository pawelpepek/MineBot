const fs = require('fs')
const path = require('path')

const CONFIG_PATH = path.join(__dirname, '..', 'config.json')

const DEFAULTS = {
  server: { port: 25565, version: '1.21.11' },
  bot: { username: 'MineBot' }
}

function loadConfig (configPath = CONFIG_PATH) {
  if (!fs.existsSync(configPath)) {
    throw new Error(`Missing ${path.basename(configPath)} - copy config.example.json and fill in the server address.`)
  }

  const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'))
  const config = {
    server: { ...DEFAULTS.server, ...raw.server },
    bot: { ...DEFAULTS.bot, ...raw.bot },
    owner: raw.owner,
    players: raw.players || []
  }

  if (!config.server.host) {
    throw new Error('config.json: server.host is required.')
  }

  return config
}

module.exports = { loadConfig }
