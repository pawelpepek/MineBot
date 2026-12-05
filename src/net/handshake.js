// Proving a shared token without sending it, for the links that cross the LAN: npm run play ↔ the
// MineBot agent (scripts/agentAuth.js) and the voice service / recognizer ↔ the bot (src/net/voiceLink.js,
// voice/bot_link.py does the same in Python).
//   1. the client connects with ?nonce=<its nonce>
//   2. the server answers { type: 'challenge', nonce: <its nonce>, proof: proof(token, server, ...) }
//   3. the client checks that proof (so it sends nothing to an impostor) and sends
//      { type: 'auth', proof: proof(token, client, ...) }; only then does the server act on anything.
// Fresh nonces from both sides make a recorded handshake useless.
const crypto = require('crypto')

const MIN_TOKEN_LENGTH = 16
// From config.example.json and doc/setup.md: public, so as good as no token.
const EXAMPLE_TOKENS = ['change-me-to-a-long-random-password', 'some-long-random-password', 'the same password']

// A problem with a token from config.json as a message, or null when it will do.
function tokenError (token, name = 'agent.token') {
  if (!token) return `config.json: ${name} is required (the same on every PC)`
  if (typeof token !== 'string') return `config.json: ${name} must be a string`
  if (EXAMPLE_TOKENS.includes(token)) return `config.json: ${name} is still the example password - put a long random one there (the same on every PC)`
  if (token.length < MIN_TOKEN_LENGTH) return `config.json: ${name} is too short - use at least ${MIN_TOKEN_LENGTH} characters`
  return null
}

function newNonce () {
  return crypto.randomBytes(16).toString('hex')
}

function isNonce (value) {
  return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value)
}

// who: which side proves it ('agent' / 'play', 'bot' / 'voice'), so one side's proof can't be sent
// back as the other's.
function proof (token, who, clientNonce, serverNonce) {
  return crypto.createHmac('sha256', token).update(`${who}|${clientNonce}|${serverNonce}`).digest('hex')
}

function proofMatches (expected, received) {
  if (typeof received !== 'string' || received.length !== expected.length) return false
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(received))
}

function sessionKey (token, clientNonce, serverNonce) {
  return crypto.createHmac('sha256', token).update(`key|${clientNonce}|${serverNonce}`).digest()
}

function seal (key, text) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const sealed = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), sealed].map(part => part.toString('base64')).join('.')
}

// Throws when the text was sealed with another key or changed on the way.
function unseal (key, text) {
  const [iv, tag, sealed] = String(text).split('.').map(part => Buffer.from(part, 'base64'))
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(sealed), decipher.final()]).toString('utf8')
}

// The server side of steps 2–3 on a ws socket: calls onAuthenticated() once the client proved it,
// or closes the socket (4001) when it can't. Messages are the caller's only after that.
function serverHandshake (socket, { token, clientNonce, who, client, timeoutMs = 10000, onAuthenticated, onRefused = () => {} }) {
  if (!isNonce(clientNonce)) {
    onRefused('no handshake')
    socket.close(4001, 'no handshake: update MineBot on both PCs (git pull), then restart')
    return
  }
  const serverNonce = newNonce()
  const timer = setTimeout(() => socket.terminate(), timeoutMs)
  socket.once('close', () => clearTimeout(timer))
  socket.once('message', data => {
    clearTimeout(timer)
    let message = null
    try {
      message = JSON.parse(data)
    } catch {}
    if (message?.type !== 'auth' || !proofMatches(proof(token, client, clientNonce, serverNonce), message.proof)) {
      onRefused('wrong token')
      socket.close(4001, 'wrong token')
      return
    }
    onAuthenticated({ clientNonce, serverNonce })
  })
  socket.send(JSON.stringify({ type: 'challenge', nonce: serverNonce, proof: proof(token, who, clientNonce, serverNonce) }))
}

module.exports = { tokenError, newNonce, isNonce, proof, proofMatches, sessionKey, seal, unseal, serverHandshake }
