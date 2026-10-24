// Starts the bot and the voice service together, with prefixed output; Ctrl+C stops both.
// When the voice service runs on the player's PC (voice.remote), starts the bot and the recognizer.
// Voice is optional: if it dies, the bot keeps playing without it (doc/architecture.md#processes).
//   npm run play
const { spawn } = require('child_process')
const fs = require('fs')
const path = require('path')
const { loadConfig } = require('../src/config')

const root = path.join(__dirname, '..')
const python = path.join(root, 'voice', '.venv', 'Scripts', 'python.exe')
const { voice } = loadConfig()

// voice.remote: the voice service runs on the player's PC, this PC only recognizes its speech.
const voiceScript = voice.remote ? 'recognizer_service.py' : 'voice_service.py'
let voiceHere = voice.enabled
if (voiceHere && !fs.existsSync(python)) {
  console.log('Voice not set up - see "Voice" in README.md. Starting the bot only.')
  voiceHere = false
}

const children = [
  start('bot', process.execPath, ['index.js'], true),
  voiceHere && start(voice.remote ? 'recognizer' : 'voice', python, ['-u', path.join('voice', voiceScript)], false)
].filter(Boolean)

// essential: when this process exits, everything stops.
function start (name, command, args, essential) {
  const child = spawn(command, args, { cwd: root, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
  const prefix = line => `[${name}] ${line}`
  for (const stream of [child.stdout, child.stderr]) {
    let pending = ''
    stream.setEncoding('utf8')
    stream.on('data', chunk => {
      const lines = (pending + chunk).split(/\r?\n/)
      pending = lines.pop()
      for (const line of lines) console.log(prefix(line))
    })
  }
  child.on('exit', code => {
    console.log(prefix(`exited (${code})`))
    if (essential) stopAll()
    else if (!stopping && code !== 0) console.log(prefix('the bot keeps running without voice; restart `npm run play` to get it back'))
  })
  return child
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
