const fs = require('fs')
const path = require('path')

const CONFIG_PATH = path.join(__dirname, '..', 'config.json')

const DEFAULTS = {
  server: { port: 25565, version: '1.21.11' },
  bot: { username: 'MineBot' },
  // Also read by voice/voice_service.py — keep the defaults in sync.
  voice: {
    enabled: true,
    remote: false, // bot side: the voice service runs on another PC (the player's) → listen on the LAN
    botHost: '127.0.0.1', // voice side: where the bot runs
    token: null, // shared secret, required when remote
    port: 8765,
    mode: 'always',
    pushToTalkKey: 'v',
    vadThreshold: 0.0015,
    recognizeOn: 'here', // voice side: 'here' or 'bot' (send audio to the bot's PC, see recognizer_service.py)
    whisperModel: 'small',
    whisperDevice: 'auto', // 'auto' (GPU if CUDA libraries are installed), 'cuda' or 'cpu'
    piperVoice: 'pl_PL-gosia-medium',
    inputDevice: null,
    headphones: false // voice side: the mic can't hear the bot, so keep listening while it talks
  },
  decision: {
    engine: 'basal', // 'basal' (with the rules as fallback) or 'rules'
    basalUrl: 'http://127.0.0.1:8000',
    basalModel: 'Remek/basal-omni-pico',
    threshold: 0.6, // below this Basal confidence the rules decide
    startBasal: true // npm run play starts basal-serve when basal/.venv exists
  }
}

function loadConfig (configPath = CONFIG_PATH) {
  if (!fs.existsSync(configPath)) {
    throw new Error(`Missing ${path.basename(configPath)} - copy config.example.json and fill in the server address.`)
  }

  const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'))
  const config = {
    server: { ...DEFAULTS.server, ...raw.server },
    bot: { ...DEFAULTS.bot, ...raw.bot },
    voice: { ...DEFAULTS.voice, ...raw.voice },
    decision: { ...DEFAULTS.decision, ...raw.decision },
    owner: raw.owner,
    players: raw.players || []
  }

  if (!config.server.host) {
    throw new Error('config.json: server.host is required.')
  }

  return config
}

module.exports = { loadConfig }
