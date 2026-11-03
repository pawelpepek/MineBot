const { WebSocketServer } = require('ws')

// WebSocket link to the voice service (voice/voice_service.py), see doc/voice.md.
//   voice → bot: { type: 'utterance', text, mode } recognized speech; mode 'always' or 'push-to-talk'
//                { type: 'audio', pcm, mode }       speech to recognize here (voice.recognizeOn: 'bot')
//                { type: 'speechStarted' }          the player started speaking; audio or speechDropped follows
//                { type: 'speechDropped' }          ...and no audio will come (too short, cut by the bot's voice)
//   bot → voice: { type: 'say', key, text }         reply to play (a pre-recorded clip per key)
// Audio is passed on to the recognizer (voice/recognizer_service.py, connected with ?role=recognizer),
// which answers with an 'utterance'; so are speechStarted/speechDropped, which keep its GPU warm.
// Listens on localhost, or on the LAN (remote: true) when the voice service runs on the player's PC;
// then a shared token is required, so nobody else on the network can give the bot commands.
// Lives for the whole process, across bot reconnects; the current bot registers its handler.
function createVoiceLink ({ port, remote = false, token = null }) {
  if (remote && !token) throw new Error('config.json: voice.token is required when voice.remote is true.')
  const host = remote ? '0.0.0.0' : '127.0.0.1'
  const params = req => new URL(req.url, 'ws://link').searchParams
  const server = new WebSocketServer({
    host,
    port,
    maxPayload: 4 * 1024 * 1024, // ~60 s of 16 kHz speech in base64
    verifyClient: ({ req }) => !token || params(req).get('token') === token
  })
  let onUtterance = () => {}
  let recognizer = null

  server.on('listening', () => console.log(`Voice link listening on ws://${host}:${server.address().port}`))
  server.on('error', err => console.log(`Voice link error: ${err.message}`))
  server.on('connection', (socket, req) => {
    const role = params(req).get('role') === 'recognizer' ? 'recognizer' : 'voice service'
    if (role === 'recognizer') recognizer = socket
    socket.role = role
    console.log(`${role === 'recognizer' ? 'Recognizer' : 'Voice service'} connected from ${req.socket.remoteAddress}`)
    socket.on('close', () => {
      if (recognizer === socket) recognizer = null
      console.log(`${role === 'recognizer' ? 'Recognizer' : 'Voice service'} disconnected`)
    })
    socket.on('message', data => {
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
    })
  })

  return {
    server,
    setUtteranceHandler (handler) {
      onUtterance = handler
    },
    say (key, text) {
      const payload = JSON.stringify({ type: 'say', key, text })
      for (const socket of server.clients) if (socket.role !== 'recognizer') socket.send(payload)
    },
    close () {
      server.close()
    }
  }
}

module.exports = { createVoiceLink }
