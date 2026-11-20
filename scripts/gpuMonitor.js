// GPU load and memory of this PC for the MineBot panel: one `nvidia-smi` that prints a line per GPU
// every interval (-lms), so nothing is started over and over. Used by the panel for its own PC and by
// an agent session for the other (scripts/agentSession.js).
const { spawn } = require('child_process')
const { eachLine } = require('./services')

const FIELDS = 'index,name,utilization.gpu,memory.used,memory.total,temperature.gpu'

// One line of `nvidia-smi --query-gpu=<FIELDS> --format=csv,noheader,nounits`, or null.
// Memory is in MiB; a field the driver doesn't report ("[N/A]") is null.
function parseGpuLine (line) {
  const parts = line.split(',').map(part => part.trim())
  if (parts.length !== 6 || !/^\d+$/.test(parts[0])) return null
  const number = text => /^\d+(\.\d+)?$/.test(text) ? Number(text) : null
  const [index, name, load, memoryUsed, memoryTotal, temperature] = parts
  return { index: Number(index), name, load: number(load), memoryUsed: number(memoryUsed), memoryTotal: number(memoryTotal), temperature: number(temperature) }
}

// Calls onSample({ time, ...gpu }) for every GPU every intervalMs; onError(message) once if there is
// no nvidia-smi (no NVIDIA GPU, or no driver). Returns stop().
function watchGpu (onSample, { intervalMs = 2000, onError = () => {} } = {}) {
  let stopped = false
  let child
  try {
    child = spawn('nvidia-smi', [`--query-gpu=${FIELDS}`, '--format=csv,noheader,nounits', `-lms=${intervalMs}`], { windowsHide: true })
  } catch (err) {
    onError(err.message)
    return () => {}
  }
  child.on('error', err => onError(err.code === 'ENOENT' ? 'no nvidia-smi on this PC' : err.message))
  eachLine(child.stdout, line => {
    const gpu = parseGpuLine(line)
    if (gpu) onSample({ time: Date.now(), ...gpu })
  })
  child.stderr.resume()
  child.on('close', code => {
    if (!stopped && code !== 0) onError(`nvidia-smi exited (${code})`)
  })
  return () => {
    stopped = true
    child.kill()
  }
}

module.exports = { watchGpu, parseGpuLine }
