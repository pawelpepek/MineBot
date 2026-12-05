const { withoutSecrets } = require('./agentAuth')
const { AgentClient } = require('./agentClient')

const RETRY_MS = 15000

// The panel's connections to the agents of the other PCs (scripts/agent.js): connecting and
// reconnecting every RETRY_MS, telling each which services of config.json to watch, and requests
// that wait for the agent's answer. What an agent reports is the panel's (onMessage).
//   config()                 config.json as the panel has it now
//   label(id)                a PC's name, for the log
//   log(line)                the panel's own log line
//   onMessage(id, message)   an agent's log line, service state or GPU reading
//   onLost(id)               the connection is gone: what that PC ran is unknown now
//   changed()                anything the page shows changed
class AgentLinks {
  constructor ({ config, label, log, onMessage, onLost = () => {}, changed = () => {} }) {
    Object.assign(this, { config, label, log, onMessage, onLost, changed })
    this.remotes = {} // machine id → { client, status, error, lastError, settings, pending, retry }
    this.requests = 0
    this.closing = false
  }

  status (id) {
    return this.remotes[id]?.status ?? null
  }

  error (id) {
    return this.remotes[id]?.error ?? null
  }

  // What the agent there said of its own config.json (the models it runs).
  settings (id) {
    return this.remotes[id]?.settings ?? {}
  }

  // Connected to every one of these PCs, each watching what config.json now gives it.
  sync (ids) {
    for (const id of ids) {
      const remote = this.remotes[id]
      if (!remote) this.connect(id)
      else if (remote.status === 'connected') this.sendWatch(id)
    }
  }

  connect (id) {
    if (this.closing) return
    const previous = this.remotes[id]
    clearTimeout(previous?.retry)
    const remote = { status: 'connecting', error: null, lastError: previous?.error || null, settings: {}, pending: new Map(), retry: null }
    this.remotes[id] = remote
    remote.client = new AgentClient(this.config(), id, {
      onMessage: message => this.fromAgent(id, message),
      onClose: () => this.lost(id, 'connection lost')
    })
    this.changed()
    remote.client.connect().then(hello => {
      if (!hello.features?.includes('services')) {
        remote.client.close()
        return this.lost(id, 'the agent there runs an older MineBot - git pull on that PC, then restart its agent (or log off and on)')
      }
      remote.status = 'connected'
      remote.settings = hello.settings || {}
      this.log(`Connected to the agent on ${this.label(id)}`)
      this.sendWatch(id)
      this.changed()
    }).catch(err => this.lost(id, err.message))
  }

  lost (id, error) {
    const remote = this.remotes[id]
    if (!remote || remote.status === 'offline' || this.closing) return
    remote.status = 'offline'
    remote.error = error
    if (error !== remote.lastError) this.log(`${this.label(id)}: ${error}`) // not again on every retry
    for (const { reject } of remote.pending.values()) reject(new Error(`${this.label(id)}: ${error}`))
    remote.pending.clear()
    this.onLost(id)
    remote.retry = setTimeout(() => this.connect(id), RETRY_MS)
    this.changed()
  }

  sendWatch (id) {
    this.remotes[id].client.send({ type: 'watch', machine: id, config: withoutSecrets(this.config()) })
  }

  fromAgent (id, message) {
    if (message.type !== 'done' && message.type !== 'failed') return this.onMessage(id, message)
    const remote = this.remotes[id]
    const pending = remote.pending.get(message.id)
    if (!pending) return
    remote.pending.delete(message.id)
    if (message.type === 'done') pending.resolve(message)
    else pending.reject(new Error(message.message))
  }

  // Sends a request and waits for the agent's answer ({ type: 'done', … }); rejects when it fails
  // there, or the PC is not connected.
  request (id, message) {
    const remote = this.remotes[id]
    if (remote?.status !== 'connected') {
      return Promise.reject(new Error(`${this.label(id)} is not connected${remote?.error ? `: ${remote.error}` : ''}`))
    }
    const requestId = ++this.requests
    return new Promise((resolve, reject) => {
      remote.pending.set(requestId, { resolve, reject })
      remote.client.send({ ...message, id: requestId })
    })
  }

  // The panel's token sealed for the agent on that PC, or null when it isn't connected.
  seal (id, token) {
    const remote = this.remotes[id]
    return remote?.status === 'connected' ? remote.client.seal(token) : null
  }

  // Disconnects the agents, which stop their services.
  close () {
    this.closing = true
    for (const remote of Object.values(this.remotes)) {
      clearTimeout(remote.retry)
      remote.client?.send({ type: 'stop' })
      remote.client?.close()
    }
  }
}

module.exports = { AgentLinks }
