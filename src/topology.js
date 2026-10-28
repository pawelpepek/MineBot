// Which PC runs which part of MineBot, from config.json "machines" and "roles"
// (doc/architecture.md#machines). Pure, so it can be tested; scripts/play.js and scripts/agent.js
// use it to decide what to install and start on each PC, src/config.js to find the other parts.
//
//   "machines": { "pc1": { "name": "Komputer 1", "host": "192.168.1.20" }, "pc2": { ... } },
//   "roles": { "server": "pc1", "microphone": "pc1", "whisper": "pc2", "bot": "pc2", "basal": "pc2", "llm": null }
//
// The low-level settings (voice.remote, voice.botHost, voice.recognizeOn, decision.basalUrl, server.host)
// are derived from the roles, so moving a part to the other PC is a one-word change.
const ROLES = ['server', 'bot', 'microphone', 'whisper', 'basal', 'llm']
const LOCALHOST = '127.0.0.1'
const DEFAULT_BASAL_PORT = 8000
const DEFAULT_LLM_PORT = 11434

function hasTopology (raw) {
  return Boolean(raw.machines && raw.roles)
}

// Returns a list of problems; empty when the topology is usable.
function topologyErrors (raw) {
  const { machines, roles } = raw
  const errors = []
  for (const [id, machine] of Object.entries(machines)) {
    if (!machine || !machine.host) errors.push(`machines.${id}.host is missing`)
  }
  for (const role of Object.keys(roles)) {
    if (!ROLES.includes(role)) errors.push(`roles.${role} is not a role (${ROLES.join(', ')})`)
    else if (roles[role] != null && !machines[roles[role]]) errors.push(`roles.${role}: no machine "${roles[role]}" in machines`)
  }
  if (!roles.bot) errors.push('roles.bot is required')
  if (roles.microphone && !roles.whisper) errors.push('roles.whisper is required when roles.microphone is set')
  return errors
}

function voiceOn (raw) {
  return Boolean(raw.roles.microphone) && raw.voice?.enabled !== false
}

function basalOn (raw) {
  return Boolean(raw.roles.basal) && raw.decision?.engine !== 'rules'
}

// Address of machine `to` as seen from machine `from`.
function address (raw, from, to) {
  return from === to ? LOCALHOST : raw.machines[to].host
}

function portOf (url, fallback) {
  if (!url) return fallback
  return Number(new URL(url).port) || fallback
}

// The config the processes on `machine` run with: config.json plus the settings derived from the roles.
// Settings the bot uses (server, Basal, LLM addresses) are seen from the bot's PC; voice.botHost from
// `machine`, since the voice service and the recognizer may each run on another PC than the bot.
// `token` is used when the voice link crosses the LAN and config.json has no voice.token.
function applyTopology (raw, machine = raw.roles.bot, { token = null } = {}) {
  const { roles } = raw
  const config = structuredClone(raw)

  if (roles.server) config.server = { ...raw.server, host: address(raw, roles.bot, roles.server) }

  config.voice = { ...raw.voice, enabled: voiceOn(raw) }
  if (config.voice.enabled) {
    config.voice.remote = roles.microphone !== roles.bot || roles.whisper !== roles.bot
    config.voice.botHost = address(raw, machine, roles.bot)
    config.voice.recognizeOn = roles.whisper === roles.microphone ? 'here' : 'bot'
    if (config.voice.remote && !config.voice.token) config.voice.token = token
  }

  config.decision = { ...raw.decision }
  if (basalOn(raw)) {
    const port = portOf(raw.decision?.basalUrl, DEFAULT_BASAL_PORT)
    config.decision.basalUrl = `http://${address(raw, roles.bot, roles.basal)}:${port}`
  } else {
    config.decision.engine = 'rules'
  }

  if (roles.llm) {
    const port = raw.llm?.port || DEFAULT_LLM_PORT
    config.llm = { ...raw.llm, url: `http://${address(raw, roles.bot, roles.llm)}:${port}` }
  }
  return config
}

// What runs on `machine`, in start order.
function servicesFor (raw, machine) {
  const { roles } = raw
  return [
    roles.server === machine && 'server',
    basalOn(raw) && roles.basal === machine && 'basal',
    roles.llm === machine && 'llm',
    roles.bot === machine && 'bot',
    voiceOn(raw) && roles.whisper === machine && roles.whisper !== roles.microphone && 'recognizer',
    voiceOn(raw) && roles.microphone === machine && 'voice'
  ].filter(Boolean)
}

// Machines that run something, this one first.
function machinesInUse (raw, here) {
  const used = Object.keys(raw.machines).filter(id => servicesFor(raw, id).length > 0)
  return used.sort((a, b) => (b === here) - (a === here))
}

// Services other PCs connect to listen on the LAN; the rest only on localhost.
function listensOnLan (raw, service) {
  const { roles } = raw
  if (service === 'basal') return roles.basal !== roles.bot
  if (service === 'llm') return roles.llm !== roles.bot
  return false
}

// Which machine this PC is: its id in "machines" whose host is one of this PC's addresses or its name.
// `override` (MINEBOT_MACHINE) wins. Returns null when nothing matches.
function findMachine (raw, { addresses = [], hostname = '', override = null } = {}) {
  if (override) {
    if (!raw.machines[override]) throw new Error(`MINEBOT_MACHINE=${override}, but there is no such machine in config.json`)
    return override
  }
  const own = new Set([...addresses, hostname].map(name => String(name).toLowerCase()))
  const matches = Object.keys(raw.machines).filter(id => own.has(String(raw.machines[id].host).toLowerCase()))
  if (matches.length > 1) throw new Error(`This PC matches several machines (${matches.join(', ')}) - set MINEBOT_MACHINE`)
  return matches[0] || null
}

function machineName (raw, id) {
  return raw.machines[id].name || id
}

module.exports = {
  ROLES,
  hasTopology,
  topologyErrors,
  applyTopology,
  servicesFor,
  machinesInUse,
  listensOnLan,
  findMachine,
  machineName,
  portOf,
  DEFAULT_BASAL_PORT,
  DEFAULT_LLM_PORT
}
