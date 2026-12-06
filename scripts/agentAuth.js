// How `npm run play` (scripts/play.js) and the MineBot agent (scripts/agent.js) trust each other, and
// what crosses the LAN between them (doc/architecture.md#machines):
//  - agent.token never does: both sides prove they know it (src/net/handshake.js), so a recorded handshake
//    can't be replayed and play.js sends nothing to an impostor.
//  - The voice-link token for the run (voice.token, or a random one) goes sealed (AES-GCM) with a key
//    derived from the same; the agent uses it instead of a voice.token in its own config.json.
//  - The config play.js sends has its secrets removed, and the agent takes what runs code or downloads
//    something on its PC from its own config.json (LOCAL_SETTINGS), whatever the sender's says.
// The messages after the handshake are not encrypted: the rest of the config (addresses, player
// names) and the services' output are readable on the LAN.
const path = require('path')
const { tokenError } = require('../src/net/handshake')

// Settings the agent takes from its own config.json: a path it starts start.bat from, and the
// models it downloads and loads. Missing there → the default, never the sender's value.
const LOCAL_SETTINGS = [
  ['server', 'path'],
  ['decision', 'basalModel'],
  ['llm', 'model'],
  ['voice', 'whisperModel'],
  ['voice', 'tts'],
  ['voice', 'piperVoice'],
  ['voice', 'wilgaVoice']
]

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
  withoutSecrets,
  withLocalSettings,
  serverPathError
}
