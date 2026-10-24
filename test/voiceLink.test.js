const test = require('node:test')
const assert = require('node:assert')
const { once } = require('node:events')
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
