// A connection to the MineBot agent on another PC (scripts/agent.js), used by `npm run play` and the
// MineBot panel. agent.token itself never crosses the network: both sides prove they know it
// (scripts/agentAuth.js), and nothing is sent to an agent that couldn't.
const { tokenError, newNonce, isNonce, proof, proofMatches, sessionKey, seal } = require('../src/net/handshake')
const { machineName } = require('../src/net/topology')

const DEFAULT_AGENT_PORT = 8766
const CONNECT_TIMEOUT_MS = 5000

class AgentClient {
  // onMessage(message) for everything after the agent's hello; onClose() when an open connection ends.
  constructor (raw, id, { onMessage = () => {}, onClose = () => {} } = {}) {
    this.raw = raw
    this.id = id
    this.name = machineName(raw, id)
    this.host = raw.machines[id].host
    this.port = raw.agent?.port || DEFAULT_AGENT_PORT
    this.onMessage = onMessage
    this.onClose = onClose
    this.connected = false
    this.key = null
  }

  // Resolves with the agent's hello: { commit, features, settings }.
  connect () {
    const WebSocket = require('ws')
    const token = this.raw.agent?.token
    const error = tokenError(token)
    if (error) return Promise.reject(new Error(error))
    const ownNonce = newNonce()
    const unreachable = `Can't reach the MineBot agent on ${this.name} (${this.host}:${this.port}). ` +
      'Is that PC on and logged in? Set it up once there with npm run agent:install (as administrator).'
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(`ws://${this.host}:${this.port}/?nonce=${ownNonce}`, { handshakeTimeout: CONNECT_TIMEOUT_MS })
      this.socket = socket
      socket.on('unexpected-response', (req, res) => reject(new Error(res.statusCode === 401
        ? `The agent on ${this.name} refused the connection: it runs an older MineBot - git pull there and restart the agent (or log off and on)`
        : `The agent on ${this.name} answered HTTP ${res.statusCode}`)))
      socket.on('error', () => reject(new Error(unreachable)))
      socket.on('close', (code, reason) => {
        if (code === 4000) return reject(new Error(`The agent on ${this.name} is busy: ${reason}`))
        if (code === 4001) return reject(new Error(`The agent on ${this.name} refused the connection: ${reason} (agent.token must be the same in both config.json files)`))
        if (!this.connected) return reject(new Error(unreachable))
        this.connected = false
        this.onClose()
      })
      socket.on('message', data => {
        let message
        try {
          message = JSON.parse(data)
        } catch {
          return
        }
        if (!this.key) {
          if (message.type !== 'challenge' || !isNonce(message.nonce) ||
              !proofMatches(proof(token, 'agent', ownNonce, message.nonce), message.proof)) {
            socket.terminate()
            return reject(new Error(`What answers at ${this.host}:${this.port} doesn't know agent.token - nothing was sent to it. ` +
              'Is the token the same in both config.json files, and MineBot up to date on both PCs (git pull, then restart the agent there)?'))
          }
          this.key = sessionKey(token, ownNonce, message.nonce)
          socket.send(JSON.stringify({ type: 'auth', proof: proof(token, 'play', ownNonce, message.nonce) }))
          return
        }
        if (message.type === 'hello') {
          this.connected = true
          this.hello = message
          resolve(message)
        } else {
          this.onMessage(message)
        }
      })
    })
  }

  // The voice-link token, sealed for this connection: agent.token and voice.token stay here.
  seal (text) {
    return seal(this.key, text)
  }

  send (message) {
    if (this.socket?.readyState === 1) this.socket.send(JSON.stringify(message))
  }

  close () {
    if (this.socket?.readyState === 1) this.socket.close()
    else this.socket?.terminate()
  }
}

module.exports = { AgentClient, DEFAULT_AGENT_PORT }
