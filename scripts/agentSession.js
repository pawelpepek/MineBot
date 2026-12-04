// One connection to the agent (scripts/agent.js) from `npm run play` or the MineBot panel, in its own
// process: it loads the code fresh, so a git pull takes effect without restarting the agent. Talks to
// the agent over IPC:
//   ← {type: 'run', step: 'setup' | 'start', machine, config, token}, {type: 'stop'}     (npm run play)
//   ← {type: 'watch', machine, config}, {type: 'startService', id, service, machine, config, token},
//     {type: 'stopService', id, service}, {type: 'mics', id, seconds}                     (the panel)
//   → {type: 'log', name, line}, {type: 'exit', name, code, critical}, {type: 'state', name, state, detail},
//     {type: 'done' | 'failed', step, id, message}, {type: 'mics', id, devices},
//     {type: 'gpu', sample} | {type: 'gpu', error} every 2 s once watched (scripts/gpuMonitor.js)
// Only the services the roles give this PC ever start (src/net/topology.js servicesFor). The roles and the
// game settings come from the sender's config; paths and models from this PC's config.json
// (LOCAL_SETTINGS in scripts/agentAuth.js).
const os = require('os')
const { readRawConfig } = require('../src/config')
const { applyTopology, servicesFor, findMachine } = require('../src/net/topology')
const { withLocalSettings } = require('./agentAuth')
const { ServiceHost } = require('./serviceHost')
const { watchGpu } = require('./gpuMonitor')
const { setup } = require('./setup')

const send = message => { if (process.connected) process.send(message) }
const host = new ServiceHost({
  onLine: (name, line) => send({ type: 'log', name, line }),
  onState: (name, state, detail) => send({ type: 'state', name, state, detail }),
  onExit: (name, code, critical) => send({ type: 'exit', name, code, critical })
})

function localAddresses () {
  return Object.values(os.networkInterfaces()).flat().map(address => address.address)
}

let warned = false

// The sender's config made this PC's: { raw, services, config }.
function prepare ({ machine, config: remote, token }, log) {
  const { config: raw, differences } = withLocalSettings(remote, readRawConfig())
  if (differences.length && !warned) {
    warned = true
    log(`Using this PC's config.json for ${differences.join(', ')} - the sender's differs; copy one config.json to both PCs`)
  }
  const me = findMachine(raw, { addresses: localAddresses(), hostname: os.hostname(), override: process.env.MINEBOT_MACHINE })
  if (me && me !== machine) throw new Error(`this PC is ${me} in the sender's config.json, not ${machine}`)
  return { raw, services: servicesFor(raw, machine), config: applyTopology(raw, machine, { token }) }
}

async function run (message) {
  const { step } = message
  try {
    const log = line => send({ type: 'log', name: step, line })
    const { raw, services, config } = prepare(message, log)
    if (step === 'setup') {
      await setup(services, config, { log })
    } else if (step === 'start') {
      for (const name of services) await host.start(name, { raw, config, install: false, log })
    } else {
      throw new Error(`unknown step ${step}`)
    }
    send({ type: 'done', step })
  } catch (err) {
    send({ type: 'failed', step, message: err.message })
  }
}

// The panel's requests answer with done/failed carrying their id.
async function answer (id, work) {
  try {
    const result = await work()
    send({ type: 'done', id, ...result })
  } catch (err) {
    send({ type: 'failed', id, message: err.message })
  }
}

let stopGpu = null

// The panel watches: report the states of this PC's services, and its GPU for the panel's chart.
async function watch (message) {
  if (!stopGpu) {
    stopGpu = watchGpu(sample => send({ type: 'gpu', sample }), { onError: error => send({ type: 'gpu', error }) })
  }
  const { services, config } = prepare(message, line => send({ type: 'log', name: 'agent', line }))
  return host.watch(services, config)
}

function startOne (message) {
  const { service } = message
  return answer(message.id, async () => {
    const log = line => send({ type: 'log', name: service, line })
    const { raw, services, config } = prepare(message, log)
    if (!services.includes(service)) throw new Error(`${service} is not this PC's part in the roles`)
    await host.watch(services, config)
    await host.start(service, { raw, config, log })
  })
}

function stop () {
  stopGpu?.()
  host.close()
  setTimeout(() => process.exit(0), 1500)
}

process.on('message', message => {
  if (message.type === 'run') run(message)
  else if (message.type === 'stop') stop()
  else if (message.type === 'watch') watch(message).catch(err => send({ type: 'log', name: 'agent', line: err.message }))
  else if (message.type === 'startService') startOne(message)
  else if (message.type === 'stopService') answer(message.id, () => host.stop(message.service))
  else if (message.type === 'mics') answer(message.id, async () => ({ devices: (await host.mics({ seconds: Number(message.seconds) || 0 })).devices }))
})
process.on('disconnect', stop)
