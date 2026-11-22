// The MineBot panel: a window to start and stop MineBot's parts on every PC (the Minecraft server,
// the bot, Basal, the LLM, the microphone, Whisper), pick which PC runs each, switch the microphone and
// change the models (doc/architecture.md#panel).
//   npm run panel            open it; a second start only opens the window of the running one
//   npm run panel:install    a desktop and Start menu shortcut that opens it without a console
//   npm run panel -- --no-window   only print its address (to open it in another browser)
//   npm run panel -- --port=8768   another port than panel.port (a second panel while testing)
// A small HTTP server on 127.0.0.1 serves panel/ and the panel's API; the window is Edge in app mode
// with its own profile. Closing the window stops MineBot on every PC (the Minecraft server keeps
// running in its own window), like Ctrl+C in npm run play. Output also goes to logs/panel.log.
const { execFileSync, spawn } = require('child_process')
const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')
const { PanelController } = require('./panelControl')
const { SERVICES } = require('./panelSettings')
const { icon } = require('./panelIcon')

const ROOT = path.join(__dirname, '..')
const CONFIG_PATH = path.join(ROOT, 'config.json')
const PAGE_DIR = path.join(ROOT, 'panel')
const LOG_PATH = path.join(ROOT, 'logs', 'panel.log')
const DEFAULT_PORT = 8767
const NO_WINDOW_MS = 15000 // the window closed (or reloads): stop after this long without it
const FIRST_WINDOW_MS = 120000
const PAGES = { '/': ['index.html', 'text/html'], '/panel.js': ['panel.js', 'text/javascript'], '/panel.css': ['panel.css', 'text/css'] }
const APP_DIR = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'MineBot')

// Started from the shortcut there is no console to print an error to.
function fatal (message) {
  console.error(message)
  if (!process.stdout.isTTY && process.platform === 'win32') {
    try {
      execFileSync('powershell', ['-NoProfile', '-Command',
        'Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show($env:MINEBOT_MESSAGE, \'MineBot\') | Out-Null'],
      { env: { ...process.env, MINEBOT_MESSAGE: message }, stdio: 'ignore' })
    } catch {}
  }
  process.exit(1)
}

function panelPort () {
  const flag = process.argv.find(arg => arg.startsWith('--port='))
  if (flag) return Number(flag.slice('--port='.length))
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')).panel?.port || DEFAULT_PORT
  } catch {
    return DEFAULT_PORT
  }
}

function openWindow (url) {
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    .filter(Boolean)
    .map(dir => path.join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    .find(file => fs.existsSync(file))
  if (edge) {
    // Its own profile: a window of its own, apart from the user's browsing, sign-ins and tabs.
    const profile = path.join(APP_DIR, 'panel-window')
    spawn(edge, [`--app=${url}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=1180,880'],
      { detached: true, stdio: 'ignore' }).unref()
  } else if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref()
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
  }
  console.log(`MineBot panel: ${url}`)
}

// --- npm run panel:install -------------------------------------------------------------

function install () {
  fs.mkdirSync(APP_DIR, { recursive: true })
  const launcher = path.join(APP_DIR, 'panel.vbs')
  const quote = text => text.replace(/"/g, '""')
  fs.writeFileSync(launcher, `CreateObject("WScript.Shell").Run """${quote(process.execPath)}"" ""${quote(__filename)}""", 0, False\r\n`)
  const iconFile = path.join(APP_DIR, 'minebot.ico')
  fs.writeFileSync(iconFile, icon())
  const script = ['Desktop', 'Programs'].map(folder =>
    `$s = (New-Object -ComObject WScript.Shell).CreateShortcut([IO.Path]::Combine([Environment]::GetFolderPath('${folder}'), 'MineBot.lnk')); ` +
    '$s.TargetPath = "$env:SystemRoot\\System32\\wscript.exe"; $s.Arguments = \'"\' + $env:MINEBOT_LAUNCHER + \'"\'; ' +
    '$s.WorkingDirectory = $env:MINEBOT_ROOT; $s.IconLocation = $env:MINEBOT_ICON; $s.Description = \'MineBot panel\'; $s.Save()').join('; ')
  execFileSync('powershell', ['-NoProfile', '-Command', script], {
    env: { ...process.env, MINEBOT_LAUNCHER: launcher, MINEBOT_ROOT: ROOT, MINEBOT_ICON: `${iconFile},0` },
    stdio: 'inherit'
  })
  console.log('Shortcut "MineBot" added to the desktop and the Start menu. It opens the panel without a console window.')
}

// --- the HTTP side ---------------------------------------------------------------------

function sendJson (res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}

function readJson (req) {
  return new Promise((resolve, reject) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', chunk => {
      body += chunk
      if (body.length > 65536) req.destroy(new Error('too large'))
    })
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {})
      } catch {
        reject(new Error('not JSON'))
      }
    })
    req.on('error', reject)
  })
}

function serve (port) {
  const origin = `http://127.0.0.1:${port}`
  const clients = new Set()
  let controller = null
  let closeTimer = null

  function broadcast (event, data) {
    const text = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
    for (const res of clients) res.write(text)
  }

  function notice (message) {
    broadcast('notice', { message })
  }

  function shutdown () {
    console.log('Stopping MineBot...')
    controller?.shutdown()
    for (const res of clients) res.end()
    setTimeout(() => process.exit(0), 1500)
  }

  function closeLater (ms) {
    clearTimeout(closeTimer)
    closeTimer = setTimeout(shutdown, ms)
  }

  // Long work runs on after the answer; the page follows the states, and failures come as a notice.
  function inBackground (work) {
    work().catch(err => notice(err.message))
  }

  const service = body => {
    if (!SERVICES.some(row => row.service === body.service)) throw new Error(`Unknown service ${body.service}`)
    return body.service
  }

  const actions = {
    '/api/start': body => inBackground(() => controller.startService(service(body))),
    '/api/stop': body => inBackground(() => controller.stopService(service(body))),
    '/api/restart': body => inBackground(() => controller.restartService(service(body))),
    '/api/start-all': () => inBackground(() => controller.startAll()),
    '/api/stop-all': () => inBackground(() => controller.stopAll()),
    '/api/reconnect': body => {
      if (!Object.hasOwn(controller.raw.machines, body.machine) || body.machine === controller.here) throw new Error('No such PC')
      controller.connect(body.machine)
    },
    // applyChanges (scripts/panelSettings.js) refuses anything it doesn't list
    '/api/settings': body => controller.saveSettings(body.changes),
    '/api/mics': async body => ({ devices: await controller.mics(Math.min(Number(body.seconds) || 0, 10)) }),
    '/api/quit': () => setTimeout(shutdown, 100)
  }

  const server = http.createServer(async (req, res) => {
    // Only this panel's own page may use it: a web page elsewhere can't, even through DNS rebinding.
    if (req.headers.host !== `127.0.0.1:${port}`) return sendJson(res, 403, { error: 'forbidden' })
    const { pathname } = new URL(req.url, origin)
    try {
      if (req.method === 'GET') {
        if (PAGES[pathname]) {
          const [file, type] = PAGES[pathname]
          res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' })
          return res.end(fs.readFileSync(path.join(PAGE_DIR, file)))
        }
        if (pathname === '/api/ping') return sendJson(res, 200, { app: 'minebot-panel' })
        if (pathname === '/api/state') return sendJson(res, 200, controller.snapshot())
        if (pathname === '/api/logs') return sendJson(res, 200, controller.logs.slice(-1000))
        if (pathname === '/api/gpu') return sendJson(res, 200, controller.gpuHistory())
        if (pathname === '/api/events') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' })
          res.write(`event: state\ndata: ${JSON.stringify(controller.snapshot())}\n\n`)
          clients.add(res)
          clearTimeout(closeTimer)
          req.on('close', () => {
            clients.delete(res)
            if (clients.size === 0) closeLater(NO_WINDOW_MS)
          })
          return
        }
        return sendJson(res, 404, { error: 'not found' })
      }
      // A cross-site form or fetch can't send these: JSON needs a CORS preflight, which never succeeds here.
      if (req.method !== 'POST' || req.headers.origin !== origin || !String(req.headers['content-type']).startsWith('application/json')) {
        return sendJson(res, 403, { error: 'forbidden' })
      }
      const action = actions[pathname]
      if (!action) return sendJson(res, 404, { error: 'not found' })
      const result = await action(await readJson(req))
      sendJson(res, 200, result || { ok: true })
    } catch (err) {
      sendJson(res, 400, { error: err.message })
    }
  })

  server.on('error', async err => {
    if (err.code !== 'EADDRINUSE') return fatal(`MineBot panel: ${err.message}`)
    // Already running: open its window.
    try {
      const answer = await fetch(`${origin}/api/ping`).then(r => r.json())
      if (answer.app === 'minebot-panel') {
        openWindow(origin)
        return process.exit(0)
      }
    } catch {}
    fatal(`Port ${port} is taken by another program - set "panel": { "port": ... } in config.json`)
  })

  server.listen(port, '127.0.0.1', () => {
    try {
      controller = new PanelController({
        configPath: CONFIG_PATH,
        logPath: LOG_PATH,
        onChange: () => broadcast('state', controller.snapshot()),
        onLog: entry => {
          console.log(`[${entry.source}] ${entry.line}`)
          broadcast('log', entry)
        },
        onGpu: (machine, gpu) => broadcast('gpu', { machine, machineName: controller?.machineLabel(machine) ?? machine, ...gpu })
      })
    } catch (err) {
      return fatal(`MineBot panel: ${err.message}`)
    }
    if (process.argv.includes('--no-window')) console.log(`MineBot panel: ${origin}`)
    else openWindow(origin)
    closeLater(FIRST_WINDOW_MS)
  })

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

if (process.argv.includes('--install')) install()
else serve(panelPort())
