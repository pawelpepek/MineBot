// One `npm run play` connection to the agent (scripts/agent.js), in its own process: it loads the
// code fresh, so a git pull takes effect without restarting the agent. Talks to the agent over IPC:
//   ← {type: 'run', step: 'setup' | 'start', machine, config, token}, {type: 'stop'}
//   → {type: 'log', name, line}, {type: 'exit', name, code, critical}, {type: 'done' | 'failed', step, message}
// The roles and the game settings come from the sender's config; paths and models from this PC's
// config.json (LOCAL_SETTINGS in scripts/agentAuth.js).
const os = require('os')
const { readRawConfig } = require('../src/config')
const { applyTopology, servicesFor, findMachine } = require('../src/topology')
const { withLocalSettings } = require('./agentAuth')
const { Supervisor, startService } = require('./services')
const { setup } = require('./setup')

const send = message => { if (process.connected) process.send(message) }
const supervisor = new Supervisor({
  onLine: (name, line) => send({ type: 'log', name, line }),
  onExit: (name, code, critical) => send({ type: 'exit', name, code, critical })
})

function localAddresses () {
  return Object.values(os.networkInterfaces()).flat().map(address => address.address)
}

let warned = false

async function run ({ step, machine, config: remote, token }) {
  try {
    const log = line => send({ type: 'log', name: step, line })
    const { config: raw, differences } = withLocalSettings(remote, readRawConfig())
    if (differences.length && !warned) {
      warned = true
      log(`Using this PC's config.json for ${differences.join(', ')} - the sender's differs; copy one config.json to both PCs`)
    }
    const me = findMachine(raw, { addresses: localAddresses(), hostname: os.hostname(), override: process.env.MINEBOT_MACHINE })
    if (me && me !== machine) throw new Error(`this PC is ${me} in the sender's config.json, not ${machine}`)
    const services = servicesFor(raw, machine)
    const config = applyTopology(raw, machine, { token })
    if (step === 'setup') {
      await setup(services, config, { log })
    } else if (step === 'start') {
      for (const name of services) await startService(name, { raw, config, supervisor, log, passConfig: true })
    } else {
      throw new Error(`unknown step ${step}`)
    }
    send({ type: 'done', step })
  } catch (err) {
    send({ type: 'failed', step, message: err.message })
  }
}

function stop () {
  supervisor.stopAll()
  setTimeout(() => process.exit(0), 1500)
}

process.on('message', message => {
  if (message.type === 'run') run(message)
  else if (message.type === 'stop') stop()
})
process.on('disconnect', stop)
