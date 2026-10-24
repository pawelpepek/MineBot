const { WebSocketServer } = require('ws')

// WebSocket link to the voice service (voice/voice_service.py), see doc/voice.md.
//   voice → bot: { type: 'utterance', text, mode } recognized speech; mode 'always' or 'push-to-talk'
//   bot → voice: { type: 'say', key, text }         reply to play (a pre-recorded clip per key)
// Listens on localhost, or on the LAN (remote: true) when the voice service runs on the player's PC;
// then a shared token is required, so nobody else on the network can give the bot commands.
// Lives for the whole process, across bot reconnects; the current bot registers its handler.
function createVoiceLink ({ port, remote = false, token = null }) {
  if (remote && !token) throw new Error('config.json: voice.token is required when voice.remote is true.')
  const host = remote ? '0.0.0.0' : '127.0.0.1'
  const server = new WebSocketServer({
    host,
    port,
    verifyClient: ({ req }) => !token || new URL(req.url, 'ws://link').searchParams.get('token') === token
  })
  let onUtterance = () => {}

  server.on('listening', () => console.log(`Voice link listening on ws://${host}:${server.address().port}`))
  server.on('error', err => console.log(`Voice link error: ${err.message}`))
  server.on('connection', (socket, req) => {
    console.log(`Voice service connected from ${req.socket.remoteAddress}`)
    socket.on('close', () => console.log('Voice service disconnected'))
    socket.on('message', data => {
      let message
      try {
        message = JSON.parse(data)
      } catch {
        return
      }
      if (message.type === 'utterance' && typeof message.text === 'string') {
        onUtterance(message.text, { mode: message.mode === 'always' ? 'always' : 'push-to-talk' })
      }
    })
  })

  return {
    server,
    setUtteranceHandler (handler) {
      onUtterance = handler
    },
    say (key, text) {
      const payload = JSON.stringify({ type: 'say', key, text })
      for (const socket of server.clients) socket.send(payload)
    },
    close () {
      server.close()
    }
  }
}

module.exports = { createVoiceLink }
