// What the MineBot panel (scripts/panel.js) shows and may change in config.json. Pure, so it can be tested.
const { DEFAULTS } = require('../src/config')
const { servicesFor, topologyErrors, hasTopology } = require('../src/net/topology')

// One row per service, in start order: the server first (the bot needs it), the voice service last.
// `role` is the config.json "roles" entry that says which PC runs it; `optional` roles can be off (null).
const SERVICES = [
  { service: 'server', role: 'server', label: 'Serwer Minecraft', optional: true },
  { service: 'basal', role: 'basal', label: 'Basal', optional: true },
  { service: 'llm', role: 'llm', label: 'LLM (Ollama)', optional: true },
  { service: 'bot', role: 'bot', label: 'Bot', optional: false },
  { service: 'recognizer', role: 'whisper', label: 'Whisper', optional: true },
  { service: 'voice', role: 'microphone', label: 'Mikrofon i głośniki', optional: true }
]

// The machine that runs `service`, or null: its role is off, or it isn't a process of its own
// (Whisper inside the voice service when it shares the microphone's PC).
function machineOf (raw, service) {
  return Object.keys(raw.machines).find(id => servicesFor(raw, id).includes(service)) || null
}

// Without "machines"/"roles" (one PC) the panel works as if everything ran on this PC; the roles are
// written to config.json the first time they are changed.
function withTopology (raw, hostname) {
  if (hasTopology(raw)) return { raw, assumed: false }
  const voice = raw.voice?.enabled !== false
  return {
    raw: {
      ...raw,
      machines: { local: { name: 'Ten komputer', host: hostname } },
      roles: {
        server: null,
        bot: 'local',
        microphone: voice ? 'local' : null,
        whisper: voice ? 'local' : null,
        basal: raw.decision?.engine === 'rules' ? null : 'local',
        llm: raw.llm ? 'local' : null
      }
    },
    assumed: true
  }
}

// The reply voices (voice.tts), and Wilga's Polish voices: keep in step with voice/common.py.
const TTS_ENGINES = ['piper', 'wilga']
const WILGA_VOICES = ['dorota', 'marta', 'zosia', 'nela', 'tomasz', 'kuba', 'jerzy']
const DEVICE = /^[^\x00-\x1f]{1,200}$/ // eslint-disable-line no-control-regex
const MODEL = /^[\w.\-/:]{1,200}$/

// Each setting the panel may change: its place in config.json and a check of the new value.
const SETTINGS = {
  'voice.inputDevice': value => value === null || (typeof value === 'string' && DEVICE.test(value)),
  'voice.mode': value => ['always', 'push-to-talk'].includes(value),
  'voice.pushToTalkKey': value => typeof value === 'string' && /^[\w]{1,20}$/.test(value),
  'voice.vadThreshold': value => typeof value === 'number' && value > 0 && value < 1,
  'voice.headphones': value => typeof value === 'boolean',
  'voice.whisperModel': value => typeof value === 'string' && MODEL.test(value),
  'voice.tts': value => TTS_ENGINES.includes(value),
  'voice.piperVoice': value => typeof value === 'string' && /^[\w.-]{1,100}$/.test(value),
  'voice.wilgaVoice': value => WILGA_VOICES.includes(value),
  'decision.basalModel': value => typeof value === 'string' && MODEL.test(value),
  'llm.model': value => typeof value === 'string' && MODEL.test(value)
}

// raw with `changes` ({ 'voice.mode': 'always', 'roles.llm': 'pc2', ... }) applied, or an Error.
function applyChanges (raw, changes) {
  const next = structuredClone(raw)
  for (const [key, value] of Object.entries(changes)) {
    const [section, name, ...rest] = key.split('.')
    if (rest.length) throw new Error(`${key} can't be changed here`)
    if (section === 'roles') {
      const row = SERVICES.find(entry => entry.role === name)
      if (!row) throw new Error(`${name} is not a role`)
      if (value === null ? !row.optional : !Object.hasOwn(next.machines, value)) throw new Error(`roles.${name} can't be ${value}`)
      next.roles[name] = value
    } else {
      const check = SETTINGS[key]
      if (!check) throw new Error(`${key} can't be changed here`)
      if (!check(value)) throw new Error(`${key} can't be ${JSON.stringify(value)}`)
      next[section] = { ...next[section], [name]: value }
    }
  }
  const errors = topologyErrors(next)
  if (errors.length) throw new Error(errors.join('; '))
  return next
}

// The settings the panel edits, with the defaults filled in.
function settingsOf (raw) {
  const voice = { ...DEFAULTS.voice, ...raw.voice }
  const decision = { ...DEFAULTS.decision, ...raw.decision }
  const values = {}
  for (const key of Object.keys(SETTINGS)) {
    const [section, name] = key.split('.')
    values[key] = section === 'voice' ? voice[name] : section === 'decision' ? decision[name] : raw[section]?.[name] ?? null
  }
  return values
}

const VOICE_LINK = ['port', 'token', 'botHost', 'remote', 'recognizeOn']

// The part of a PC's config (applyTopology) a service runs with: when it differs from what the
// service was started with, it needs a restart to use the new settings.
function relevantConfig (config, service) {
  const pick = (object, keys) => Object.fromEntries(keys.map(key => [key, object?.[key]]))
  const voice = config.voice || {}
  switch (service) {
    case 'server': return config.server
    case 'basal': return pick(config.decision, ['basalModel', 'basalUrl'])
    case 'llm': return pick(config.llm, ['model', 'port', 'numCtx'])
    case 'recognizer': return pick(voice, [...VOICE_LINK, 'whisperModel', 'whisperDevice'])
    case 'voice': return { ...voice, enabled: undefined }
    case 'bot': return { ...config, voice: pick(voice, ['enabled', ...VOICE_LINK]), agent: undefined, panel: undefined }
    default: return config
  }
}

// config.json as config.example.json lays it out: a section per block, small objects inside a section
// (the machines) and short arrays (the players) on one line.
function formatConfig (value, indent = '') {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  const inner = indent + '  '
  const isArray = Array.isArray(value)
  const entries = isArray
    ? value.map(item => formatConfig(item, inner))
    : Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => `${JSON.stringify(key)}: ${formatConfig(item, inner)}`)
  if (!entries.length) return isArray ? '[]' : '{}'
  const flat = isArray ? `[${entries.join(', ')}]` : `{ ${entries.join(', ')} }`
  const inlineHere = isArray ? indent.length > 0 : indent.length >= 4
  if (inlineHere && !flat.includes('\n') && indent.length + flat.length <= 100) return flat
  const [open, close] = isArray ? ['[', ']'] : ['{', '}']
  return `${open}\n${entries.map(entry => inner + entry).join(',\n')}\n${indent}${close}`
}

module.exports = { SERVICES, SETTINGS, machineOf, withTopology, applyChanges, settingsOf, relevantConfig, formatConfig }
