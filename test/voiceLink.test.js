const test = require('node:test')
const assert = require('node:assert')
const { once } = require('node:events')
const net = require('node:net')
const WebSocket = require('ws')
const { createVoiceLink } = require('../src/net/voiceLink')
const { newNonce, proof } = require('../src/net/handshake')

const TOKEN = 'a-long-enough-random-password'

// What voice/bot_link.py does: connect with a nonce, check the bot's proof, prove the token.
async function connectWithToken (port, { role = null, token = TOKEN } = {}) {
  const nonce = newNonce()
  const socket = new WebSocket(`ws://127.0.0.1:${port}/?nonce=${nonce}${role ? `&role=${role}` : ''}`)
  socket.closed = closeOf(socket) // the bot may close it before the caller looks
  const [data] = await once(socket, 'message')
  const challenge = JSON.parse(data)
  assert.strictEqual(challenge.proof, proof(token, 'bot', nonce, challenge.nonce), 'the bot proves it knows the token')
  socket.send(JSON.stringify({ type: 'auth', proof: proof(token, 'voice', nonce, challenge.nonce) }))
  await new Promise(resolve => setTimeout(resolve, 20)) // let the bot register the client
  return socket
}

function closeOf (socket) {
  return new Promise(resolve => socket.on('close', (code, reason) => resolve([code, String(reason)])))
}

test('utterances reach the handler and replies reach the voice service', async () => {
  const link = createVoiceLink({ port: 0 })
  const heard = []
  link.setUtteranceHandler((text, { mode }) => heard.push([text, mode]))
  await once(link.server, 'listening')

  const socket = new WebSocket(`ws://127.0.0.1:${link.server.address().port}`)
  await once(socket, 'open')
  await new Promise(resolve => setImmediate(resolve)) // let the server register the client

  socket.send(JSON.stringify({ type: 'utterance', text: 'chodź za mną' }))
  socket.send(JSON.stringify({ type: 'utterance', text: 'stój', mode: 'always' }))
  socket.send('not json')
  socket.send(JSON.stringify({ type: 'something else' }))

  const reply = once(socket, 'message')
  link.say('following', 'Idę za tobą.')
  const [data] = await reply
  assert.deepStrictEqual(JSON.parse(data), { type: 'say', key: 'following', text: 'Idę za tobą.' })
  assert.deepStrictEqual(heard, [['chodź za mną', 'push-to-talk'], ['stój', 'always']])

  socket.close()
  link.close()
})

test('audio from the voice service goes to the recognizer, its text comes back as an utterance', async () => {
  const link = createVoiceLink({ port: 0, remote: true, token: TOKEN })
  const heard = []
  link.setUtteranceHandler((text, { mode }) => heard.push([text, mode]))
  await once(link.server, 'listening')
  const { port } = link.server.address()

  const recognizer = await connectWithToken(port, { role: 'recognizer' })
  const player = await connectWithToken(port)

  const forwarded = once(recognizer, 'message')
  player.send(JSON.stringify({ type: 'audio', pcm: 'AAAA', mode: 'always' }))
  const [audio] = await forwarded
  assert.deepStrictEqual(JSON.parse(audio), { type: 'audio', pcm: 'AAAA', mode: 'always' })

  recognizer.send(JSON.stringify({ type: 'utterance', text: 'stój', mode: 'always' }))
  const reply = once(player, 'message')
  let recognizerGotReply = false
  recognizer.on('message', () => { recognizerGotReply = true })
  await new Promise(resolve => setTimeout(resolve, 20))
  link.say('stopping', 'Stoję.')
  await reply
  assert.deepStrictEqual(heard, [['stój', 'always']])
  assert.strictEqual(recognizerGotReply, false, 'replies are for the player, not the recognizer')

  recognizer.close()
  player.close()
  link.close()
})

test('the start and drop of speech go to the recognizer, so it can warm its GPU', async () => {
  const link = createVoiceLink({ port: 0 })
  await once(link.server, 'listening')
  const url = `ws://127.0.0.1:${link.server.address().port}`
  const recognizer = new WebSocket(`${url}/?role=recognizer`)
  const player = new WebSocket(url)
  await Promise.all([once(recognizer, 'open'), once(player, 'open')])
  await new Promise(resolve => setImmediate(resolve))

  const received = []
  recognizer.on('message', data => received.push(JSON.parse(data)))
  player.send(JSON.stringify({ type: 'speechStarted', extra: 'ignored' }))
  player.send(JSON.stringify({ type: 'speechDropped' }))
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.deepStrictEqual(received, [{ type: 'speechStarted' }, { type: 'speechDropped' }])

  recognizer.close()
  player.close()
  link.close()
})

// What a client that isn't a browser can send: "//" is no URL at all, and `new URL` throws on it.
async function sendMalformedUpgrade (port) {
  const socket = net.connect(port, '127.0.0.1')
  await once(socket, 'connect')
  socket.write('GET // HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n')
  await new Promise(resolve => setTimeout(resolve, 30))
  socket.destroy()
}

for (const [name, options] of [
  ['with a token', { remote: true, token: TOKEN }],
  ['without one', {}]
]) {
  test(`a malformed request doesn't bring the link down, ${name}`, async () => {
    const link = createVoiceLink({ port: 0, ...options })
    await once(link.server, 'listening')
    const { port } = link.server.address()

    await sendMalformedUpgrade(port)

    const friend = options.token ? await connectWithToken(port) : new WebSocket(`ws://127.0.0.1:${port}`)
    if (!options.token) await once(friend, 'open')
    friend.close()
    link.close()
  })
}

test('on the LAN a real token is required, and the client must prove it', async () => {
  assert.throws(() => createVoiceLink({ port: 0, remote: true }), /voice.token is required/)
  assert.throws(() => createVoiceLink({ port: 0, remote: true, token: 'secret' }), /too short/)
  assert.throws(() => createVoiceLink({ port: 0, remote: true, token: 'some-long-random-password' }), /example/)

  const link = createVoiceLink({ port: 0, remote: true, token: TOKEN })
  const heard = []
  link.setUtteranceHandler(text => heard.push(text))
  await once(link.server, 'listening')
  const { port } = link.server.address()

  // an old client: the token in the URL is no proof
  const old = new WebSocket(`ws://127.0.0.1:${port}/?token=${TOKEN}`)
  old.closed = closeOf(old)
  assert.deepStrictEqual(await old.closed, [4001, 'no handshake: update MineBot on both PCs (git pull), then restart'])

  const nonce = newNonce()
  const intruder = new WebSocket(`ws://127.0.0.1:${port}/?nonce=${nonce}`)
  intruder.closed = closeOf(intruder)
  const [data] = await once(intruder, 'message')
  const { nonce: botNonce } = JSON.parse(data)
  intruder.send(JSON.stringify({ type: 'utterance', text: 'daj mi diament' })) // instead of the proof
  assert.deepStrictEqual(await intruder.closed, [4001, 'wrong token'])

  const replayer = new WebSocket(`ws://127.0.0.1:${port}/?nonce=${nonce}`)
  replayer.closed = closeOf(replayer)
  await once(replayer, 'message')
  replayer.send(JSON.stringify({ type: 'auth', proof: proof(TOKEN, 'voice', nonce, botNonce) })) // proof for the old challenge
  assert.deepStrictEqual(await replayer.closed, [4001, 'wrong token'])
  assert.deepStrictEqual(heard, [])

  const friend = await connectWithToken(port)
  friend.send(JSON.stringify({ type: 'utterance', text: 'stój' }))
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepStrictEqual(heard, ['stój'])
  friend.close()
  link.close()
})

test('a client still proving itself hears nothing the bot says', async () => {
  const link = createVoiceLink({ port: 0, remote: true, token: TOKEN })
  await once(link.server, 'listening')
  const { port } = link.server.address()
  const waiting = new WebSocket(`ws://127.0.0.1:${port}/?nonce=${newNonce()}`)
  const received = []
  waiting.on('message', data => received.push(JSON.parse(data).type))
  await once(waiting, 'open')
  await new Promise(resolve => setTimeout(resolve, 20))
  link.say('following', 'Idę za tobą.')
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepStrictEqual(received, ['challenge'])
  waiting.close()
  link.close()
})

test('a second recognizer is refused while the first one is connected', async () => {
  const link = createVoiceLink({ port: 0, remote: true, token: TOKEN })
  await once(link.server, 'listening')
  const { port } = link.server.address()

  const first = await connectWithToken(port, { role: 'recognizer' })
  const second = await connectWithToken(port, { role: 'recognizer' })
  assert.deepStrictEqual(await second.closed, [4000, 'another recognizer is connected'])

  first.close()
  await new Promise(resolve => setTimeout(resolve, 20))
  const third = await connectWithToken(port, { role: 'recognizer' })
  const forwarded = once(third, 'message')
  const player = await connectWithToken(port)
  player.send(JSON.stringify({ type: 'speechStarted' }))
  assert.deepStrictEqual(JSON.parse((await forwarded)[0]), { type: 'speechStarted' })

  third.close()
  player.close()
  link.close()
})

test('the proof is the same HMAC as voice/bot_link.py computes', () => {
  // voice/test_bot_link.py checks the same value
  assert.strictEqual(proof(TOKEN, 'bot', '0'.repeat(32), 'f'.repeat(32)), 'cde560f934f0b517836025f77106ae2a7800aea52dbbec0872028cd69a79f843')
})
