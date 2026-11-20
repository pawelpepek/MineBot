// The MineBot agent: lets `npm run play` on another PC install and start this PC's part of MineBot
// (config.json "roles", src/topology.js) and sends the output back there. It only ever runs MineBot's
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
const { findMachine, portOf, DEFAULT_BASAL_PORT, DEFAULT_LLM_PORT } = require('../src/topology')
const { queryOf } = require('../src/wsQuery')
const { tokenError, newNonce, isNonce, proof, proofMatches, sessionKey, unseal } = require('./agentAuth')

const ROOT = path.join(__dirname, '..')
const DEFAULT_AGENT_PORT = 8766
const AUTH_TIMEOUT_MS = 10000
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

  // The handshake: play.js connects with ?nonce=, the agent answers with its own nonce and its proof,
  // play.js checks it and sends its proof. Only then does anything run.
  server.on('connection', (socket, req) => {
    const from = req.socket.remoteAddress
    const playNonce = queryOf(req).get('nonce')
    if (!isNonce(playNonce)) {
      log(`Refused a connection from ${from}: no handshake (npm run play there is older - git pull on both PCs)`)
      socket.close(4001, 'no handshake: git pull on both PCs, then restart the agent')
      return
    }
    const agentNonce = newNonce()
    const timer = setTimeout(() => socket.terminate(), AUTH_TIMEOUT_MS)
    socket.once('close', () => clearTimeout(timer))
    socket.once('message', data => {
      clearTimeout(timer)
      let message = null
      try {
        message = JSON.parse(data)
      } catch {}
      if (message?.type !== 'auth' || !proofMatches(proof(token, 'play', playNonce, agentNonce), message.proof)) {
        log(`Refused a connection from ${from}: wrong agent.token`)
        socket.close(4001, 'wrong agent.token')
        return
      }
      if (busy) {
        socket.close(4000, 'another npm run play is connected')
        return
      }
      busy = true
      startSession(socket, from, sessionKey(token, playNonce, agentNonce))
    })
    socket.send(JSON.stringify({ type: 'challenge', nonce: agentNonce, proof: proof(token, 'agent', playNonce, agentNonce) }))
  })

  function startSession (socket, from, key) {
    log(`npm run play connected from ${from}`)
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
    socket.send(JSON.stringify({ type: 'hello', commit: gitCommit() }))

    socket.on('message', data => {
      let message
      try {
        message = JSON.parse(data)
      } catch {
        return
      }
      if (message.type === 'run') {
        const { step, machine, config } = message
        let token
        try {
          token = unseal(key, message.token)
        } catch {
          socket.send(JSON.stringify({ type: 'failed', step, message: 'the voice-link token arrived damaged' }))
          return
        }
        session.send({ type: 'run', step, machine, config, token })
      } else if (message.type === 'stop') {
        session.send({ type: 'stop' })
      }
    })
    socket.on('close', () => {
      log(`npm run play from ${from} disconnected - stopping this PC's services`)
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
