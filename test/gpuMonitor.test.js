const test = require('node:test')
const assert = require('node:assert')
const { parseGpuLine } = require('../scripts/gpuMonitor')

test('a line of nvidia-smi becomes a GPU reading', () => {
  assert.deepStrictEqual(parseGpuLine('0, NVIDIA GeForce RTX 3060, 8, 11308, 12288, 50'),
    { index: 0, name: 'NVIDIA GeForce RTX 3060', load: 8, memoryUsed: 11308, memoryTotal: 12288, temperature: 50 })
})

test('a field the driver does not report is null, anything else is no reading', () => {
  assert.strictEqual(parseGpuLine('1, GeForce GTX 1060 6GB, [N/A], 512, 6144, [N/A]').load, null)
  assert.strictEqual(parseGpuLine('1, GeForce GTX 1060 6GB, [N/A], 512, 6144, [N/A]').temperature, null)
  assert.strictEqual(parseGpuLine('NVIDIA-SMI has failed because it could not communicate with the NVIDIA driver.'), null)
  assert.strictEqual(parseGpuLine(''), null)
})
