const test = require('node:test')
const assert = require('node:assert')
const { once } = require('node:events')
const net = require('node:net')
const WebSocket = require('ws')
const { createVoiceLink } = require('../src/voiceLink')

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
  const link = createVoiceLink({ port: 0, remote: true, token: 'secret' })
  const heard = []
  link.setUtteranceHandler((text, { mode }) => heard.push([text, mode]))
  await once(link.server, 'listening')
  const url = `ws://127.0.0.1:${link.server.address().port}/?token=secret`

  const recognizer = new WebSocket(`${url}&role=recognizer`)
  const player = new WebSocket(url)
  await Promise.all([once(recognizer, 'open'), once(player, 'open')])
  await new Promise(resolve => setImmediate(resolve))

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

for (const [name, options, query] of [
  ['with a token', { remote: true, token: 'secret' }, '/?token=secret'],
  ['without one', {}, '']
]) {
  test(`a malformed request doesn't bring the link down, ${name}`, async () => {
    const link = createVoiceLink({ port: 0, ...options })
    await once(link.server, 'listening')
    const { port } = link.server.address()

    await sendMalformedUpgrade(port)

    const friend = new WebSocket(`ws://127.0.0.1:${port}${query}`)
    await once(friend, 'open')
    friend.close()
    link.close()
  })
}

test('on the LAN the token is required', async () => {
  assert.throws(() => createVoiceLink({ port: 0, remote: true }), /voice.token/)

  const link = createVoiceLink({ port: 0, remote: true, token: 'secret' })
  await once(link.server, 'listening')
  const url = `ws://127.0.0.1:${link.server.address().port}`

  const intruder = new WebSocket(`${url}/?token=wrong`)
  const [error] = await once(intruder, 'error')
  assert.match(error.message, /401/)

  const friend = new WebSocket(`${url}/?token=secret`)
  await once(friend, 'open')
  friend.close()
  link.close()
})
