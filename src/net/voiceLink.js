const { WebSocketServer } = require('ws')
const { queryOf } = require('./wsQuery')
const { tokenError, serverHandshake } = require('./handshake')

const HEARTBEAT_MS = 15000

// WebSocket link to the voice service (voice/voice_service.py), see doc/voice.md.
//   voice → bot: { type: 'utterance', text, mode } recognized speech; mode 'always' or 'push-to-talk'
//                { type: 'audio', pcm, mode }       speech to recognize here (voice.recognizeOn: 'bot')
//                { type: 'speechStarted' }          the player started speaking; audio or speechDropped follows
//                { type: 'speechDropped' }          ...and no audio will come (too short, cut by the bot's voice)
//   bot → voice: { type: 'say', key, text }         reply to play (a pre-recorded clip per key)
// Audio is passed on to the recognizer (voice/recognizer_service.py, connected with ?role=recognizer),
// which answers with an 'utterance'; so are speechStarted/speechDropped, which keep its GPU warm.
// Only one recognizer at a time: it hears the room, so a second one is refused rather than handed
// the audio. A ping every HEARTBEAT_MS drops a connection that died without closing, so a recognizer
// that reconnects after a network break isn't refused for long.
// Listens on localhost, or on the LAN (remote: true) when the voice service runs on the player's PC;
// then a shared token is required, so nobody else on the network can give the bot commands or listen
// in. With a token every client must prove it knows it before anything else (src/net/handshake.js,
// voice/bot_link.py); the token itself never crosses the network.
// Lives for the whole process, across bot reconnects; the current bot registers its handler.
function createVoiceLink ({ port, remote = false, token = null }) {
  if (remote) {
    const error = tokenError(token, 'voice.token')
    if (error) throw new Error(`${error} (it is needed when the voice service runs on another PC)`)
  }
  const host = remote ? '0.0.0.0' : '127.0.0.1'
  const server = new WebSocketServer({
    host,
    port,
    maxPayload: 4 * 1024 * 1024 // ~60 s of 16 kHz speech in base64
  })
  let onUtterance = () => {}
  let recognizer = null

  const heartbeat = setInterval(() => {
    for (const socket of server.clients) {
      if (socket.alive === false) {
        socket.terminate()
        continue
      }
      socket.alive = false
      socket.ping()
    }
  }, HEARTBEAT_MS)
  heartbeat.unref()

  server.on('listening', () => console.log(`Voice link listening on ws://${host}:${server.address().port}`))
  server.on('error', err => console.log(`Voice link error: ${err.message}`))
  server.on('connection', (socket, req) => {
    socket.alive = true
    socket.on('pong', () => { socket.alive = true })
    const query = queryOf(req)
    const role = query.get('role') === 'recognizer' ? 'recognizer' : 'voice service'
    const from = req.socket.remoteAddress
    const name = role === 'recognizer' ? 'Recognizer' : 'Voice service'
    const accept = () => {
      if (role === 'recognizer' && recognizer && recognizer.readyState === recognizer.OPEN) {
        console.log(`${name} from ${from} refused: another one is connected`)
        socket.close(4000, 'another recognizer is connected')
        return
      }
      if (role === 'recognizer') recognizer = socket
      socket.role = role
      console.log(`${name} connected from ${from}`)
      socket.on('close', () => {
        if (recognizer === socket) recognizer = null
        console.log(`${name} disconnected`)
      })
      socket.on('message', data => handle(data))
    }
    if (!token) return accept()
    serverHandshake(socket, {
      token,
      clientNonce: query.get('nonce'),
      who: 'bot',
      client: 'voice',
      onRefused: reason => console.log(`${name} from ${from} refused: ${reason}`),
      onAuthenticated: accept
    })
  })

  function handle (data) {
    let message
    try {
      message = JSON.parse(data)
    } catch {
      return
    }
    const mode = message.mode === 'always' ? 'always' : 'push-to-talk'
    if (message.type === 'utterance' && typeof message.text === 'string') {
      onUtterance(message.text, { mode, recognizeSeconds: message.recognizeSeconds })
    } else if (message.type === 'audio' && typeof message.pcm === 'string') {
      if (recognizer) recognizer.send(JSON.stringify({ type: 'audio', pcm: message.pcm, mode }))
      else console.log('Speech arrived but no recognizer is connected (voice/recognizer_service.py)')
    } else if (message.type === 'speechStarted' || message.type === 'speechDropped') {
      if (recognizer) recognizer.send(JSON.stringify({ type: message.type }))
    }
  }

  return {
    server,
    setUtteranceHandler (handler) {
      onUtterance = handler
    },
    say (key, text) {
      const payload = JSON.stringify({ type: 'say', key, text })
      // only to voice services that passed the handshake, not to one still proving itself
      for (const socket of server.clients) if (socket.role === 'voice service') socket.send(payload)
    },
    close () {
      clearInterval(heartbeat)
      server.close()
    }
  }
}

module.exports = { createVoiceLink }
