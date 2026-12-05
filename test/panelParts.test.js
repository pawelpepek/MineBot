const test = require('node:test')
const assert = require('node:assert')
const { GpuHistory } = require('../scripts/gpuHistory')
const { AgentLinks } = require('../scripts/agentLinks')

test('GPU readings are kept for the last minutes only, an error noted', () => {
  const seen = []
  const history = new GpuHistory({ historyMs: 1000, onSample: (machine, gpu) => seen.push([machine, gpu.load ?? gpu.error]) })
  history.record('pc', { index: 0, name: 'RTX', memoryTotal: 12, time: 0, load: 10, memoryUsed: 1, temperature: 40 })
  history.record('pc', { index: 0, name: 'RTX', memoryTotal: 12, time: 1500, load: 20, memoryUsed: 2, temperature: 41 })
  history.record('other', { error: 'no nvidia-smi' })
  const all = history.all(id => id.toUpperCase())
  assert.deepStrictEqual(all.pc.gpus[0].samples.map(s => s.load), [20])
  assert.strictEqual(all.pc.name, 'PC')
  assert.strictEqual(all.other.error, 'no nvidia-smi')
  assert.deepStrictEqual(seen, [['pc', 10], ['pc', 20], ['other', 'no nvidia-smi']])
})

// An agent link with its connection made by hand: what was sent, and what the agent answers.
function linked () {
  const sent = []
  const messages = []
  const lost = []
  const logged = []
  const links = new AgentLinks({
    config: () => ({}),
    label: id => `PC ${id}`,
    log: line => logged.push(line),
    onMessage: (id, message) => messages.push([id, message.type]),
    onLost: id => lost.push(id)
  })
  links.remotes.b = { status: 'connected', error: null, settings: { 'llm.model': 'bielik' }, pending: new Map(), client: { send: message => sent.push(message), close () {} } }
  return { links, sent, messages, lost, logged }
}

test('a request waits for the agent\'s answer; its reports go to the panel', async () => {
  const { links, sent, messages } = linked()
  const done = links.request('b', { type: 'mics', seconds: 0 })
  links.fromAgent('b', { type: 'done', id: sent[0].id, devices: ['mic'] })
  assert.deepStrictEqual((await done).devices, ['mic'])
  const failing = links.request('b', { type: 'stopService', service: 'llm' })
  links.fromAgent('b', { type: 'failed', id: sent[1].id, message: 'no such service' })
  await assert.rejects(failing, /no such service/)
  links.fromAgent('b', { type: 'log', name: 'llm', line: 'ready' })
  assert.deepStrictEqual(messages, [['b', 'log']])
  assert.deepStrictEqual(links.settings('b'), { 'llm.model': 'bielik' })
  await assert.rejects(links.request('c', { type: 'mics' }), /PC c is not connected/)
})

test('a lost connection fails what waits, is said once, and is tried again later', async () => {
  const { links, lost, logged } = linked()
  const waiting = links.request('b', { type: 'mics' })
  links.lost('b', 'connection lost')
  await assert.rejects(waiting, /PC b: connection lost/)
  assert.deepStrictEqual(lost, ['b'])
  assert.strictEqual(links.status('b'), 'offline')
  assert.deepStrictEqual(logged, ['PC b: connection lost'])
  assert.ok(links.remotes.b.retry, 'a reconnect is planned')
  links.close()
})
