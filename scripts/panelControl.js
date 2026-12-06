// The MineBot panel's logic (scripts/panel.js is its window and HTTP side): which PC runs which
// service (config.json "roles"), starting and stopping each one on this PC (scripts/serviceHost.js) or
// on another PC through its agent (scripts/agentLinks.js), the microphones of the PC with the
// microphone, the settings it may change in config.json (scripts/panelSettings.js), and every PC's
// GPU (scripts/gpuHistory.js).
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { applyTopology, servicesFor, findMachine, machineName } = require('../src/net/topology')
const { withoutSecrets } = require('./agentAuth')
const { AgentLinks } = require('./agentLinks')
const { ServiceHost } = require('./serviceHost')
const { watchGpu } = require('./gpuMonitor')
const { GpuHistory } = require('./gpuHistory')
const { SERVICES, machineOf, withTopology, applyChanges, settingsOf, relevantConfig, formatConfig } = require('./panelSettings')

const MAX_LOG = 2000
// Changing these restarts a running voice service at once: switching the microphone should just work.
const VOICE_LIVE = ['voice.inputDevice', 'voice.mode', 'voice.pushToTalkKey', 'voice.vadThreshold', 'voice.headphones']
// Which service's PC decides each model (the agent there uses its own config.json for them).
const MODEL_SERVICE = { 'llm.model': 'llm', 'decision.basalModel': 'basal', 'voice.whisperModel': 'whisper', 'voice.tts': 'voice', 'voice.piperVoice': 'voice', 'voice.wilgaVoice': 'voice' }

// An agent's model settings ({ 'voice.tts': 'wilga', ... }) as a config.json would hold them.
function rawOf (settings) {
  const raw = {}
  for (const [key, value] of Object.entries(settings)) {
    const [section, name] = key.split('.')
    raw[section] = { ...raw[section], [name]: value }
  }
  return raw
}

function localAddresses () {
  return Object.values(os.networkInterfaces()).flat().map(address => address.address)
}

class PanelController {
  // onChange() after any state change; onLog(entry) for every output line; onGpu(machine, gpu) for
  // every GPU reading (gpu: { index, name, memoryTotal, time, load, memoryUsed, temperature } or { error }).
  constructor ({ configPath, logPath, onChange = () => {}, onLog = () => {}, onGpu = () => {} }) {
    this.configPath = configPath
    this.onChange = onChange
    this.onLog = onLog
    this.logs = []
    this.gpu = new GpuHistory({ onSample: onGpu })
    this.states = {} // machine id → service → { state, detail }
    this.startedWith = {} // service → the relevant config it was started with
    this.agents = new AgentLinks({
      config: () => this.raw,
      label: id => this.machineLabel(id),
      log: line => this.log('panel', line),
      onMessage: (id, message) => this.fromAgent(id, message),
      onLost: id => { this.states[id] = {} },
      changed: () => this.changed()
    })
    this.openLog(logPath)
    this.load()
    this.token = this.raw.voice?.token || crypto.randomBytes(16).toString('hex')
    this.host = new ServiceHost({
      onLine: (name, line) => this.log(`${this.machineLabel(this.here)}/${name}`, line),
      onState: (name, state, detail) => this.setState(this.here, name, state, detail)
    })
    this.stopGpu = watchGpu(sample => this.gpu.record(this.here, sample), { onError: error => this.gpu.record(this.here, { error }) })
    this.syncMachines()
  }

  // Every PC's GPU readings kept, for a page that just opened.
  gpuHistory () {
    return this.gpu.all(id => this.machineLabel(id))
  }

  // --- config.json ------------------------------------------------------------------

  readFile () {
    if (!fs.existsSync(this.configPath)) throw new Error(`Missing ${this.configPath} - copy config.example.json to config.json first`)
    return JSON.parse(fs.readFileSync(this.configPath, 'utf8'))
  }

  load () {
    const { raw, assumed } = withTopology(this.readFile(), os.hostname())
    const here = findMachine(raw, { addresses: localAddresses(), hostname: os.hostname(), override: process.env.MINEBOT_MACHINE })
    if (!here) {
      const own = localAddresses().filter(address => !address.includes(':') && address !== '127.0.0.1').join(', ')
      throw new Error(`This PC is none of config.json "machines" - put one of its addresses (${own}) or its name (${os.hostname()}) as its host there`)
    }
    this.raw = raw
    this.assumed = assumed
    this.here = here
  }

  // Applies the panel's changes to config.json as it is on disk now (it may have been edited meanwhile).
  saveSettings (changes) {
    if (!changes || typeof changes !== 'object' || Array.isArray(changes) || !Object.keys(changes).length) throw new Error('No changes')
    const { raw: current, assumed } = withTopology(this.readFile(), os.hostname())
    const next = applyChanges(current, changes)
    const rolesChanged = Object.keys(changes).some(key => key.startsWith('roles.'))
    const toWrite = structuredClone(next)
    if (assumed && !rolesChanged) {
      delete toWrite.machines
      delete toWrite.roles
    }
    fs.writeFileSync(this.configPath, formatConfig(toWrite) + '\n')
    this.log('panel', `config.json: ${Object.entries(changes).map(([key, value]) => `${key} = ${JSON.stringify(value)}`).join(', ')}`)
    this.load()
    this.syncMachines()
    if (Object.keys(changes).some(key => VOICE_LIVE.includes(key)) && this.isRunning('voice')) {
      this.restartService('voice').catch(err => this.log('panel', `Restarting the microphone failed: ${err.message}`))
    }
    this.changed()
  }

  // --- machines -----------------------------------------------------------------------

  machineLabel (id) {
    return this.raw.machines[id] ? machineName(this.raw, id) : id
  }

  configFor (machine) {
    return applyTopology(this.raw, machine, { token: this.token })
  }

  // Watches this PC's services and connects to the agents of the other PCs that run something.
  syncMachines () {
    this.host.watch(servicesFor(this.raw, this.here), this.configFor(this.here)).catch(() => {})
    this.agents.sync(Object.keys(this.raw.machines).filter(id => id !== this.here && servicesFor(this.raw, id).length > 0))
  }

  // Connects to the agent on that PC again (/api/reconnect).
  connect (id) {
    this.agents.connect(id)
  }

  // What an agent reports: its services' output and states, and its GPU.
  fromAgent (id, message) {
    if (message.type === 'log') this.log(`${this.machineLabel(id)}/${message.name}`, message.line)
    else if (message.type === 'state') this.setState(id, message.name, message.state, message.detail)
    else if (message.type === 'gpu') this.gpu.record(id, message.error ? { error: message.error } : message.sample)
  }

  // --- services -----------------------------------------------------------------------

  setState (machine, service, state, detail) {
    this.states[machine] = { ...this.states[machine], [service]: { state, detail } }
    if (state === 'stopped' || state === 'failed') delete this.startedWith[service]
    this.changed()
  }

  stateOf (service) {
    const machine = machineOf(this.raw, service)
    return (machine && this.states[machine]?.[service]) || { state: 'stopped', detail: '' }
  }

  isRunning (service) {
    return ['setup', 'starting', 'running', 'stopping'].includes(this.stateOf(service).state)
  }

  async startService (service) {
    const machine = machineOf(this.raw, service)
    if (!machine) throw new Error(`${service} is off in the roles`)
    const config = this.configFor(machine)
    this.startedWith[service] = JSON.stringify(relevantConfig(config, service))
    this.log('panel', `Starting ${service} on ${this.machineLabel(machine)}`)
    if (machine === this.here) return this.host.start(service, { raw: this.raw, config })
    const token = this.agents.seal(machine, this.token) // null when not connected: request() refuses then
    await this.agents.request(machine, { type: 'startService', service, machine, config: withoutSecrets(this.raw), token })
  }

  async stopService (service) {
    const machine = machineOf(this.raw, service)
    if (!machine) return
    this.log('panel', `Stopping ${service} on ${this.machineLabel(machine)}`)
    if (machine === this.here) await this.host.stop(service)
    else await this.agents.request(machine, { type: 'stopService', service })
    delete this.startedWith[service]
  }

  async restartService (service) {
    await this.stopService(service)
    await this.startService(service)
  }

  // In start order, the server first so the bot finds it; one that fails doesn't stop the rest.
  async startAll () {
    for (const { service } of SERVICES) {
      if (!machineOf(this.raw, service) || this.isRunning(service)) continue
      try {
        await this.startService(service)
      } catch (err) {
        this.log('panel', `${service}: ${err.message}`)
      }
    }
  }

  // Everything but the Minecraft server, which keeps running in its own window.
  async stopAll () {
    for (const { service } of [...SERVICES].reverse()) {
      if (service === 'server' || !this.isRunning(service)) continue
      try {
        await this.stopService(service)
      } catch (err) {
        this.log('panel', `${service}: ${err.message}`)
      }
    }
  }

  // The input devices on the microphone's PC, with levels when seconds > 0.
  async mics (seconds = 0) {
    const machine = this.raw.roles.microphone
    if (!machine) throw new Error('The microphone is off in the roles')
    if (machine === this.here) return (await this.host.mics({ seconds })).devices
    return (await this.agents.request(machine, { type: 'mics', seconds })).devices
  }

  // --- what the page shows ------------------------------------------------------------

  snapshot () {
    const { raw } = this
    const machines = Object.keys(raw.machines).map(id => ({
      id,
      name: this.machineLabel(id),
      host: raw.machines[id].host,
      here: id === this.here,
      used: servicesFor(raw, id).length > 0,
      status: id === this.here ? 'here' : this.agents.status(id) || 'unused',
      error: this.agents.error(id)
    }))
    const services = SERVICES.map(row => {
      const machine = machineOf(raw, row.service)
      const { state, detail } = this.stateOf(row.service)
      const started = this.startedWith[row.service]
      return {
        ...row,
        role: row.role,
        assigned: raw.roles[row.role] ?? null,
        machine,
        state,
        detail,
        inVoice: row.service === 'recognizer' && !machine && Boolean(raw.roles.whisper) && raw.roles.whisper === raw.roles.microphone,
        stale: Boolean(started && machine && started !== JSON.stringify(relevantConfig(this.configFor(machine), row.service)))
      }
    })
    // A model is set in the config.json of the PC that runs it: the other PC's value is shown read-only.
    const models = {}
    for (const [key, role] of Object.entries(MODEL_SERVICE)) {
      const machine = raw.roles[role === 'whisper' ? 'whisper' : role === 'voice' ? 'microphone' : role]
      if (machine && machine !== this.here) {
        // A connected agent leaves out what its config.json doesn't set: that is the default there.
        const connected = this.agents.status(machine) === 'connected'
        const value = connected ? settingsOf(rawOf(this.agents.settings(machine)))[key] : null
        models[key] = { machine: this.machineLabel(machine), value }
      }
    }
    return {
      here: this.here,
      assumed: this.assumed,
      machines,
      services,
      settings: settingsOf(raw),
      models
    }
  }

  // --- output -------------------------------------------------------------------------

  openLog (logPath) {
    try {
      fs.mkdirSync(path.dirname(logPath), { recursive: true })
      if (fs.existsSync(logPath)) fs.renameSync(logPath, logPath.replace(/\.log$/, '.1.log'))
      this.logFile = fs.createWriteStream(logPath)
      this.logFile.on('error', () => { this.logFile = null })
    } catch {
      this.logFile = null
    }
  }

  log (source, line) {
    const entry = { time: Date.now(), source, line }
    this.logs.push(entry)
    if (this.logs.length > MAX_LOG) this.logs.splice(0, this.logs.length - MAX_LOG)
    this.logFile?.write(`${new Date(entry.time).toISOString()} [${source}] ${line}\n`)
    this.onLog(entry)
  }

  changed () {
    clearTimeout(this.changeTimer)
    this.changeTimer = setTimeout(() => this.onChange(), 50)
  }

  // Stops this PC's services and disconnects the agents, which stop theirs.
  shutdown () {
    this.stopGpu()
    this.host.close()
    this.agents.close()
  }
}

module.exports = { PanelController }
