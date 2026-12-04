// Starts MineBot's services on this PC and watches them: used by scripts/play.js for this PC and
// by scripts/agent.js when play.js runs on another PC. What runs where: src/net/topology.js.
const { execFileSync, spawn } = require('child_process')
const fs = require('fs')
const net = require('net')
const path = require('path')
const { DEFAULTS } = require('../src/config')
const { hasTopology, listensOnLan, portOf, DEFAULT_BASAL_PORT, DEFAULT_LLM_PORT } = require('../src/net/topology')
const { serverPathError } = require('./agentAuth')

const ROOT = path.join(__dirname, '..')
const VOICE_PYTHON = path.join(ROOT, 'voice', '.venv', 'Scripts', 'python.exe')
const BASAL_SERVE = path.join(ROOT, 'basal', '.venv', 'Scripts', 'basal-serve.exe')
const OLLAMA = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe')

// Calls onLine for every complete, non-empty line of a child's output, without progress bars.
function eachLine (stream, onLine) {
  let pending = ''
  stream.setEncoding('utf8')
  stream.on('data', chunk => {
    const lines = (pending + chunk).split(/\r?\n|\r/)
    pending = lines.pop()
    for (const raw of lines) {
      const line = finalText(raw)
      if (line.trim() && !isProgressBar(line)) onLine(line)
    }
  })
}

// What a terminal would show at the end: `ollama pull` redraws its spinner in place (ESC[1G back to
// the line's start), and its log line held a dozen "pulling manifest ⠋" frames with escape codes.
function finalText (line) {
  const frames = line.split('\x1b[1G') // eslint-disable-line no-control-regex
  return frames[frames.length - 1].replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trimEnd() // eslint-disable-line no-control-regex
}

function isProgressBar (line) {
  return /\d+%\|/.test(line) || /\d+%\s*▕/.test(line)
}

class Supervisor {
  // onLine(name, line); onExit(name, code, critical)
  constructor ({ onLine, onExit }) {
    this.children = []
    this.onLine = onLine
    this.onExit = onExit
  }

  // critical: when it exits, everything stops (the bot); the others just report it.
  spawn (name, command, args, { critical = false, env = {} } = {}) {
    const child = spawn(command, args, { cwd: ROOT, env: { ...process.env, PYTHONIOENCODING: 'utf-8', ...env } })
    child.serviceName = name
    child.closed = new Promise(resolve => child.on('close', resolve))
    eachLine(child.stdout, line => this.onLine(name, line))
    eachLine(child.stderr, line => this.onLine(name, line))
    child.on('error', err => this.onLine(name, `could not start: ${err.message}`))
    child.on('close', code => {
      this.children = this.children.filter(other => other !== child)
      this.onExit(name, code, critical)
    })
    this.children.push(child)
    return child
  }

  stopAll () {
    for (const child of this.children) if (isAlive(child)) killTree(child)
  }

  // Stops one service (with its helpers, like llm-pull for llm) and resolves once they have exited.
  stop (name) {
    const children = this.children.filter(child => belongsTo(child, name) && isAlive(child))
    for (const child of children) killTree(child)
    const timeout = new Promise(resolve => setTimeout(resolve, 5000))
    return Promise.race([Promise.all(children.map(child => child.closed)), timeout])
  }

  isRunning (name) {
    return this.children.some(child => child.serviceName === name && isAlive(child))
  }

  get running () {
    return this.children.some(isAlive)
  }
}

function isAlive (child) {
  return child.exitCode === null && child.signalCode === null && !child.killed
}

function belongsTo (child, name) {
  return child.serviceName === name || child.serviceName.startsWith(`${name}-`)
}

// With its own children: ollama serve leaves its model runners behind otherwise.
function killTree (child) {
  if (process.platform === 'win32' && child.pid) {
    try {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      return
    } catch {} // already gone, or taskkill missing: fall back
  }
  child.kill()
}

function isListening (host, port, timeoutMs = 500) {
  return new Promise(resolve => {
    const socket = net.connect({ host, port })
    const done = result => { socket.destroy(); resolve(result) }
    socket.setTimeout(timeoutMs, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

async function waitForPort (host, port, timeoutMs) {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    if (await isListening(host, port)) return true
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
  return false
}

function findOllama () {
  if (fs.existsSync(OLLAMA)) return OLLAMA
  const onPath = (process.env.PATH || '').split(path.delimiter).map(dir => path.join(dir, 'ollama.exe'))
  return onPath.find(file => fs.existsSync(file)) || null
}

// Starts one service. `raw` is config.json as written (with "roles", or without for a single PC),
// `config` the config for this PC (applyTopology), passed to the processes when `passConfig`.
async function startService (name, { raw, config, supervisor, log, passConfig }) {
  const env = passConfig ? { MINEBOT_CONFIG: JSON.stringify(config) } : {}
  const lan = service => hasTopology(raw) && listensOnLan(raw, service)
  switch (name) {
    case 'server':
      return startServer({ ...DEFAULTS.server, ...config.server }, log)
    case 'basal': {
      const decision = { ...DEFAULTS.decision, ...config.decision }
      const port = portOf(decision.basalUrl, DEFAULT_BASAL_PORT)
      return supervisor.spawn('basal', BASAL_SERVE,
        ['--model', decision.basalModel, '--mode', 'eager', '--host', lan('basal') ? '0.0.0.0' : '127.0.0.1', '--port', String(port)],
        { env: { HF_HOME: path.join(ROOT, 'basal', 'models'), HF_HUB_DISABLE_SYMLINKS_WARNING: '1' } })
    }
    case 'llm':
      return startLlm(config.llm || {}, lan('llm'), supervisor, log)
    case 'bot':
      return supervisor.spawn('bot', process.execPath, ['index.js'], { critical: true, env })
    case 'recognizer':
      return supervisor.spawn('recognizer', VOICE_PYTHON, ['-u', path.join('voice', 'recognizer_service.py')], { env })
    case 'voice':
      return supervisor.spawn('voice', VOICE_PYTHON, ['-u', path.join('voice', 'voice_service.py')], { env })
    default:
      throw new Error(`Unknown service ${name}`)
  }
}

// In its own console window, so the server keeps running (and takes commands) when MineBot stops.
// MineBot can still stop it, as typing stop there does (scripts/serverControl.js).
async function startServer (server, log) {
  if (await isListening('127.0.0.1', server.port)) return log(`Minecraft server already running on port ${server.port}`)
  const pathError = serverPathError(server.path) // it goes into a cmd command line below
  if (pathError) throw new Error(`config.json: ${pathError}`)
  if (!fs.existsSync(path.join(server.path, 'start.bat'))) throw new Error(`No start.bat in ${server.path} - run npm run setup on this PC`)
  // Through scripts/serverWindow.js, which runs start.bat in that window and lets MineBot stop it cleanly.
  const node = process.execPath
  const script = path.join(__dirname, 'serverWindow.js')
  if (/["%]/.test(node + script)) throw new Error(`MineBot's folder or Node's must not contain " or %: ${script}, ${node}`)
  spawn(`start "Minecraft server" /D "${server.path}" "${node}" "${script}" "${server.path}" ${Number(server.port)}`,
    { shell: true, detached: true, stdio: 'ignore' }).unref()
  log(`Minecraft server starting in its own window (${server.path})`)
  if (await waitForPort('127.0.0.1', server.port, 180000)) log('Minecraft server is up')
  else log('Minecraft server did not open its port within 3 minutes - check its window')
}

async function startLlm (llm, lan, supervisor, log) {
  const port = llm.port || DEFAULT_LLM_PORT
  const ollama = findOllama()
  if (!ollama) throw new Error('Ollama is not installed - run npm run setup on this PC')
  if (await isListening('127.0.0.1', port)) {
    log(`Ollama already running on port ${port}`)
    if (lan) log('If the bot can\'t reach it from the other PC, quit Ollama from the tray: MineBot then starts it for the LAN')
  } else {
    supervisor.spawn('llm', ollama, ['serve'], { env: { OLLAMA_HOST: `${lan ? '0.0.0.0' : '127.0.0.1'}:${port}` } })
    await waitForPort('127.0.0.1', port, 30000)
  }
  // Quick when the model is there already; the first time it downloads a few GB.
  if (llm.model) supervisor.spawn('llm-pull', ollama, ['pull', llm.model], { env: { OLLAMA_HOST: `127.0.0.1:${port}` } })
}

module.exports = { ROOT, VOICE_PYTHON, BASAL_SERVE, Supervisor, startService, eachLine, finalText, findOllama, isListening }
