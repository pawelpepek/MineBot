const test = require('node:test')
const assert = require('node:assert')
const { tokenError, newNonce, isNonce, proof, proofMatches, sessionKey, seal, unseal } = require('../src/net/handshake')
const { withoutSecrets, withLocalSettings, serverPathError } = require('../scripts/agentAuth')

const TOKEN = 'a-long-enough-random-password'

test('the example passwords and short tokens are refused', () => {
  assert.match(tokenError(undefined), /required/)
  assert.match(tokenError('change-me-to-a-long-random-password'), /example/)
  assert.match(tokenError('some-long-random-password'), /example/)
  assert.match(tokenError('short'), /too short/)
  assert.match(tokenError(1234567890), /string/)
  assert.strictEqual(tokenError(TOKEN), null)
})

test('a proof only matches for the same token, side and nonces', () => {
  const play = newNonce()
  const agent = newNonce()
  assert.ok(isNonce(play) && play !== agent)
  const expected = proof(TOKEN, 'agent', play, agent)
  assert.ok(proofMatches(expected, proof(TOKEN, 'agent', play, agent)))
  assert.ok(!proofMatches(expected, proof('another-long-random-password', 'agent', play, agent)))
  assert.ok(!proofMatches(expected, proof(TOKEN, 'play', play, agent)), "one side's proof is not the other's")
  assert.ok(!proofMatches(expected, proof(TOKEN, 'agent', play, newNonce())), 'a recorded proof is useless with new nonces')
  assert.ok(!proofMatches(expected, 'abc'))
  assert.ok(!proofMatches(expected, undefined))
  assert.ok(!isNonce('../x') && !isNonce(null))
})

test('a sealed token opens only with the same session key', () => {
  const play = newNonce()
  const agent = newNonce()
  const sealed = seal(sessionKey(TOKEN, play, agent), 'voice-token')
  assert.ok(!sealed.includes('voice-token'))
  assert.strictEqual(unseal(sessionKey(TOKEN, play, agent), sealed), 'voice-token')
  assert.throws(() => unseal(sessionKey(TOKEN, play, newNonce()), sealed))
  const [iv, tag, text] = sealed.split('.')
  const changed = Buffer.from(text, 'base64')
  changed[0] ^= 1
  assert.throws(() => unseal(sessionKey(TOKEN, play, agent), [iv, tag, changed.toString('base64')].join('.')))
})

test('the config sent to an agent has no tokens, and the original is untouched', () => {
  const raw = { agent: { port: 8766, token: TOKEN }, voice: { port: 8765, token: 'voice' }, owner: 'Steve' }
  assert.deepStrictEqual(withoutSecrets(raw), { voice: { port: 8765 }, owner: 'Steve' })
  assert.strictEqual(raw.agent.token, TOKEN)
  assert.deepStrictEqual(withoutSecrets({ owner: 'Steve' }), { owner: 'Steve' })
})

test('paths and models come from the agent PC config.json, the rest from the sender', () => {
  const remote = {
    roles: { bot: 'pc2' },
    server: { path: '\\\\attacker\\share', port: 25565 },
    decision: { basalModel: 'someone/else', threshold: 0.6 },
    llm: { model: 'other-model', numCtx: 4096 },
    voice: { whisperModel: 'large-v3-turbo', port: 8765 }
  }
  const local = { server: { path: 'C:\\MinecraftServer' }, llm: { model: 'bielik' }, voice: { whisperModel: 'large-v3-turbo', token: 'mine' }, owner: 'Alex' }
  const { config, differences } = withLocalSettings(remote, local)
  assert.strictEqual(config.server.path, 'C:\\MinecraftServer')
  assert.strictEqual(config.server.port, 25565)
  assert.strictEqual(config.llm.model, 'bielik')
  assert.strictEqual(config.llm.numCtx, 4096)
  assert.ok(!('basalModel' in config.decision), "missing here → the default, not the sender's")
  assert.strictEqual(config.decision.threshold, 0.6)
  assert.ok(!('token' in config.voice), 'the voice token comes sealed from the sender')
  assert.ok(!('owner' in config), 'the game settings are the sender')
  assert.deepStrictEqual(config.roles, { bot: 'pc2' })
  assert.deepStrictEqual(differences, ['server.path', 'decision.basalModel', 'llm.model'])
  assert.strictEqual(remote.server.path, '\\\\attacker\\share', 'the sender config is not changed')
})

test('server.path must be a plain folder on this PC', () => {
  assert.strictEqual(serverPathError('C:\\MinecraftServer'), null)
  assert.strictEqual(serverPathError('D:\\Gry\\Serwer Minecraft & mody'), null)
  assert.match(serverPathError('\\\\attacker\\share'), /on this PC/)
  assert.match(serverPathError('//attacker/share'), /on this PC/)
  assert.match(serverPathError('server'), /on this PC/)
  assert.match(serverPathError(undefined), /on this PC/)
  assert.match(serverPathError('C:\\x" & calc & "'), /must not contain/)
  assert.match(serverPathError('C:\\%COMSPEC%'), /must not contain/)
})
