// Installs what the services on this PC need (src/net/topology.js decides which): Node packages, the
// Python environments for voice and Basal, Ollama, the Minecraft server. Every step checks first and
// remembers what it installed, so a repeated run takes seconds. Used by scripts/play.js for this PC
// and by scripts/agent.js for another one.
const { execFileSync, spawn } = require('child_process')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { DEFAULTS } = require('../src/config')
const { ROOT, eachLine, findOllama } = require('./services')

const NPM_CLI = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
const SETUP_SERVER = path.join(ROOT, 'scripts', 'setup-server.ps1')
const BASAL_PACKAGES = [
  ['torch==2.11.0', '--index-url', 'https://download.pytorch.org/whl/cu128'],
  ['basal @ https://github.com/rkinas/basal/archive/refs/tags/v2.4.0.tar.gz']
]

// interactive: this PC's console is at hand (play.js here), so the server setup can ask about the EULA.
async function setup (services, config, { log, interactive = false }) {
  if (services.includes('bot')) await nodePackages(log)
  if (services.includes('voice') || services.includes('recognizer')) {
    const whisperHere = services.includes('recognizer') || config.voice?.recognizeOn === 'here'
    const steps = [['-r', 'voice/requirements.txt']]
    if (whisperHere && hasNvidiaGpu()) steps.push(['-r', 'voice/requirements-gpu.txt'])
    await venv('voice', path.join(ROOT, 'voice', '.venv'), steps, log)
    if (whisperHere) await whisperModel({ ...DEFAULTS.voice, ...config.voice }.whisperModel, log)
  }
  if (services.includes('basal')) await venv('Basal', path.join(ROOT, 'basal', '.venv'), BASAL_PACKAGES, log)
  if (services.includes('llm')) await ollama(log)
  if (services.includes('server')) await minecraftServer({ ...DEFAULTS.server, ...config.server }, { log, interactive })
}

function run (log, command, args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: ROOT, env: { ...process.env, ...env } })
    eachLine(child.stdout, log)
    eachLine(child.stderr, log)
    child.on('error', reject)
    child.on('close', code => code === 0
      ? resolve()
      : reject(new Error(`${path.basename(command)} ${args.join(' ')} failed (${code})`)))
  })
}

function hash (text) {
  return crypto.createHash('sha1').update(text).digest('hex')
}

function readIfExists (file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
}

async function nodePackages (log) {
  const marker = path.join(ROOT, 'node_modules', '.minebot-setup')
  const wanted = hash(fs.readFileSync(path.join(ROOT, 'package-lock.json')))
  if (readIfExists(marker) === wanted) return
  log('Installing Node packages (npm install)')
  await run(log, process.execPath, [NPM_CLI, 'install', '--no-audit', '--no-fund'])
  fs.writeFileSync(marker, wanted)
}

function hasNvidiaGpu () {
  try {
    execFileSync('nvidia-smi', ['-L'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function python312 () {
  try {
    return execFileSync('py', ['-3.12', '-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).trim()
  } catch {
    return null
  }
}

// faster-whisper, Piper and Basal have no packages for newer Pythons yet.
async function findOrInstallPython (log) {
  if (python312()) return python312()
  log('Installing Python 3.12 (py install 3.12)')
  try {
    await run(log, 'py', ['install', '3.12'])
  } catch {
    throw new Error('Python 3.12 is needed: install the Python install manager from python.org (it brings `py`), then run again')
  }
  if (!python312()) throw new Error('Python 3.12 was installed but `py -3.12` does not find it - open a new console and run again')
  return python312()
}

// steps: pip install arguments; what they install (with the contents of requirement files) is
// remembered in the venv, so a changed requirement installs again.
async function venv (name, dir, steps, log) {
  const python = path.join(dir, 'Scripts', 'python.exe')
  const marker = path.join(dir, 'minebot-setup.json')
  const wanted = JSON.stringify(steps.map(args => args.map(arg =>
    arg.endsWith('.txt') ? `${arg}#${hash(fs.readFileSync(path.join(ROOT, arg)))}` : arg)))
  if (fs.existsSync(python) && readIfExists(marker) === wanted) return
  if (!fs.existsSync(python)) {
    log(`Creating the ${name} Python environment in ${path.relative(ROOT, dir)}`)
    await run(log, await findOrInstallPython(log), ['-m', 'venv', dir])
  }
  log(`Installing the ${name} packages (the first time this downloads a few GB)`)
  for (const args of steps) await run(log, python, ['-m', 'pip', 'install', '--disable-pip-version-check', ...args])
  fs.writeFileSync(marker, wanted)
}

// The model in voice.whisperModel, so changing it in config.json is all it takes; under a second
// when it is there already.
async function whisperModel (model, log) {
  const python = path.join(ROOT, 'voice', '.venv', 'Scripts', 'python.exe')
  await run(log, python, ['-u', path.join('voice', 'download_whisper.py'), model],
    { PYTHONIOENCODING: 'utf-8', HF_HUB_DISABLE_SYMLINKS_WARNING: '1' })
}

async function ollama (log) {
  if (findOllama()) return
  log('Installing Ollama (winget)')
  await run(log, 'winget', ['install', '--id', 'Ollama.Ollama', '--exact', '--silent',
    '--accept-package-agreements', '--accept-source-agreements'])
  if (!findOllama()) throw new Error('Ollama was installed but not found - open a new console and run again')
}

async function minecraftServer (server, { log, interactive }) {
  if (fs.existsSync(path.join(server.path, 'start.bat'))) return
  if (!interactive) {
    throw new Error(`No Minecraft server in ${server.path}. Set it up once at that PC with npm run setup (it asks you to accept the Minecraft EULA).`)
  }
  log(`Setting up the Minecraft server in ${server.path} (scripts/setup-server.ps1)`)
  await new Promise((resolve, reject) => {
    const child = spawn('powershell', ['-ExecutionPolicy', 'Bypass', '-File', SETUP_SERVER, '-Path', server.path],
      { cwd: ROOT, stdio: 'inherit' })
    child.on('error', reject)
    child.on('close', code => code === 0 ? resolve() : reject(new Error(`setup-server.ps1 failed (${code})`)))
  })
}

module.exports = { setup }
