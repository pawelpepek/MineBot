// Starts MineBot on every PC at once, with prefixed output; Ctrl+C stops it everywhere (the Minecraft
// server keeps running in its own window).
//   npm run play                 install what's missing, then start
//   npm run setup                only install, on every PC
//   npm run play -- --no-setup   start without checking the installation
// With "machines" and "roles" in config.json (doc/architecture.md#machines) it starts this PC's part
// itself and the other PCs' parts through their agents (scripts/agent.js, `npm run agent:install`).
// Without them everything runs on this PC, as before: the bot, plus the voice service (or only the
// recognizer when voice.remote) and basal-serve when they are set up.
// The bot doesn't depend on the helpers: if one dies, the bot keeps playing without it, and until
// Basal is ready (or if it fails) the rules decide (doc/architecture.md#processes).
const { execFileSync } = require('child_process')
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { loadConfig, readRawConfig } = require('../src/config')
const { hasTopology, topologyErrors, applyTopology, servicesFor, machinesInUse, findMachine, machineName } = require('../src/net/topology')
const { ROOT, VOICE_PYTHON, BASAL_SERVE, Supervisor, startService } = require('./services')
const { setup } = require('./setup')
const { withoutSecrets } = require('./agentAuth')
const { AgentClient } = require('./agentClient')

const args = process.argv.slice(2)
const setupOnly = args.includes('--setup-only')
const skipSetup = args.includes('--no-setup')

let stopping = false
const stoppers = []

function stopAll (code = 0) {
  if (stopping) return
  stopping = true
  for (const stop of stoppers) stop()
  setTimeout(() => process.exit(code), 1500)
}

process.on('SIGINT', () => stopAll())
process.on('SIGTERM', () => stopAll())

function fail (message) {
  if (stopping) return
  console.log(`\x1b[31m${message}\x1b[0m`)
  playLog?.write(`${new Date().toISOString()} ${message}\n`)
  stopAll(1)
}

// Every service line also goes to logs/play.log with the time, so a session can be read back
// afterwards (pathfinder errors, what the bot said); the previous run's log is kept as play.1.log.
const PLAY_LOG = path.join(ROOT, 'logs', 'play.log')
let playLog = null

function openPlayLog () {
  try {
    fs.mkdirSync(path.dirname(PLAY_LOG), { recursive: true })
    if (fs.existsSync(PLAY_LOG)) fs.renameSync(PLAY_LOG, PLAY_LOG.replace(/\.log$/, '.1.log'))
    playLog = fs.createWriteStream(PLAY_LOG)
    playLog.on('error', () => { playLog = null }) // logging must never stop the bot
  } catch {}
}

function logLine (text) {
  console.log(text)
  playLog?.write(`${new Date().toISOString()} ${text}\n`)
}

// Output and exits of one PC's services, local or reported by an agent.
function reporter (prefix) {
  return {
    onLine: (name, line) => logLine(`[${prefix(name)}] ${line}`),
    onExit: (name, code, critical) => {
      logLine(`[${prefix(name)}] exited (${code})`)
      if (critical) stopAll()
      else if (!stopping && code !== 0) logLine(`[${prefix(name)}] MineBot keeps running without ${name}; restart npm run play to get it back`)
    }
  }
}

function localSupervisor (prefix) {
  const supervisor = new Supervisor(reporter(prefix))
  stoppers.push(() => supervisor.stopAll())
  return supervisor
}

// --- One PC (no "roles" in config.json) ------------------------------------------------

async function singlePc () {
  const config = loadConfig()
  const { voice, decision } = config
  let voiceHere = voice.enabled
  if (voiceHere && !fs.existsSync(VOICE_PYTHON)) {
    console.log('Voice not set up - see "Voice" in doc/setup.md. Starting without it.')
    voiceHere = false
  }
  let basalHere = decision.engine === 'basal' && decision.startBasal
  if (basalHere && !fs.existsSync(BASAL_SERVE)) {
    console.log('Basal not set up - see "Basal" in doc/setup.md. The bot decides with the rules.')
    basalHere = false
  }
  // voice.remote: the voice service runs on the player's PC, this PC only recognizes its speech.
  const services = ['bot', voiceHere && (voice.remote ? 'recognizer' : 'voice'), basalHere && 'basal'].filter(Boolean)
  const supervisor = localSupervisor(name => name)
  const log = line => console.log(line)
  for (const name of services) await startService(name, { raw: config, config, supervisor, log, passConfig: false })
}

// --- Several PCs ----------------------------------------------------------------------

function gitCommit () {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

// Another PC's part, through its agent.
class Remote {
  constructor (raw, id, prefix) {
    this.raw = raw
    this.report = reporter(prefix)
    this.pending = null
    this.client = new AgentClient(raw, id, {
      onMessage: message => {
        if (message.type === 'log') this.report.onLine(message.name, message.line)
        else if (message.type === 'exit') this.report.onExit(message.name, message.code, message.critical)
        else if (message.type === 'done') this.pending?.resolve()
        else if (message.type === 'failed') this.pending?.reject(new Error(`${this.name}: ${message.message}`))
      },
      onClose: () => {
        this.pending?.reject(new Error(`Lost the connection to ${this.name}`))
        if (!stopping) {
          console.log(`[${this.name}] connection lost - stopping MineBot`)
          stopAll(1)
        }
      }
    })
    this.name = this.client.name
  }

  connect () {
    return this.client.connect()
  }

  run (step, token) {
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject }
      // the voice-link token sealed; agent.token and voice.token stay here
      this.client.send({ type: 'run', step, machine: this.client.id, config: withoutSecrets(this.raw), token: this.client.seal(token) })
    })
  }

  stop () {
    this.client.send({ type: 'stop' })
    this.client.close()
  }
}

async function severalPcs (raw) {
  const errors = topologyErrors(raw)
  if (errors.length) return fail(`config.json: ${errors.join('; ')}`)

  const addresses = Object.values(os.networkInterfaces()).flat().map(address => address.address)
  const here = findMachine(raw, { addresses, hostname: os.hostname(), override: process.env.MINEBOT_MACHINE })
  if (!here) {
    const own = addresses.filter(address => !address.includes(':')).join(', ')
    return fail(`This PC is none of config.json "machines" - put one of its addresses (${own}) or its name (${os.hostname()}) as its host there.`)
  }

  // For the voice link across the LAN: voice.token, or a random one per run; every PC gets the same
  // (the other PCs sealed, through their agents).
  const token = raw.voice?.token || crypto.randomBytes(16).toString('hex')
  const used = machinesInUse(raw, here)
  const several = used.length > 1
  const prefixFor = id => name => several ? `${machineName(raw, id)}/${name}` : name

  console.log('MineBot:')
  for (const id of used) {
    const where = id === here ? 'this PC' : raw.machines[id].host
    console.log(`  ${machineName(raw, id)} (${where}): ${servicesFor(raw, id).join(', ')}`)
  }

  const commit = gitCommit()
  const parts = []
  for (const id of used) {
    if (id === here) {
      const config = applyTopology(raw, id, { token })
      const supervisor = localSupervisor(prefixFor(id))
      let stepName = 'setup'
      const log = line => console.log(`[${prefixFor(id)(stepName)}] ${line}`)
      parts.push({
        id,
        run: async step => {
          stepName = step
          const services = servicesFor(raw, id)
          if (step === 'setup') return setup(services, config, { log, interactive: true })
          for (const name of services) await startService(name, { raw, config, supervisor, log, passConfig: true })
        }
      })
    } else {
      const remote = new Remote(raw, id, prefixFor(id))
      stoppers.push(() => remote.stop())
      const hello = await remote.connect()
      if (commit && hello.commit && hello.commit !== commit) {
        console.log(`\x1b[33m${remote.name} has another version of MineBot (${hello.commit}, here ${commit}) - git pull on both PCs.\x1b[0m`)
      }
      parts.push({ id, run: step => remote.run(step, token) })
    }
  }

  if (!skipSetup) {
    console.log('Checking the installation...')
    // This PC first: its setup may ask questions (the Minecraft EULA), which the other PCs' output would bury.
    const [first, ...rest] = parts
    if (first.id === here) await first.run('setup')
    await Promise.all((first.id === here ? rest : parts).map(part => part.run('setup')))
    if (setupOnly) {
      console.log('Everything is installed.')
      return stopAll()
    }
  }

  // The server's PC first, so the bot finds the server running.
  const order = [...parts].sort((a, b) => (servicesFor(raw, b.id).includes('server')) - (servicesFor(raw, a.id).includes('server')))
  for (const part of order) await part.run('start')
  console.log('MineBot is running. Ctrl+C stops it (the Minecraft server keeps running).')
}

async function main () {
  if (!setupOnly) openPlayLog()
  const raw = readRawConfig()
  if (hasTopology(raw)) await severalPcs(raw)
  else if (setupOnly) console.log('npm run setup needs "machines" and "roles" in config.json - see config.example.json.')
  else await singlePc()
}

main().catch(err => fail(err.message))
