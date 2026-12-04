const test = require('node:test')
const assert = require('node:assert')
const { topologyErrors, applyTopology, servicesFor, machinesInUse, listensOnLan, findMachine } = require('../src/net/topology')

function setup (roles, extra = {}) {
  return {
    machines: { pc1: { name: 'Komputer 1', host: '192.168.1.20' }, pc2: { name: 'Komputer 2', host: '192.168.1.21' } },
    roles,
    server: { host: 'unused', port: 25565 },
    voice: {},
    decision: { engine: 'basal', basalUrl: 'http://127.0.0.1:8000' },
    ...extra
  }
}

// Today: the player, the server and the mic on PC 1; the bot, Whisper and Basal on PC 2.
const today = setup({ server: 'pc1', microphone: 'pc1', whisper: 'pc2', bot: 'pc2', basal: 'pc2', llm: null })

test('today: PC 1 runs the server and the voice service, PC 2 the rest', () => {
  assert.deepStrictEqual(servicesFor(today, 'pc1'), ['server', 'voice'])
  assert.deepStrictEqual(servicesFor(today, 'pc2'), ['basal', 'bot', 'recognizer'])
})

test('today: the voice service sends audio to the bot on PC 2, which listens on the LAN', () => {
  const pc1 = applyTopology(today, 'pc1', { token: 'secret' })
  assert.strictEqual(pc1.voice.botHost, '192.168.1.21')
  assert.strictEqual(pc1.voice.recognizeOn, 'bot')
  assert.strictEqual(pc1.voice.remote, true)
  assert.strictEqual(pc1.voice.token, 'secret')
  const pc2 = applyTopology(today, 'pc2', { token: 'secret' })
  assert.strictEqual(pc2.voice.botHost, '127.0.0.1', 'the recognizer next to the bot')
})

test('the bot finds the server on the other PC and Basal next to it', () => {
  const config = applyTopology(today)
  assert.strictEqual(config.server.host, '192.168.1.20')
  assert.strictEqual(config.decision.basalUrl, 'http://127.0.0.1:8000')
  assert.strictEqual(listensOnLan(today, 'basal'), false)
})

test('a voice.token in config.json wins over the generated one', () => {
  const raw = setup(today.roles, { voice: { token: 'mine' } })
  assert.strictEqual(applyTopology(raw, 'pc1', { token: 'generated' }).voice.token, 'mine')
})

test('Whisper and Basal moved to PC 1: recognition next to the mic, Basal over the LAN', () => {
  const raw = setup({ server: 'pc1', microphone: 'pc1', whisper: 'pc1', bot: 'pc2', basal: 'pc1', llm: 'pc2' })
  assert.deepStrictEqual(servicesFor(raw, 'pc1'), ['server', 'basal', 'voice'])
  assert.deepStrictEqual(servicesFor(raw, 'pc2'), ['llm', 'bot'])
  const pc1 = applyTopology(raw, 'pc1')
  assert.strictEqual(pc1.voice.recognizeOn, 'here')
  assert.strictEqual(pc1.voice.botHost, '192.168.1.21')
  const bot = applyTopology(raw)
  assert.strictEqual(bot.decision.basalUrl, 'http://192.168.1.20:8000')
  assert.strictEqual(bot.llm.url, 'http://127.0.0.1:11434')
  assert.strictEqual(listensOnLan(raw, 'basal'), true)
  assert.strictEqual(listensOnLan(raw, 'llm'), false)
})

test('the mic next to the bot and Whisper on the other PC: the recognizer connects over the LAN', () => {
  const raw = setup({ microphone: 'pc1', bot: 'pc1', whisper: 'pc2' })
  assert.deepStrictEqual(servicesFor(raw, 'pc2'), ['recognizer'])
  assert.strictEqual(applyTopology(raw, 'pc2').voice.botHost, '192.168.1.20')
  assert.strictEqual(applyTopology(raw, 'pc1').voice.remote, true)
})

test('everything on one PC: nothing on the LAN, no recognizer', () => {
  const raw = setup({ server: 'pc1', microphone: 'pc1', whisper: 'pc1', bot: 'pc1', basal: 'pc1' })
  assert.deepStrictEqual(servicesFor(raw, 'pc1'), ['server', 'basal', 'bot', 'voice'])
  const config = applyTopology(raw)
  assert.strictEqual(config.voice.remote, false)
  assert.strictEqual(config.voice.recognizeOn, 'here')
  assert.strictEqual(config.server.host, '127.0.0.1')
  assert.deepStrictEqual(machinesInUse(raw, 'pc1'), ['pc1'])
})

test('without Basal or a microphone the bot uses the rules and no voice', () => {
  const raw = setup({ bot: 'pc2', basal: null, microphone: null })
  const config = applyTopology(raw)
  assert.strictEqual(config.decision.engine, 'rules')
  assert.strictEqual(config.voice.enabled, false)
  assert.deepStrictEqual(servicesFor(raw, 'pc2'), ['bot'])
  assert.deepStrictEqual(machinesInUse(raw, 'pc1'), ['pc2'])
})

test('applying the roles twice gives the same config (play.js passes it on, the bot applies it again)', () => {
  const once = applyTopology(today, 'pc2', { token: 'secret' })
  assert.deepStrictEqual(applyTopology(once, 'pc2'), once)
})

test('mistakes in the roles are reported', () => {
  assert.deepStrictEqual(topologyErrors(today), [])
  const errors = topologyErrors(setup({ bot: 'pc3', microfone: 'pc1', microphone: 'pc1' }))
  assert.deepStrictEqual(errors, [
    'roles.bot: no machine "pc3" in machines',
    'roles.microfone is not a role (server, bot, microphone, whisper, basal, llm)',
    'roles.whisper is required when roles.microphone is set'
  ])
})

test('this PC is found by one of its addresses or its name', () => {
  assert.strictEqual(findMachine(today, { addresses: ['127.0.0.1', '192.168.1.21'], hostname: 'desk' }), 'pc2')
  const byName = setup(today.roles, { machines: { pc1: { host: 'Salon' }, pc2: { host: 'pokoj' } } })
  assert.strictEqual(findMachine(byName, { addresses: ['10.0.0.5'], hostname: 'SALON' }), 'pc1')
  assert.strictEqual(findMachine(today, { addresses: ['10.0.0.5'], hostname: 'desk' }), null)
  assert.strictEqual(findMachine(today, { addresses: [], override: 'pc1' }), 'pc1')
  assert.throws(() => findMachine(today, { override: 'pc9' }), /MINEBOT_MACHINE/)
})
