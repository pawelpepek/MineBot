const test = require('node:test')
const assert = require('node:assert')
const { topAllocators } = require('../src/logging/memoryWatch')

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
