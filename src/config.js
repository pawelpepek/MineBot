const fs = require('fs')
const path = require('path')
const { hasTopology, topologyErrors, applyTopology } = require('./net/topology')

const CONFIG_PATH = path.join(__dirname, '..', 'config.json')

const DEFAULTS = {
  // path: the server folder npm run play starts it from (roles.server), as written by scripts/setup-server.ps1
  server: { port: 25565, version: '1.21.11', path: 'C:\\MinecraftServer' },
  bot: { username: 'MineBot' },
  // Also read by voice/voice_service.py — keep the defaults in sync.
  voice: {
    enabled: true,
    remote: false, // bot side: the voice service runs on another PC (the player's) → listen on the LAN
    botHost: '127.0.0.1', // voice side: where the bot runs
    token: null, // shared secret, required when remote
    port: 8765,
    mode: 'always',
    pushToTalkKey: 'mouse', // 'mouse' (either side button), 'mouse4', 'mouse5' or a keyboard key
    vadThreshold: 0.0015,
    recognizeOn: 'here', // voice side: 'here' or 'bot' (send audio to the bot's PC, see recognizer_service.py)
    whisperModel: 'large-v3-turbo',
    whisperDevice: 'auto', // 'auto' (GPU if CUDA libraries are installed), 'cuda' or 'cpu'
    tts: 'piper', // reply voice: 'piper' (piperVoice) or 'wilga' (wilgaVoice: dorota, marta, zosia, nela, tomasz, kuba, jerzy)
    piperVoice: 'pl_PL-gosia-medium',
    wilgaVoice: 'dorota',
    inputDevice: null,
    headphones: false // voice side: the mic can't hear the bot, so keep listening while it talks
  },
  decision: {
    engine: 'basal', // 'basal' (with the rules as fallback) or 'rules'
    basalUrl: 'http://127.0.0.1:8000',
    basalModel: 'Remek/basal-omni-pico',
    threshold: 0.6, // below this Basal confidence the rules decide
    shadowSituations: true, // ask Basal about game situations too and log its answer next to the rules' (logs/situations.jsonl)
    startBasal: true // without "roles": npm run play starts basal-serve when basal/.venv exists
  }
}

// config.json as written, or the config `npm run play` passes to the processes it starts
// (MINEBOT_CONFIG), which may come from another PC's config.json.
function readRawConfig (configPath = CONFIG_PATH) {
  if (configPath === CONFIG_PATH && process.env.MINEBOT_CONFIG) return JSON.parse(process.env.MINEBOT_CONFIG)
  if (!fs.existsSync(configPath)) {
    throw new Error(`Missing ${path.basename(configPath)} - copy config.example.json and fill in the server address.`)
  }
  return JSON.parse(fs.readFileSync(configPath, 'utf8'))
}

function loadConfig (configPath = CONFIG_PATH) {
  let raw = readRawConfig(configPath)
  // With "machines" and "roles" the addresses of the server, Basal and the voice link follow from the roles.
  if (hasTopology(raw)) {
    const errors = topologyErrors(raw)
    if (errors.length) throw new Error(`config.json: ${errors.join('; ')}`)
    raw = applyTopology(raw)
  }

  const config = {
    server: { ...DEFAULTS.server, ...raw.server },
    bot: { ...DEFAULTS.bot, ...raw.bot },
    voice: { ...DEFAULTS.voice, ...raw.voice },
    decision: { ...DEFAULTS.decision, ...raw.decision },
    llm: raw.llm || null,
    owner: raw.owner,
    players: raw.players || []
  }

  if (!config.server.host) {
    throw new Error('config.json: server.host is required.')
  }

  return config
}

module.exports = { loadConfig, readRawConfig, DEFAULTS }
