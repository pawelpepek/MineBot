// MineBot's services on one PC, each started and stopped on its own, with their state: used by the
// MineBot panel (scripts/panel.js) for this PC and by an agent session (scripts/agentSession.js) for
// another. States: stopped, setup (installing what it needs), starting, running, failed.
// The Minecraft server runs in its own window, and Ollama may already run from the tray: those count
// as running while their port answers, whoever started them.
const { spawn } = require('child_process')
const fs = require('fs')
const path = require('path')
const { DEFAULTS } = require('../src/config')
const { portOf, DEFAULT_BASAL_PORT, DEFAULT_LLM_PORT } = require('../src/topology')
const { ROOT, VOICE_PYTHON, Supervisor, startService, isListening } = require('./services')
const { setup } = require('./setup')

const POLL_MS = 2000
const MIC_CHECK = path.join(ROOT, 'voice', 'mic_check.py')

// The port that tells whether a service is up, or null for the ones that are just a process.
function portFor (name, config) {
  if (name === 'server') return { ...DEFAULTS.server, ...config.server }.port
  if (name === 'basal') return portOf({ ...DEFAULTS.decision, ...config.decision }.basalUrl, DEFAULT_BASAL_PORT)
  if (name === 'llm') return config.llm?.port || DEFAULT_LLM_PORT
  return null
}

class ServiceHost {
  // onLine(name, line); onState(name, state, detail); onExit(name, code, critical)
  constructor ({ onLine, onState, onExit = () => {} }) {
    this.onLine = onLine
    this.onState = onState
    this.states = {}
    this.ports = {}
    this.stopping = new Set()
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

  // raw: config.json with the roles; config: the config for this PC (src/topology.js applyTopology).
  async start (name, { raw, config, install = true, log = line => this.onLine(name, line) }) {
    if (this.busy(name)) return
    if (!this.states[name]) this.set(name, 'stopped')
    const port = portFor(name, config)
    if (port) this.ports[name] = port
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
    if (name === 'server') throw new Error('The Minecraft server runs in its own window: type stop there')
    this.stopping.add(name)
    try {
      await this.supervisor.stop(name)
    } finally {
      this.stopping.delete(name)
    }
    if (this.ports[name] && await isListening('127.0.0.1', this.ports[name])) {
      throw new Error(name === 'llm' ? 'Ollama was not started by MineBot - quit it from the tray' : `Something else listens on port ${this.ports[name]}`)
    }
    this.set(name, 'stopped')
  }

  stopAll () {
    this.supervisor.stopAll()
  }

  exited (name, code) {
    if (name === 'llm-pull') {
      if (code !== 0) this.onLine('llm', `Downloading the model failed (${code})`)
      return this.refresh()
    }
    if (this.supervisor.isRunning(name)) return // a restart already runs the new one
    if (this.stopping.has(name) || code === 0) this.set(name, 'stopped')
    else this.set(name, 'failed', `exited (${code})`)
  }

  async refresh () {
    for (const name of Object.keys(this.states)) {
      const { state } = this.states[name]
      if (state === 'setup') continue
      const alive = this.supervisor.isRunning(name)
      const port = this.ports[name]
      const listening = port ? await isListening('127.0.0.1', port) : false
      if (name === 'server') {
        if (listening) this.set(name, 'running', 'in its own window')
        else if (state !== 'starting') this.set(name, 'stopped')
      } else if (port) {
        const pulling = name === 'llm' && this.supervisor.isRunning('llm-pull')
        if (listening) this.set(name, 'running', alive ? (pulling ? 'downloading the model' : '') : 'started outside MineBot')
        else if (alive) this.set(name, 'starting', name === 'basal' ? 'loading the model' : '')
        else if (state === 'running' || (state === 'starting' && name !== 'basal')) this.set(name, 'stopped')
      } else if (alive) {
        this.set(name, 'running')
      }
    }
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
