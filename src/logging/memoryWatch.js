const fs = require('fs')
const path = require('path')
const v8 = require('v8')
const inspector = require('inspector')
const { logPath } = require('../paths')

const LOG_DIR = logPath()
const CHECK_MS = 60000
const REPORT_MS = 10 * 60000 // a line in the log this often, even when nothing grew
const REPORT_GROWTH_MB = 256 // and whenever the heap grew this much since the last line
// When to write a profile: on passing each of these. A normal session stays near 60 MB (Dec 4: 20
// minutes of mining down to y 4, flat), so 512 MB is already far gone — and the profile comes well
// before the bot dies.
const PROFILE_AT_MB = [512]
const PROFILE_AT = [0.25, 0.5, 0.75] // of the heap limit, after those
const SAMPLING_INTERVAL = 128 * 1024 // bytes between samples: cheap enough to run all the time
const TOP = 6
const TOP_EVENTS = 3

// On Nov 22 the bot ran out of heap (about 4 GB) after 64 minutes of mining for the smelter,
// with no clue in the logs where the memory went. This watches the heap: a line in the log every
// ten minutes or on growth, and while it runs, V8's sampling heap profiler records where live
// memory was allocated. Each time the heap passes 512 MB and a quarter, half and three quarters of
// its limit, the profile goes to logs/heap-<time>.heapprofile (Chrome DevTools → Memory → Load) and
// what allocated most of it is printed: by the project's own code, and by function wherever it is —
// pathfinder, mineflayer and the chunk code are not the project's, and reading the code didn't
// clear them (Dec 5: one 20 s pathfinder search holds up to ~200 MB, but lets go of it after).
// details(): a few counts about the bot for each line (botCounts), to tell what grows between them.
// In-process: no inspector port is opened.
function startMemoryWatch ({ dir = LOG_DIR, log = console.log, details = () => '' } = {}) {
  const limitMb = v8.getHeapStatistics().heap_size_limit / 1048576
  const thresholds = [...PROFILE_AT_MB, ...PROFILE_AT.map(share => share * limitMb)].filter(mb => mb < limitMb).sort((a, b) => a - b)
  const session = new inspector.Session()
  session.connect()
  const post = (method, params = {}) => new Promise((resolve, reject) =>
    session.post(method, params, (err, result) => err ? reject(err) : resolve(result)))
  post('HeapProfiler.startSampling', { samplingInterval: SAMPLING_INTERVAL })
    .catch(err => log(`Memory watch: no heap sampling (${err.message})`))

  let reportedMb = 0
  let reportedAt = Date.now()
  let passed = 0 // how many of the thresholds the heap has passed
  const timer = setInterval(() => {
    const heapMb = process.memoryUsage().heapUsed / 1048576
    const now = Date.now()
    if (heapMb - reportedMb >= REPORT_GROWTH_MB || now - reportedAt >= REPORT_MS) {
      log(`Memory: heap ${Math.round(heapMb)} MB of ${Math.round(limitMb)} MB, rss ${Math.round(process.memoryUsage().rss / 1048576)} MB${withDetails(details)}`)
      reportedMb = heapMb
      reportedAt = now
    }
    if (passed < thresholds.length && heapMb >= thresholds[passed]) {
      while (passed < thresholds.length && heapMb >= thresholds[passed]) passed++
      post('HeapProfiler.getSamplingProfile')
        .then(({ profile }) => {
          const file = path.join(dir, `heap-${new Date(now).toISOString().replace(/[:.]/g, '-')}.heapprofile`)
          fs.mkdirSync(dir, { recursive: true })
          fs.writeFileSync(file, JSON.stringify(profile))
          const list = rows => rows.map(({ frame, mb }) => `  ${mb.toFixed(0).padStart(5)} MB  ${frame}`).join('\n')
          log(`Memory: heap ${Math.round(heapMb)} MB, profile in ${path.relative(process.cwd(), file)}${withDetails(details)}\n` +
            `most kept by the project's code:\n${list(topAllocators(profile))}\nmost kept by function:\n${list(topFunctions(profile))}`)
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

// details() for a log line; a failure there must not stop the watch.
function withDetails (details) {
  try {
    const text = details()
    return text ? `; ${text}` : ''
  } catch (err) {
    return `; no details (${err.message})`
  }
}

// What could pile up in a long session, as a short text: the bot's event listeners (in all, and the
// events with most of them), entities it tracks, chunk columns it holds. → '' without a bot.
function botCounts (bot) {
  if (!bot) return ''
  const events = bot.eventNames().map(name => [String(name), bot.listenerCount(name)]).sort((a, b) => b[1] - a[1])
  const listeners = events.reduce((sum, [, n]) => sum + n, 0)
  const top = events.slice(0, TOP_EVENTS).map(([name, n]) => `${name} ${n}`).join(', ')
  const columns = bot.world?.async?.columns
  return [
    `listeners ${listeners}${top ? ` (${top})` : ''}`,
    `entities ${Object.keys(bot.entities ?? {}).length}`,
    columns ? `chunks ${Object.keys(columns).length}` : null
  ].filter(Boolean).join(', ')
}

// "d:/dir/file.js" from a file URL or a path, Windows or not.
function normalUrl (location) {
  return decodeURI(location).replace(/^file:\/\//, '').replace(/\\/g, '/').replace(/^\/([a-z]:)/i, '$1')
}

// Live bytes of a sampling heap profile grouped by the nearest frame in the project's own code
// (not node_modules, not Node itself) on each allocation's stack, the largest first.
function topAllocators (profile, count = TOP, projectDir = path.join(__dirname, '..', '..')) {
  const project = normalUrl(projectDir).toLowerCase() + '/' // Windows paths: any case
  const isOwn = frame => {
    const file = normalUrl(frame.url).toLowerCase()
    return file.startsWith(project) && !file.includes('/node_modules/')
  }
  const label = frame => `${frame.functionName || '(anonymous)'} ${normalUrl(frame.url).slice(project.length)}:${frame.lineNumber + 1}`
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
  return largest(totals, count)
}

// Live bytes of a sampling heap profile grouped by the function that allocated them, wherever it
// is: a library's, Node's, or the project's — "compute node_modules/mineflayer-pathfinder/lib/astar.js:83".
function topFunctions (profile, count = TOP) {
  const label = ({ functionName, url, lineNumber }) => {
    const file = normalUrl(url)
    const modules = file.lastIndexOf('/node_modules/')
    const short = modules >= 0 ? file.slice(modules + 1) : file.split('/').slice(-2).join('/')
    return `${functionName || '(anonymous)'}${short ? ` ${short}:${lineNumber + 1}` : ''}`
  }
  const totals = new Map()
  const walk = node => {
    if (node.selfSize > 0) {
      const key = label(node.callFrame)
      totals.set(key, (totals.get(key) ?? 0) + node.selfSize)
    }
    for (const child of node.children ?? []) walk(child)
  }
  walk(profile.head)
  return largest(totals, count)
}

function largest (totals, count) {
  return [...totals]
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([frame, bytes]) => ({ frame, mb: bytes / 1048576 }))
}

module.exports = { startMemoryWatch, topAllocators, topFunctions, botCounts }
