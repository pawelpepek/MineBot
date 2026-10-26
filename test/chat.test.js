const test = require('node:test')
const assert = require('node:assert')
const { tellHeard, createSay } = require('../src/chat')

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

const { itemListCommands, legendCommand } = require('../src/chat')
const registry = require('prismarine-registry')('1.21.11')

test('items are coloured by kind, and every command fits the chat limit', () => {
  const entries = [
    { name: 'diamond_sword', displayName: 'Diamond Sword', count: 1 },
    { name: 'raw_iron', displayName: 'Raw Iron', count: 9 },
    { name: 'bread', displayName: 'Bread', count: 4 },
    { name: 'cobblestone', displayName: 'Cobblestone', count: 64 },
    { name: 'oak_log', displayName: 'Oak Log', count: 23 },
    ...Array.from({ length: 30 }, (_, i) => ({ name: 'oak_planks', displayName: `Plank ${i}`, count: 2 }))
  ]
  const commands = itemListCommands('Owner', 'Mam: ', entries, registry)
  assert.ok(commands.length > 1)
  assert.ok(commands.every(c => c.length <= 256), commands.map(c => c.length).join(','))
  const colours = Object.fromEntries(commands.flatMap(c => JSON.parse(c.replace(/^\/tellraw \S+ /, '')))
    .filter(p => typeof p === 'object').map(p => [p.text, p.color]))
  assert.strictEqual(colours['Diamond Sword'], 'aqua')
  assert.strictEqual(colours['9× Raw Iron'], 'gold')
  assert.strictEqual(colours['4× Bread'], 'green')
  assert.strictEqual(colours['64× Cobblestone'], 'gray')
  assert.strictEqual(colours['23× Oak Log'], 'white')
})

test('the legend names the colours', () => {
  assert.match(legendCommand('Owner'), /sprzęt.*cenne.*jedzenie.*bloki/)
})

test('the same words are not repeated within seconds, different answers are', () => {
  const bot = fakeBot()
  const say = createSay(bot)
  say('inventoryCount', 9, 'żelaza')
  say('inventoryCount', 9, 'żelaza')
  say('inventoryCount', 0, 'złota')
  assert.deepStrictEqual(bot.sent, ['Mam 9 sztuk żelaza.', 'Nie mam złota.'])
})
