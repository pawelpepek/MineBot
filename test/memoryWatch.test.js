const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { topAllocators, topFunctions, botCounts } = require('../src/logging/memoryWatch')

const MB = 1048576
const frame = (functionName, url, lineNumber = 0) => ({ functionName, url, lineNumber })
const node = (callFrame, selfSize, children = []) => ({ callFrame, selfSize, children })

test('live memory is credited to the nearest project frame on the stack', () => {
  const profile = {
    head: node(frame('(root)', ''), 0, [
      node(frame('tick', 'file:///D:/Game/MineBot/src/tasks/taskManager.js', 9), 0, [
        node(frame('push', 'file:///D:/Game/MineBot/node_modules/lib/heap.js'), 30 * MB),
        node(frame('remember', 'D:\\Game\\MineBot\\src\\water.js', 41), 5 * MB)
      ]),
      node(frame('onData', 'node:internal/stream'), 2 * MB)
    ])
  }
  assert.deepStrictEqual(topAllocators(profile, 6, 'D:\\Game\\MineBot'), [
    { frame: 'tick src/tasks/taskManager.js:10', mb: 30 },
    { frame: 'remember src/water.js:42', mb: 5 },
    { frame: '(outside the project)', mb: 2 }
  ])
})

test('only the largest are listed', () => {
  const profile = {
    head: node(frame('(root)', ''), 0, [
      node(frame('a', 'file:///p/src/a.js'), 1 * MB),
      node(frame('b', 'file:///p/src/b.js'), 3 * MB),
      node(frame('c', 'file:///p/src/c.js'), 2 * MB)
    ])
  }
  assert.deepStrictEqual(topAllocators(profile, 2, '/p').map(t => t.frame), ['b src/b.js:1', 'c src/c.js:1'])
})

test('live memory is credited to the function that allocated it, a library\'s too', () => {
  const profile = {
    head: node(frame('(root)', ''), 0, [
      node(frame('tick', 'file:///D:/Game/MineBot/src/tasks/taskManager.js', 9), 0, [
        node(frame('compute', 'file:///D:/Game/MineBot/node_modules/mineflayer-pathfinder/lib/astar.js', 82), 30 * MB),
        node(frame('remember', 'D:\\Game\\MineBot\\src\\water.js', 41), 5 * MB)
      ]),
      node(frame('compute', 'file:///D:/Game/MineBot/node_modules/mineflayer-pathfinder/lib/astar.js', 82), 10 * MB),
      node(frame('(garbage collector)', ''), 1 * MB)
    ])
  }
  assert.deepStrictEqual(topFunctions(profile), [
    { frame: 'compute node_modules/mineflayer-pathfinder/lib/astar.js:83', mb: 40 },
    { frame: 'remember src/water.js:42', mb: 5 },
    { frame: '(garbage collector)', mb: 1 }
  ])
})

test('the bot\'s counts: listeners with the busiest events, entities, chunk columns', () => {
  const bot = new EventEmitter()
  bot.setMaxListeners(0)
  for (let i = 0; i < 5; i++) bot.on('physicsTick', () => {})
  for (let i = 0; i < 3; i++) bot.on('diggingAborted', () => {})
  bot.on('chat', () => {})
  bot.on('end', () => {})
  bot.entities = { 1: {}, 2: {} }
  bot.world = { async: { columns: { '0,0': {}, '0,1': {}, '1,0': {} } } }
  assert.strictEqual(botCounts(bot), 'listeners 10 (physicsTick 5, diggingAborted 3, chat 1), entities 2, chunks 3')
  assert.strictEqual(botCounts(null), '')
})
