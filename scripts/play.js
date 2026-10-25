// Starts the bot with its helpers, with prefixed output; Ctrl+C stops everything.
//  - voice: the voice service, or only the recognizer when the voice service runs on the player's PC (voice.remote)
//  - basal: basal-serve, when the bot decides with Basal (decision.engine) and basal/.venv exists
// The bot doesn't depend on the helpers: if one dies, the bot keeps playing without it, and until
// Basal is ready (or if it fails) the rules decide (doc/architecture.md#processes).
//   npm run play
const { spawn } = require('child_process')
const fs = require('fs')
const path = require('path')
const { loadConfig } = require('../src/config')

const root = path.join(__dirname, '..')
const python = path.join(root, 'voice', '.venv', 'Scripts', 'python.exe')
const basalServe = path.join(root, 'basal', '.venv', 'Scripts', 'basal-serve.exe')
const { voice, decision } = loadConfig()

// voice.remote: the voice service runs on the player's PC, this PC only recognizes its speech.
const voiceScript = voice.remote ? 'recognizer_service.py' : 'voice_service.py'
let voiceHere = voice.enabled
if (voiceHere && !fs.existsSync(python)) {
  console.log('Voice not set up - see "Voice" in README.md. Starting without it.')
  voiceHere = false
}

let basalHere = decision.engine === 'basal' && decision.startBasal
if (basalHere && !fs.existsSync(basalServe)) {
  console.log('Basal not set up - see "Basal" in README.md. The bot decides with the rules.')
  basalHere = false
}
const basalPort = new URL(decision.basalUrl).port || '8000'

const children = [
  start('bot', process.execPath, ['index.js'], { critical: true }),
  voiceHere && start(voice.remote ? 'recognizer' : 'voice', python, ['-u', path.join('voice', voiceScript)]),
  basalHere && start('basal', basalServe,
    ['--model', decision.basalModel, '--mode', 'eager', '--host', '127.0.0.1', '--port', basalPort],
    { env: { HF_HOME: path.join(root, 'basal', 'models'), HF_HUB_DISABLE_SYMLINKS_WARNING: '1' } })
].filter(Boolean)

// critical: when it exits, everything stops (the bot); helpers just report it.
function start (name, command, args, { critical = false, env = {} } = {}) {
  const child = spawn(command, args, { cwd: root, env: { ...process.env, PYTHONIOENCODING: 'utf-8', ...env } })
  const prefix = line => `[${name}] ${line}`
  for (const stream of [child.stdout, child.stderr]) {
    let pending = ''
    stream.setEncoding('utf8')
    stream.on('data', chunk => {
      const lines = (pending + chunk).split(/\r?\n|\r/)
      pending = lines.pop()
      for (const line of lines) if (line.trim() && !isProgressBar(line)) console.log(prefix(line))
    })
  }
  child.on('exit', code => {
    console.log(prefix(`exited (${code})`))
    if (critical) stopAll()
    else if (!stopping && code !== 0) console.log(prefix(`the bot keeps running without ${name}; restart \`npm run play\` to get it back`))
  })
  return child
}

function isProgressBar (line) {
  return /\d+%\|/.test(line)
}

let stopping = false
function stopAll () {
  if (stopping) return
  stopping = true
  for (const child of children) if (child.exitCode === null) child.kill()
  setTimeout(() => process.exit(0), 1000)
}

process.on('SIGINT', stopAll)
process.on('SIGTERM', stopAll)
