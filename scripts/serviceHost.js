// MineBot's services on one PC, each started and stopped on its own, with their state: used by the
// MineBot panel (scripts/panel.js) for this PC and by an agent session (scripts/agentSession.js) for
// another. States: stopped, setup (installing what it needs), starting, running, stopping, failed.
// The Minecraft server runs in its own window: it counts as running while its port answers, whoever
// started it, and stops through that window (scripts/serverControl.js) when MineBot started it there. The LLM counts as running while its model is in VRAM: Ollama may run from the tray, where
// killing it would only bring it back, so stopping the LLM unloads the model and leaves such an Ollama be.
const { spawn } = require('child_process')
const fs = require('fs')
const path = require('path')
const { DEFAULTS } = require('../src/config')
const { portOf, DEFAULT_BASAL_PORT, DEFAULT_LLM_PORT } = require('../src/net/topology')
const { ROOT, VOICE_PYTHON, Supervisor, startService, isListening } = require('./services')
const { setup } = require('./setup')
const { serverControl, askServerToStop } = require('./serverControl')

const POLL_MS = 2000
const SERVER_STOP_MS = 120000 // saving a big world takes a while
const MIC_CHECK = path.join(ROOT, 'voice', 'mic_check.py')

// The port that tells whether a service is up, or null for the ones that are just a process.
function portFor (name, config) {
  if (name === 'server') return { ...DEFAULTS.server, ...config.server }.port
  if (name === 'basal') return portOf({ ...DEFAULTS.decision, ...config.decision }.basalUrl, DEFAULT_BASAL_PORT)
  if (name === 'llm') return config.llm?.port || DEFAULT_LLM_PORT
  return null
}

// Ollama's loaded models (GET /api/ps), or null when it doesn't answer.
async function ollamaModels (port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/ps`, { signal: AbortSignal.timeout(1500) })
    return ((await response.json()).models || []).map(model => model.name)
  } catch {
    return null
  }
}

// Loads (keepAlive -1: until unloaded, as the bot asks) or unloads (0) a model: a generate request
// without a prompt only does that.
async function ollamaKeep (port, model, keepAlive) {
  const response = await fetch(`http://127.0.0.1:${port}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, keep_alive: keepAlive }),
    signal: AbortSignal.timeout(keepAlive === 0 ? 15000 : 180000)
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Ollama answered ${response.status}: ${text.slice(0, 200)}`)
}

class ServiceHost {
  // onLine(name, line); onState(name, state, detail); onExit(name, code, critical)
  constructor ({ onLine, onState, onExit = () => {} }) {
    this.onLine = onLine
    this.onState = onState
    this.states = {}
    this.ports = {}
    this.stopping = new Set()
    this.llmModel = null
    this.loadingLlm = false
    this.supervisor = new Supervisor({
      onLine,
      onExit: (name, code, critical) => {
        onExit(name, code, critical)
        this.exited(name, code)
      }
    })
    this.timer = setInterval(() => this.refresh(), POLL_MS)
    this.timer.unref()
  }

  set (name, state, detail = '') {
    const current = this.states[name]
    if (current && current.state === state && current.detail === detail) return
    this.states[name] = { state, detail }
    this.onState(name, state, detail)
  }

  // Services assigned to this PC: their state is reported even before they are started here.
  watch (names, config) {
    if (names.includes('llm')) this.llmModel = config.llm?.model || null
    for (const name of names) {
      const port = portFor(name, config)
      if (port) this.ports[name] = port
      if (!this.states[name]) this.set(name, 'stopped')
    }
    return this.refresh()
  }

  busy (name) {
    return ['setup', 'starting'].includes(this.states[name]?.state) || this.supervisor.isRunning(name)
  }

  // raw: config.json with the roles; config: the config for this PC (src/net/topology.js applyTopology).
  async start (name, { raw, config, install = true, log = line => this.onLine(name, line) }) {
    if (this.busy(name)) return
    if (!this.states[name]) this.set(name, 'stopped')
    const port = portFor(name, config)
    if (port) this.ports[name] = port
    if (name === 'llm') this.llmModel = config.llm?.model || null
    if (name === 'server' && await isListening('127.0.0.1', port)) return this.refresh()
    try {
      if (install) {
        this.set(name, 'setup', 'checking the installation')
        await setup([name], config, { log })
      }
      this.set(name, 'starting')
      await startService(name, { raw, config, supervisor: this.supervisor, log, passConfig: true })
      if (name === 'server' && !await isListening('127.0.0.1', port)) this.set(name, 'failed', 'its port did not open within 3 minutes - check its window')
    } catch (err) {
      this.set(name, 'failed', err.message)
      throw err
    }
    await this.refresh()
  }

  async stop (name) {
    if (name === 'server') return this.stopServer()
    this.stopping.add(name)
    try {
      await this.supervisor.stop(name)
    } finally {
      this.stopping.delete(name)
    }
    if (name === 'llm') return this.unloadLlm()
    if (this.ports[name] && await isListening('127.0.0.1', this.ports[name])) {
      throw new Error(`Something else listens on port ${this.ports[name]}`)
    }
    this.set(name, 'stopped')
  }

  // As typing stop in its window: the server saves the world and exits, which may take a minute.
  async stopServer () {
    const port = this.ports.server
    await askServerToStop(port)
    this.set('server', 'stopping', 'saving the world')
    const until = Date.now() + SERVER_STOP_MS
    while (Date.now() < until && await isListening('127.0.0.1', port)) await new Promise(resolve => setTimeout(resolve, 1000))
    if (await isListening('127.0.0.1', port)) {
      this.set('server', 'running', 'in its own window')
      throw new Error('The Minecraft server is still running 2 minutes after stop - check its window')
    }
    this.set('server', 'stopped')
  }

  // An Ollama MineBot didn't start keeps running; its models leave the GPU.
  async unloadLlm () {
    const port = this.ports.llm
    const models = port ? await ollamaModels(port) : null
    if (models === null) return this.set('llm', 'stopped')
    for (const model of models) {
      await ollamaKeep(port, model, 0)
      this.onLine('llm', `Unloaded ${model} from the GPU`)
    }
    this.set('llm', 'stopped', 'Ollama in the tray, no model in VRAM')
  }

  async loadLlm () {
    const port = this.ports.llm
    if (!port || !this.llmModel) return
    this.loadingLlm = true
    this.set('llm', 'starting', 'loading the model')
    try {
      await ollamaKeep(port, this.llmModel, -1)
      this.onLine('llm', `${this.llmModel} loaded into the GPU`)
    } catch (err) {
      this.onLine('llm', `Loading ${this.llmModel} failed: ${err.message}`)
    } finally {
      this.loadingLlm = false
    }
    await this.refresh()
  }

  stopAll () {
    this.supervisor.stopAll()
  }

  exited (name, code) {
    if (name === 'llm-pull') {
      if (code !== 0) this.onLine('llm', `Downloading the model failed (${code})`)
      else return this.loadLlm() // pulled (or there already): into the GPU, as the panel's start means
      return this.refresh()
    }
    if (this.supervisor.isRunning(name)) return // a restart already runs the new one
    if (this.stopping.has(name) || code === 0) this.set(name, 'stopped')
    else this.set(name, 'failed', `exited (${code})`)
  }

  async refresh () {
    for (const name of Object.keys(this.states)) {
      const { state } = this.states[name]
      if (state === 'setup' || state === 'stopping') continue
      const alive = this.supervisor.isRunning(name)
      const port = this.ports[name]
      const listening = port ? await isListening('127.0.0.1', port) : false
      if (name === 'server') {
        if (listening) this.set(name, 'running', serverControl(port) ? 'in its own window' : 'in a window MineBot did not start')
        else if (state !== 'starting') this.set(name, 'stopped')
      } else if (name === 'llm') {
        await this.refreshLlm(state, alive, listening)
      } else if (port) {
        if (listening) this.set(name, 'running', alive ? '' : 'started outside MineBot')
        else if (alive) this.set(name, 'starting', name === 'basal' ? 'loading the model' : '')
        else if (state === 'running' || (state === 'starting' && name !== 'basal')) this.set(name, 'stopped')
      } else if (alive) {
        this.set(name, 'running')
      }
    }
  }

  // Running = the model is in VRAM; Ollama's own state only matters when MineBot started it.
  async refreshLlm (state, alive, listening) {
    if (this.loadingLlm) return
    if (this.supervisor.isRunning('llm-pull')) return this.set('llm', 'starting', 'downloading the model')
    if (!listening) {
      if (alive) this.set('llm', 'starting')
      else if (state === 'running' || state === 'starting') this.set('llm', 'stopped')
      return
    }
    const models = await ollamaModels(this.ports.llm)
    if (models?.length) this.set('llm', 'running', alive ? 'model in VRAM' : 'model in VRAM, Ollama outside MineBot')
    else if (alive) this.set('llm', 'running', 'no model in VRAM')
    else if (state !== 'failed') this.set('llm', 'stopped', 'Ollama in the tray, no model in VRAM')
  }

  // Input devices, with their loudness over `seconds` when > 0: voice/mic_check.py --json.
  mics ({ seconds = 0 } = {}) {
    if (!fs.existsSync(VOICE_PYTHON)) {
      return Promise.reject(new Error('The voice service is not installed on this PC - start the microphone once (it installs it)'))
    }
    return new Promise((resolve, reject) => {
      const child = spawn(VOICE_PYTHON, ['-u', MIC_CHECK, '--json', '--seconds', String(seconds)],
        { cwd: ROOT, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
      let out = ''
      let err = ''
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', chunk => { out += chunk })
      child.stderr.on('data', chunk => { err += chunk })
      child.on('error', reject)
      child.on('close', code => {
        if (code !== 0) return reject(new Error(`mic_check.py failed (${code}): ${err.trim().split('\n').pop()}`))
        try {
          resolve(JSON.parse(out))
        } catch {
          reject(new Error('mic_check.py printed no device list'))
        }
      })
    })
  }

  close () {
    clearInterval(this.timer)
    this.stopAll()
  }
}

module.exports = { ServiceHost, portFor }
