// The MineBot agent: lets `npm run play` or the MineBot panel on another PC install and start this PC's part of MineBot
// (config.json "roles", src/net/topology.js) and sends the output back there. It only ever runs MineBot's
// own services and setup steps, never commands sent over the network; paths and models come from this
// PC's config.json. Every connection must prove it knows agent.token, which never crosses the network
// (scripts/agentAuth.js). When the connection ends (Ctrl+C there, or the network), its services stop.
// Each connection runs in a fresh process (scripts/agentSession.js), so after a git pull the agent
// itself doesn't need a restart.
//   npm run agent             run in this console
//   npm run agent:install     start it hidden at every logon, and open the firewall for MineBot's
//                             ports to the other PCs (run that one as administrator)
// Output also goes to logs/agent.log.
const { execFileSync, fork, spawn } = require('child_process')
const fs = require('fs')
const net = require('net')
const os = require('os')
const path = require('path')
const { WebSocketServer } = require('ws')
const { readRawConfig, DEFAULTS } = require('../src/config')
const { findMachine, portOf, DEFAULT_BASAL_PORT, DEFAULT_LLM_PORT } = require('../src/net/topology')
const { queryOf } = require('../src/net/wsQuery')
const { serverHandshake, sessionKey, unseal } = require('../src/net/handshake')
const { tokenError, LOCAL_SETTINGS } = require('./agentAuth')

const ROOT = path.join(__dirname, '..')
const DEFAULT_AGENT_PORT = 8766
const LOG_FILE = path.join(ROOT, 'logs', 'agent.log')
const STARTUP_FILE = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'MineBot agent.vbs')

function localAddresses () {
  return Object.values(os.networkInterfaces()).flat().map(address => address.address)
}

function gitCommit () {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

function log (line) {
  console.log(line)
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true })
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`)
  } catch {}
}

// The models in this PC's config.json (LOCAL_SETTINGS without server.path): the panel on the other
// PC shows them, since they are what runs here.
function localModels () {
  try {
    const raw = readRawConfig()
    const models = {}
    for (const [section, name] of LOCAL_SETTINGS) {
      if (section !== 'server' && raw[section]?.[name] !== undefined) models[`${section}.${name}`] = raw[section][name]
    }
    return models
  } catch {
    return {}
  }
}

function agentSettings () {
  const raw = readRawConfig()
  const agent = raw.agent || {}
  const error = tokenError(agent.token)
  if (error) throw new Error(error)
  return { raw, port: agent.port || DEFAULT_AGENT_PORT, token: agent.token }
}

function serve () {
  const { port, token } = agentSettings()
  const server = new WebSocketServer({ port, maxPayload: 1024 * 1024 })
  let busy = false

  server.on('error', err => {
    log(err.code === 'EADDRINUSE' ? `Port ${port} is in use - is the agent already running?` : `Agent error: ${err.message}`)
    process.exit(1)
  })
  server.on('listening', () => log(`MineBot agent listening on port ${port}`))

  // Nothing runs until play.js has proved it knows agent.token (src/net/handshake.js).
  server.on('connection', (socket, req) => {
    const from = req.socket.remoteAddress
    serverHandshake(socket, {
      token,
      clientNonce: queryOf(req).get('nonce'),
      who: 'agent',
      client: 'play',
      onRefused: reason => log(`Refused a connection from ${from}: ${reason}`),
      onAuthenticated: ({ clientNonce, serverNonce }) => {
        if (busy) {
          socket.close(4000, 'another npm run play or MineBot panel is connected')
          return
        }
        busy = true
        startSession(socket, from, sessionKey(token, clientNonce, serverNonce))
      }
    })
  })

  function startSession (socket, from, key) {
    log(`npm run play or the panel connected from ${from}`)
    const session = fork(path.join(__dirname, 'agentSession.js'), { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
    session.stdout.on('data', data => log(`[session] ${String(data).trimEnd()}`))
    session.stderr.on('data', data => log(`[session] ${String(data).trimEnd()}`))
    session.on('message', message => {
      if (message.type === 'log') log(`[${message.name}] ${message.line}`)
      else if (message.type === 'exit') log(`[${message.name}] exited (${message.code})`)
      else if (message.type === 'failed') log(`${message.step} failed: ${message.message}`)
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message))
    })
    session.on('exit', () => {
      busy = false
      if (socket.readyState === socket.OPEN) socket.close()
    })
    // features: what this agent understands beyond `run` (the panel needs 'services'); settings: the
    // models this PC uses whatever the sender's config.json says, for the panel to show.
    socket.send(JSON.stringify({ type: 'hello', commit: gitCommit(), features: ['services'], settings: localModels() }))

    socket.on('message', data => {
      let message
      try {
        message = JSON.parse(data)
      } catch {
        return
      }
      if (message.type === 'run' || message.type === 'startService') {
        const { step, id, service, machine, config } = message
        let token
        try {
          token = unseal(key, message.token)
        } catch {
          socket.send(JSON.stringify({ type: 'failed', step, id, message: 'the voice-link token arrived damaged' }))
          return
        }
        session.send({ type: message.type, step, id, service, machine, config, token })
      } else if (message.type === 'watch') {
        session.send({ type: 'watch', machine: message.machine, config: message.config })
      } else if (message.type === 'stopService') {
        session.send({ type: 'stopService', id: message.id, service: message.service })
      } else if (message.type === 'mics') {
        session.send({ type: 'mics', id: message.id, seconds: message.seconds })
      } else if (message.type === 'stop') {
        session.send({ type: 'stop' })
      }
    })
    socket.on('close', () => {
      log(`${from} disconnected - stopping this PC's services`)
      if (session.connected) session.send({ type: 'stop' })
    })
  }
}

// --- npm run agent:install ---------------------------------------------------------

function isAdmin () {
  try {
    execFileSync('net', ['session'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function install () {
  const { raw, port } = agentSettings()

  // A hidden window at logon: the agent runs in the user's session, so it can use the microphone,
  // the speakers and the GPU like a process started by hand.
  const node = process.execPath.replace(/"/g, '""')
  const script = path.join(__dirname, 'agent.js').replace(/"/g, '""')
  fs.writeFileSync(STARTUP_FILE, `CreateObject("WScript.Shell").Run """${node}"" ""${script}""", 0, False\r\n`)
  console.log(`Autostart at logon: ${STARTUP_FILE}`)

  // MineBot's ports, open only to the other PCs. Which service listens where follows the roles,
  // and those may change, so every PC gets all of them.
  const others = []
  if (raw.machines) {
    const me = findMachine(raw, { addresses: localAddresses(), hostname: os.hostname(), override: process.env.MINEBOT_MACHINE })
    for (const [id, machine] of Object.entries(raw.machines)) if (id !== me) others.push(machine.host)
  }
  const remote = others.length && others.every(host => net.isIP(host)) ? others.join(',') : 'LocalSubnet'
  const rules = [
    ['MineBot agent', port],
    ['MineBot voice link', raw.voice?.port || DEFAULTS.voice.port],
    ['MineBot Basal', portOf(raw.decision?.basalUrl, DEFAULT_BASAL_PORT)],
    ['MineBot LLM', raw.llm?.port || DEFAULT_LLM_PORT]
  ]
  const commands = rules.map(([name, rulePort]) =>
    `Remove-NetFirewallRule -DisplayName '${name}' -ErrorAction SilentlyContinue; ` +
    `New-NetFirewallRule -DisplayName '${name}' -Direction Inbound -Protocol TCP -LocalPort ${rulePort} -RemoteAddress ${remote} -Action Allow | Out-Null`)
  if (isAdmin()) {
    execFileSync('powershell', ['-NoProfile', '-Command', commands.join('; ')], { stdio: 'inherit' })
    console.log(`Firewall: ports ${rules.map(rule => rule[1]).join(', ')} open to ${remote}`)
  } else {
    console.log('Not running as administrator - the firewall rules were skipped. Run this again as administrator, or run these in an administrator PowerShell:')
    for (const command of commands) console.log(`  ${command}`)
  }

  spawn('wscript.exe', [STARTUP_FILE], { detached: true, stdio: 'ignore' }).unref()
  console.log(`Agent started in the background on port ${port} (if it was running already, the old one keeps going); output in ${path.relative(ROOT, LOG_FILE)}`)
}

if (process.argv.includes('--install')) install()
else serve()
