// The in-game tests' world: a real Minecraft server, the owner as a second client, and the bot as
// npm start makes it — so a scenario checks what pathfinder, physics and the server really do, which
// the unit tests (test/) fake. Slow (minutes) and not for CI: run them with `npm run test:game`
// before and after bigger changes. See doc/server.md#in-game-tests.
//
// Needs the dev test server in server/ (`scripts\setup-server.ps1 -Test`: Java, server.jar, the
// EULA, a flat world). Each run starts it on its own port with a fresh world of its own (WORLD), so
// the world you play in there is left alone, and the bot keeps its places and logs in a temporary
// folder (MINEBOT_HOME, src/paths.js), not in data/ and logs/.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn } = require('child_process')
const mineflayer = require('mineflayer')

const ROOT = path.join(__dirname, '..')
const SERVER_DIR = path.join(ROOT, 'server')
const WORLD = 'gametest-world' // deleted and made again on every run
const PORT = 25599 // not the test server's own, so one that is already running doesn't clash
const READY_MS = 180000 // the first start makes the world
const STOP_MS = 30000
const GROUND = -60 // where feet stand in a default flat world (grass at -61)

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// Waits until check() gives something truthy, and gives it back; fails with `what` after `timeout`.
async function until (check, { timeout = 30000, every = 250, what = 'the condition' } = {}) {
  const end = Date.now() + timeout
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) throw new Error(`Timed out after ${timeout / 1000} s waiting for ${what}`)
    await sleep(every)
  }
}

// The Java the test server was set up with: setup-server.ps1 writes it into start.bat.
function serverJava () {
  const startBat = path.join(SERVER_DIR, 'start.bat')
  const missing = 'No test server in server/ - run once: powershell -ExecutionPolicy Bypass -File scripts\\setup-server.ps1 -Test'
  if (!fs.existsSync(startBat) || !fs.existsSync(path.join(SERVER_DIR, 'server.jar'))) throw new Error(missing)
  if (!/eula=true/.test(fs.readFileSync(path.join(SERVER_DIR, 'eula.txt'), 'utf8'))) throw new Error(missing)
  const java = fs.readFileSync(startBat, 'utf8').match(/"([^"]*java(?:\.exe)?)"/i)?.[1]
  if (!java) throw new Error(`No Java in ${startBat} - run setup-server.ps1 -Test again`)
  return java
}

// The server, with a fresh WORLD. → { run(command), lines, stop() }
async function startServer () {
  fs.rmSync(path.join(SERVER_DIR, WORLD), { recursive: true, force: true })
  const child = spawn(serverJava(), ['-Xms1G', '-Xmx2G', '-jar', 'server.jar', '--nogui', '--world', WORLD, '--port', String(PORT)],
    { cwd: SERVER_DIR, stdio: ['pipe', 'pipe', 'pipe'] })
  const lines = [] // the last lines, shown when something goes wrong
  let seen = 0 // lines seen in all
  let ready = false
  const onData = data => {
    for (const line of data.toString().split(/\r?\n/).filter(Boolean)) {
      lines.push(line)
      seen++
      if (lines.length > 300) lines.shift()
      if (/Done \([\d.,]+s\)!/.test(line)) ready = true
    }
  }
  child.stdout.on('data', onData)
  child.stderr.on('data', onData)
  let exited = false
  child.on('exit', () => { exited = true })
  await until(() => ready || exited, { timeout: READY_MS, what: 'the server to start' })
  if (exited) throw new Error(`The server stopped while starting:\n${lines.slice(-30).join('\n')}`)
  return {
    lines,
    // A console command (no slash); the server needs a moment to carry it out. One the server
    // refuses fails the scenario: in 1.21.11 the game rules were renamed, and the old names were
    // refused without a word while zombies spawned into the night of a fight.
    async run (command, settle = 300) {
      const before = seen
      child.stdin.write(`${command}\n`)
      await sleep(settle)
      const said = lines.slice(Math.max(0, lines.length - (seen - before)))
      if (said.some(line => /Incorrect argument|Unknown or incomplete command|Unknown command/.test(line))) {
        throw new Error(`The server refused "${command}":\n${said.join('\n')}`)
      }
    },
    async stop () {
      if (exited) return
      child.stdin.write('stop\n')
      await until(() => exited, { timeout: STOP_MS, what: 'the server to stop' }).catch(() => child.kill())
    }
  }
}

function connect (options) {
  const client = mineflayer.createBot({ host: '127.0.0.1', port: PORT, auth: 'offline', ...options })
  return new Promise((resolve, reject) => {
    client.once('spawn', () => resolve(client))
    client.once('kicked', reason => reject(new Error(`${options.username} was kicked: ${JSON.stringify(reason)}`)))
    client.once('error', reject)
  })
}

// The server, the owner (a client under the owner's name from config.json, in creative so mobs leave
// it alone) and the bot. → the world the scenarios use.
async function startWorld () {
  process.env.MINEBOT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'minebot-gametest-'))
  // only now: these read MINEBOT_HOME when they are loaded
  const { loadConfig } = require('../src/config')
  const { createBot } = require('../src/bot')
  const real = loadConfig()
  if (!real.owner) throw new Error('config.json has no "owner"')
  const ownerName = real.owner
  const botName = real.bot.username
  const server = await startServer()
  for (const name of [ownerName, botName]) {
    await server.run(`whitelist add ${name}`)
    await server.run(`op ${name}`)
  }
  // 1.21.11's names (before: doDaylightCycle, doWeatherCycle, doMobSpawning, doImmediateRespawn)
  for (const rule of ['advance_time false', 'advance_weather false', 'spawn_mobs false', 'spawn_monsters false', 'immediate_respawn true']) {
    await server.run(`gamerule ${rule}`)
  }
  await server.run('time set noon')

  const owner = await connect({ username: ownerName, version: real.server.version })
  await server.run(`gamemode creative ${ownerName}`)
  const config = {
    server: { host: '127.0.0.1', port: PORT, version: real.server.version },
    bot: { username: botName },
    voice: { enabled: false },
    decision: { engine: 'rules' }, // no Basal, no LLM: the rules alone, so the outcome doesn't hang on a model
    llm: null,
    owner: ownerName,
    players: []
  }
  const bot = createBot(config, null)
  await new Promise((resolve, reject) => {
    bot.once('spawn', resolve)
    bot.once('kicked', reason => reject(new Error(`The bot was kicked: ${JSON.stringify(reason)}`)))
  })
  await until(() => bot.pathfinder?.movements?.constructor.name === 'CompanionMovements', { what: 'the bot to set itself up' })

  const world = {
    server,
    owner,
    bot,
    ownerName,
    botName,
    run: (command, settle) => server.run(command, settle),
    // The owner says it on the chat, as the player would.
    say: async text => {
      owner.chat(text)
      await sleep(500)
    },
    until,
    sleep,
    GROUND,
    // Gets a scene ready: no mobs or items lying around, the bot's inventory empty and its health and
    // food full, the bot back to following and nothing queued, both put where the scene needs them.
    async reset ({ botAt, ownerAt }) {
      await server.run('kill @e[type=!player]')
      await server.run(`clear ${botName}`)
      await server.run(`effect give ${botName} instant_health 1 10`)
      await server.run(`effect give ${botName} saturation 1 10`)
      await server.run(`tp ${ownerName} ${ownerAt.join(' ')}`)
      await server.run(`tp ${botName} ${botAt.join(' ')}`)
      await world.say('chodź za mną')
      await sleep(1000)
    },
    count: name => bot.inventory.items().filter(item => item.name === name).reduce((sum, item) => sum + item.count, 0),
    // Whatever went wrong: the server's last lines.
    serverTail: (count = 40) => server.lines.slice(-count).join('\n'),
    async stop () {
      bot.quit()
      owner.quit()
      await sleep(500)
      await server.stop()
    }
  }
  return world
}

module.exports = { startWorld }
