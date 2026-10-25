const test = require('node:test')
const assert = require('node:assert')
const { FragmentJoiner } = require('../src/commands/fragments')
const { parseCommand } = require('../src/commands/chatParser')
const { ACTIONS } = require('../src/actions')

function joiner () {
  const clock = { t: 0 }
  const decided = []
  const fragments = new FragmentJoiner({
    decide: async text => {
      decided.push(text)
      const command = parseCommand(text)
      return command ? [command] : []
    },
    now: () => clock.t
  })
  return { fragments, clock, decided }
}

test('"zbierz szesnaście" waits for the resource, which completes it', async () => {
  const { fragments, clock } = joiner()
  const first = await fragments.handle('Zbierz szesnaście.')
  assert.strictEqual(first.kind, 'incomplete')
  assert.strictEqual(first.actions[0].action, ACTIONS.COLLECT)

  clock.t = 4000 // the bot asked "Co mam zebrać?" in between
  const second = await fragments.handle('Żelaza.')
  assert.strictEqual(second.kind, 'complete')
  assert.strictEqual(second.text, 'Zbierz szesnaście. Żelaza.')
  assert.deepStrictEqual(second.actions, [{ action: ACTIONS.COLLECT, params: { resource: 'iron', count: 16 } }])
})

test('"daj mi" alone does not give everything away', async () => {
  const { fragments, clock } = joiner()
  assert.strictEqual((await fragments.handle('Daj mi')).kind, 'incomplete')
  clock.t = 1500
  const rest = await fragments.handle('wszystko.')
  assert.strictEqual(rest.kind, 'complete')
  assert.deepStrictEqual(rest.actions[0].params, { resource: null, all: true })
})

test('two unrecognized fragments in quick succession are joined', async () => {
  const { fragments, clock } = joiner()
  assert.strictEqual((await fragments.handle('Za')).kind, 'none')
  clock.t = 1000
  const rest = await fragments.handle('mną!')
  assert.strictEqual(rest.kind, 'complete')
  assert.strictEqual(rest.actions[0].action, ACTIONS.FOLLOW)
})

test('up to three fragments', async () => {
  const { fragments, clock } = joiner()
  await fragments.handle('ustaw')
  clock.t = 1000
  assert.strictEqual((await fragments.handle('sobie')).kind, 'none')
  clock.t = 2000
  const third = await fragments.handle('spawn')
  assert.strictEqual(third.text, 'ustaw sobie spawn')
  assert.strictEqual(third.actions[0].action, ACTIONS.SET_SPAWN)

  clock.t = 2500
  await fragments.handle('a')
  clock.t = 3000
  await fragments.handle('b')
  clock.t = 3500
  await fragments.handle('c')
  clock.t = 4000
  assert.strictEqual((await fragments.handle('d')).text, 'd', 'no more than three parts')
})

test('a full command on its own wins over joining, and drops what was pending', async () => {
  const { fragments, clock, decided } = joiner()
  await fragments.handle('Zbierz szesnaście.')
  clock.t = 2000
  const stop = await fragments.handle('Stój!')
  assert.strictEqual(stop.text, 'Stój!')
  assert.strictEqual(stop.actions[0].action, ACTIONS.STOP)
  assert.ok(!decided.includes('Zbierz szesnaście. Stój!'), 'a complete command is not joined at all')

  clock.t = 3000
  assert.strictEqual((await fragments.handle('żelaza')).kind, 'none', 'nothing left to complete')
})

test('fragments too far apart are not joined', async () => {
  const { fragments, clock } = joiner()
  await fragments.handle('Za')
  clock.t = 5000
  assert.strictEqual((await fragments.handle('mną')).kind, 'none')

  await fragments.handle('Zbierz szesnaście.')
  clock.t = 30000
  assert.strictEqual((await fragments.handle('żelaza')).kind, 'none')
})

test('the answer to "Co mam zebrać?" may come 11 s later, as it did in game', async () => {
  const { fragments, clock } = joiner()
  await fragments.handle('Wykop.')
  clock.t = 11000
  const answer = await fragments.handle('16 żelaza.')
  assert.strictEqual(answer.kind, 'complete')
  assert.deepStrictEqual(answer.actions[0].params, { resource: 'iron', count: 16 })
})
