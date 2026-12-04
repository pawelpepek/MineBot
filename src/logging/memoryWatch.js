const fs = require('fs')
const path = require('path')
const v8 = require('v8')
const inspector = require('inspector')

const LOG_DIR = path.join(__dirname, '..', '..', 'logs')
const CHECK_MS = 60000
const REPORT_MS = 10 * 60000 // a line in the log this often, even when nothing grew
const REPORT_GROWTH_MB = 256 // and whenever the heap grew this much since the last line
const PROFILE_AT = [0.25, 0.5, 0.75] // of the heap limit: write a profile on passing each
const SAMPLING_INTERVAL = 128 * 1024 // bytes between samples: cheap enough to run all the time
const TOP = 6

// On Nov 22 the bot ran out of heap (about 4 GB) after 64 minutes of mining for the smelter,
// with no clue in the logs where the memory went. This watches the heap: a line in the log every
// ten minutes or on growth, and while it runs, V8's sampling heap profiler records where live
// memory was allocated. Each time the heap passes a quarter, half and three quarters of its limit,
// the profile goes to logs/heap-<time>.heapprofile (Chrome DevTools → Memory → Load) and the
// project code that allocated most of it is printed. In-process: no inspector port is opened.
function startMemoryWatch ({ dir = LOG_DIR, log = console.log } = {}) {
  const limitMb = v8.getHeapStatistics().heap_size_limit / 1048576
  const session = new inspector.Session()
  session.connect()
  const post = (method, params = {}) => new Promise((resolve, reject) =>
    session.post(method, params, (err, result) => err ? reject(err) : resolve(result)))
  post('HeapProfiler.startSampling', { samplingInterval: SAMPLING_INTERVAL })
    .catch(err => log(`Memory watch: no heap sampling (${err.message})`))

  let reportedMb = 0
  let reportedAt = Date.now()
  let passed = 0 // how many of PROFILE_AT the heap has passed
  const timer = setInterval(() => {
    const heapMb = process.memoryUsage().heapUsed / 1048576
    const now = Date.now()
    if (heapMb - reportedMb >= REPORT_GROWTH_MB || now - reportedAt >= REPORT_MS) {
      log(`Memory: heap ${Math.round(heapMb)} MB of ${Math.round(limitMb)} MB, rss ${Math.round(process.memoryUsage().rss / 1048576)} MB`)
      reportedMb = heapMb
      reportedAt = now
    }
    if (passed < PROFILE_AT.length && heapMb >= PROFILE_AT[passed] * limitMb) {
      passed++
      post('HeapProfiler.getSamplingProfile')
        .then(({ profile }) => {
          const file = path.join(dir, `heap-${new Date(now).toISOString().replace(/[:.]/g, '-')}.heapprofile`)
          fs.mkdirSync(dir, { recursive: true })
          fs.writeFileSync(file, JSON.stringify(profile))
          log(`Memory: heap ${Math.round(heapMb)} MB, profile in ${path.relative(process.cwd(), file)}; most kept by:\n${
            topAllocators(profile).map(({ frame, mb }) => `  ${mb.toFixed(0).padStart(5)} MB  ${frame}`).join('\n')}`)
        })
        .catch(err => log(`Memory: profile failed (${err.message})`))
    }
  }, CHECK_MS)
  timer.unref()
  return () => {
    clearInterval(timer)
    session.disconnect()
  }
}

// Live bytes of a sampling heap profile grouped by the nearest frame in the project's own code
// (not node_modules, not Node itself) on each allocation's stack, the largest first.
function topAllocators (profile, count = TOP, projectDir = path.join(__dirname, '..', '..')) {
  // a file URL or a path, Windows or not → "d:/dir/file.js"
  const normal = location => decodeURI(location).replace(/^file:\/\//, '').replace(/\\/g, '/').replace(/^\/([a-z]:)/i, '$1')
  const project = normal(projectDir).toLowerCase() + '/' // Windows paths: any case
  const isOwn = frame => {
    const file = normal(frame.url).toLowerCase()
    return file.startsWith(project) && !file.includes('/node_modules/')
  }
  const label = frame => `${frame.functionName || '(anonymous)'} ${normal(frame.url).slice(project.length)}:${frame.lineNumber + 1}`
  const totals = new Map()
  const walk = (node, own) => {
    const here = isOwn(node.callFrame) ? node.callFrame : own
    if (node.selfSize > 0) {
      const key = here ? label(here) : '(outside the project)'
      totals.set(key, (totals.get(key) ?? 0) + node.selfSize)
    }
    for (const child of node.children ?? []) walk(child, here)
  }
  walk(profile.head, null)
  return [...totals]
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([frame, bytes]) => ({ frame, mb: bytes / 1048576 }))
}

module.exports = { startMemoryWatch, topAllocators }
