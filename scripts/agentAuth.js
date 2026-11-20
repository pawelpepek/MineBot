// How `npm run play` (scripts/play.js) and the MineBot agent (scripts/agent.js) trust each other, and
// what crosses the LAN between them (doc/architecture.md#machines):
//  - agent.token never does. Each side proves it knows the token with an HMAC over both sides' random
//    nonces, so a recorded handshake can't be replayed and play.js sends nothing to an impostor.
//  - The voice-link token for the run (voice.token, or a random one) goes sealed (AES-GCM) with a key
//    derived from the same; the agent uses it instead of a voice.token in its own config.json.
//  - The config play.js sends has its secrets removed, and the agent takes what runs code or downloads
//    something on its PC from its own config.json (LOCAL_SETTINGS), whatever the sender's says.
// The messages after the handshake are not encrypted: the rest of the config (addresses, player
// names) and the services' output are readable on the LAN.
const crypto = require('crypto')
const path = require('path')

const MIN_TOKEN_LENGTH = 16
// From config.example.json and README.md: public, so as good as no token.
const EXAMPLE_TOKENS = ['change-me-to-a-long-random-password', 'some-long-random-password']

// Settings the agent takes from its own config.json: a path it starts start.bat from, and the
// models it downloads and loads. Missing there → the default, never the sender's value.
const LOCAL_SETTINGS = [
  ['server', 'path'],
  ['decision', 'basalModel'],
  ['llm', 'model'],
  ['voice', 'whisperModel'],
  ['voice', 'piperVoice']
]

// A problem with agent.token as a message, or null when it will do.
function tokenError (token) {
  if (!token) return 'config.json: agent.token is required (the same on every PC)'
  if (typeof token !== 'string') return 'config.json: agent.token must be a string'
  if (EXAMPLE_TOKENS.includes(token)) return 'config.json: agent.token is still the example password - put a long random one there (the same on every PC)'
  if (token.length < MIN_TOKEN_LENGTH) return `config.json: agent.token is too short - use at least ${MIN_TOKEN_LENGTH} characters`
  return null
}

function newNonce () {
  return crypto.randomBytes(16).toString('hex')
}

function isNonce (value) {
  return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value)
}

// who: 'agent' or 'play', so one side's proof can't be sent back as the other's.
function proof (token, who, playNonce, agentNonce) {
  return crypto.createHmac('sha256', token).update(`${who}|${playNonce}|${agentNonce}`).digest('hex')
}

function proofMatches (expected, received) {
  if (typeof received !== 'string' || received.length !== expected.length) return false
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(received))
}

function sessionKey (token, playNonce, agentNonce) {
  return crypto.createHmac('sha256', token).update(`key|${playNonce}|${agentNonce}`).digest()
}

function seal (key, text) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const sealed = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), sealed].map(part => part.toString('base64')).join('.')
}

// Throws when the text was sealed with another key or changed on the way.
function unseal (key, text) {
  const [iv, tag, sealed] = String(text).split('.').map(part => Buffer.from(part, 'base64'))
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(sealed), decipher.final()]).toString('utf8')
}

// config.json as play.js sends it to an agent: without agent.token and voice.token.
function withoutSecrets (raw) {
  const config = structuredClone(raw)
  delete config.agent
  if (config.voice) delete config.voice.token
  return config
}

// The sender's config with LOCAL_SETTINGS from this PC's config.json → { config, differences }, where
// differences names the settings the sender has another value for (worth a warning: the two PCs
// should share one config.json).
function withLocalSettings (remote, local) {
  const config = structuredClone(remote)
  const differences = []
  for (const [section, key] of LOCAL_SETTINGS) {
    const own = local[section]?.[key]
    const theirs = remote[section]?.[key]
    if (theirs !== undefined && theirs !== own) differences.push(`${section}.${key}`)
    if (own !== undefined) {
      config[section] = { ...config[section], [key]: own }
    } else if (config[section]) {
      delete config[section][key]
    }
  }
  return { config, differences }
}

// A problem with server.path as a message, or null. The server starts through cmd's `start` (it needs
// its own console window), so the path must not be able to change that command line, nor point to
// another PC's share.
function serverPathError (serverPath) {
  if (typeof serverPath !== 'string' || !path.win32.isAbsolute(serverPath) || /^[\\/]{2}/.test(serverPath)) {
    return `server.path must be a folder on this PC, like C:\\MinecraftServer (it is ${JSON.stringify(serverPath)})`
  }
  // inside the quotes cmd still ends the quote at " and expands %VARIABLES%
  if (/["%\r\n]/.test(serverPath)) return `server.path must not contain " or % (it is ${JSON.stringify(serverPath)})`
  return null
}

module.exports = {
  LOCAL_SETTINGS,
  tokenError,
  newNonce,
  isNonce,
  proof,
  proofMatches,
  sessionKey,
  seal,
  unseal,
  withoutSecrets,
  withLocalSettings,
  serverPathError
}
