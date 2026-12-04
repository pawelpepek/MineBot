const test = require('node:test')
const assert = require('node:assert')
const { parseReply, isLocatorReply } = require('../src/movement/ownerLocator')

test('parses the position reply', () => {
  const reply = parseReply('Owner has the following entity data: [-120.5d, 64.0d, 33.25d]', 'Owner')
  assert.deepStrictEqual([reply.position.x, reply.position.y, reply.position.z], [-120.5, 64, 33.25])
})

test('parses the dimension reply without the namespace', () => {
  assert.deepStrictEqual(parseReply('Owner has the following entity data: "minecraft:the_nether"', 'Owner'), { dimension: 'the_nether' })
})

test('ignores replies about other players', () => {
  assert.strictEqual(parseReply('Other has the following entity data: [1.0d, 2.0d, 3.0d]', 'Owner'), null)
})

test('a player typing the reply text in chat does not count', () => {
  const spoof = '<Prankster> Owner has the following entity data: [1.0d, 2.0d, 3.0d]'
  assert.strictEqual(parseReply(spoof, 'Owner'), null)
  assert.strictEqual(isLocatorReply(spoof), false)
})

test('recognizes locator replies so they can be kept out of the console log', () => {
  assert.strictEqual(isLocatorReply('Owner has the following entity data: "minecraft:overworld"'), true)
  assert.strictEqual(isLocatorReply('<Owner> hej'), false)
})
