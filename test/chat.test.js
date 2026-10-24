const test = require('node:test')
const assert = require('node:assert')
const { tellHeard } = require('../src/chat')

function fakeBot () {
  const sent = []
  return { sent, chat: message => sent.push(message) }
}

test('what was heard goes privately to the owner', () => {
  const bot = fakeBot()
  tellHeard(bot, 'Owner', 'chodź za mną', true)
  const [command] = bot.sent
  assert.match(command, /^\/tellraw Owner \[/)
  const components = JSON.parse(command.slice('/tellraw Owner '.length))
  assert.strictEqual(components[1].text, 'chodź za mną')
  assert.strictEqual(components[2], '')
})

test('text that was not a command is marked', () => {
  const bot = fakeBot()
  tellHeard(bot, 'Owner', 'jaka ładna pogoda', false)
  assert.match(bot.sent[0], /\(\?\)/)
})

test('quotes in the text cannot break out of the JSON', () => {
  const bot = fakeBot()
  tellHeard(bot, 'Owner', 'powiedz "hej"}], {"text":"x', true)
  const components = JSON.parse(bot.sent[0].slice('/tellraw Owner '.length))
  assert.strictEqual(components[1].text, 'powiedz "hej"}], {"text":"x')
})

test('long text is shortened to fit the chat limit', () => {
  const bot = fakeBot()
  tellHeard(bot, 'Owner', 'a'.repeat(500), false)
  assert.ok(bot.sent[0].length <= 256, `${bot.sent[0].length} characters`)
})
