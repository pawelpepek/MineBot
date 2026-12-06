const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const { machineOf, withTopology, applyChanges, settingsOf, relevantConfig, formatConfig } = require('../scripts/panelSettings')
const { applyTopology } = require('../src/net/topology')

const raw = {
  machines: { pc1: { name: 'Komputer 1', host: '192.168.1.20' }, pc2: { name: 'Komputer 2', host: '192.168.1.21' } },
  roles: { server: 'pc1', microphone: 'pc1', whisper: 'pc2', bot: 'pc2', basal: 'pc2', llm: null },
  server: { host: '192.168.1.20', port: 25565 },
  voice: { mode: 'push-to-talk', inputDevice: null },
  llm: { model: 'bielik' }
}

test('each service is found on the PC its role names, or nowhere', () => {
  assert.strictEqual(machineOf(raw, 'server'), 'pc1')
  assert.strictEqual(machineOf(raw, 'voice'), 'pc1')
  assert.strictEqual(machineOf(raw, 'recognizer'), 'pc2')
  assert.strictEqual(machineOf(raw, 'llm'), null)
  // Whisper on the microphone's PC runs inside the voice service, not as a process of its own
  assert.strictEqual(machineOf({ ...raw, roles: { ...raw.roles, whisper: 'pc1' } }, 'recognizer'), null)
})

test('without roles the panel assumes one PC running everything it has', () => {
  const { raw: assumed, assumed: flag } = withTopology({ voice: { enabled: true }, decision: { engine: 'rules' } }, 'MYPC')
  assert.strictEqual(flag, true)
  assert.deepStrictEqual(assumed.machines, { local: { name: 'Ten komputer', host: 'MYPC' } })
  assert.deepStrictEqual(assumed.roles, { server: null, bot: 'local', microphone: 'local', whisper: 'local', basal: null, llm: null })
  assert.strictEqual(withTopology(raw, 'MYPC').assumed, false)
})

test('changes are checked before they reach config.json', () => {
  const next = applyChanges(raw, { 'roles.llm': 'pc2', 'voice.inputDevice': 'Mikrofon (5 — Usb Audio Device), MME', 'voice.vadThreshold': 0.002 })
  assert.strictEqual(next.roles.llm, 'pc2')
  assert.strictEqual(next.voice.inputDevice, 'Mikrofon (5 — Usb Audio Device), MME')
  assert.strictEqual(next.voice.mode, 'push-to-talk')
  assert.strictEqual(raw.roles.llm, null, 'the original stays as it was')

  assert.throws(() => applyChanges(raw, { 'roles.bot': null }), /roles.bot/)
  assert.throws(() => applyChanges(raw, { 'roles.llm': 'pc3' }), /roles.llm/)
  assert.throws(() => applyChanges(raw, { 'roles.whisper': null }), /whisper is required/)
  assert.throws(() => applyChanges(raw, { 'agent.token': 'x' }), /can't be changed/)
  assert.throws(() => applyChanges(raw, { 'server.path': 'D:\\x' }), /can't be changed/)
  assert.throws(() => applyChanges(raw, { 'voice.mode': 'shout' }), /voice.mode/)
  assert.throws(() => applyChanges(raw, { 'voice.vadThreshold': 2 }), /vadThreshold/)
  assert.throws(() => applyChanges(raw, { 'llm.model': 'a b; rm' }), /llm.model/)
  assert.throws(() => applyChanges(raw, { 'voice.inputDevice': 'a\nb' }), /inputDevice/)
  assert.throws(() => applyChanges(raw, { 'voice.tts': 'espeak' }), /voice.tts/)
  assert.throws(() => applyChanges(raw, { 'voice.wilgaVoice': 'gosia' }), /wilgaVoice/)
})

test('the settings come with their defaults', () => {
  const settings = settingsOf(raw)
  assert.strictEqual(settings['voice.mode'], 'push-to-talk')
  assert.strictEqual(settings['voice.vadThreshold'], 0.0015)
  assert.strictEqual(settings['decision.basalModel'], 'Remek/basal-omni-pico')
  assert.strictEqual(settings['llm.model'], 'bielik')
  assert.strictEqual(settings['voice.tts'], 'piper')
  assert.strictEqual(settings['voice.wilgaVoice'], 'dorota')
})

test('switching the reply voice restarts only the voice service', () => {
  const before = applyTopology(raw, 'pc2', { token: 't'.repeat(32) })
  const wilga = applyTopology(applyChanges(raw, { 'voice.tts': 'wilga', 'voice.wilgaVoice': 'tomasz' }), 'pc2', { token: 't'.repeat(32) })
  const same = service => JSON.stringify(relevantConfig(before, service)) === JSON.stringify(relevantConfig(wilga, service))
  assert.ok(!same('voice'))
  assert.ok(same('bot') && same('recognizer'))
})

test('only settings a service uses mark it for a restart', () => {
  const before = applyTopology(raw, 'pc2', { token: 't'.repeat(32) })
  const micChanged = applyTopology(applyChanges(raw, { 'voice.inputDevice': 'Mic, MME' }), 'pc2', { token: 't'.repeat(32) })
  const same = (service, a, b) => JSON.stringify(relevantConfig(a, service)) === JSON.stringify(relevantConfig(b, service))
  assert.ok(same('bot', before, micChanged), 'the bot does not care about the microphone')
  assert.ok(same('recognizer', before, micChanged))
  assert.ok(!same('voice', before, micChanged))

  const basalChanged = applyTopology(applyChanges(raw, { 'decision.basalModel': 'other/model' }), 'pc2', { token: 't'.repeat(32) })
  assert.ok(!same('basal', before, basalChanged))
  assert.ok(same('voice', before, basalChanged))
})

test('config.json keeps the layout of config.example.json when the panel writes it', () => {
  const example = fs.readFileSync(path.join(__dirname, '..', 'config.example.json'), 'utf8').replace(/\r\n/g, '\n')
  assert.strictEqual(formatConfig(JSON.parse(example)) + '\n', example)
})
