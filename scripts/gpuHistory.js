const HISTORY_MS = 5 * 60 * 1000

// GPU readings of every PC (this one's from scripts/gpuMonitor.js, the others' from their agents),
// kept for the last HISTORY_MS for the panel's chart. onSample(machine, gpu) for every reading
// (gpu: { index, name, memoryTotal, time, load, memoryUsed, temperature } or { error }).
class GpuHistory {
  constructor ({ onSample = () => {}, historyMs = HISTORY_MS } = {}) {
    this.onSample = onSample
    this.historyMs = historyMs
    this.machines = {} // machine id → { error, gpus: { index → { name, memoryTotal, samples } } }
  }

  record (machine, sample) {
    const entry = this.machines[machine] || (this.machines[machine] = { error: null, gpus: {} })
    if (sample.error) {
      entry.error = sample.error
      return this.onSample(machine, { error: sample.error })
    }
    entry.error = null
    const { index, name, memoryTotal, time, load, memoryUsed, temperature } = sample
    const gpu = entry.gpus[index] || (entry.gpus[index] = { name, memoryTotal, samples: [] })
    Object.assign(gpu, { name, memoryTotal })
    gpu.samples.push({ time, load, memoryUsed, temperature })
    while (gpu.samples.length && gpu.samples[0].time < time - this.historyMs) gpu.samples.shift()
    this.onSample(machine, { index, name, memoryTotal, time, load, memoryUsed, temperature })
  }

  // Everything kept, for a page that just opened; label(id): the PC's name.
  all (label) {
    return Object.fromEntries(Object.entries(this.machines).map(([id, entry]) => [id, { name: label(id), ...entry }]))
  }
}

module.exports = { GpuHistory }
