/* eslint-env browser */
// The MineBot panel's page (scripts/panel.js serves it): follows the state through server-sent events
// and asks the panel's API to start, stop and change things.
'use strict'

const STATES = { stopped: 'zatrzymany', setup: 'instalacja', starting: 'uruchamianie', running: 'działa', stopping: 'zatrzymywanie', failed: 'błąd' }
const DETAILS = {
  'in its own window': 'w osobnym oknie',
  'loading the model': 'ładuje model',
  'downloading the model': 'pobiera model',
  'started outside MineBot': 'uruchomiony poza MineBotem',
  'checking the installation': 'sprawdza instalację',
  'saving the world': 'zapisuje świat',
  'in a window MineBot did not start': 'okno uruchomione bez MineBota: wpisz tam stop',
  'model in VRAM': 'model w pamięci GPU',
  'model in VRAM, Ollama outside MineBot': 'model w GPU, Ollama z zasobnika',
  'no model in VRAM': 'bez modelu w GPU',
  'Ollama in the tray, no model in VRAM': 'Ollama w zasobniku, model zwolniony'
}
const DESCRIPTIONS = {
  server: 'Minecraft Java, osobne okno',
  basal: 'rozpoznaje polecenia',
  llm: 'rozmowa i trudniejsze polecenia',
  bot: 'gracz MineBot na serwerze',
  recognizer: 'mowa na tekst',
  voice: 'nagrywa i odtwarza odpowiedzi'
}
const PTT_PRESETS = ['mouse', 'mouse4', 'mouse5']
const MAX_LOG_LINES = 1500

const $ = selector => document.querySelector(selector)
let state = null
let devices = null
const rows = {}
const logSources = new Set()

// --- talking to the panel ---------------------------------------------------------------

async function api (path, body) {
  const response = await fetch(path, body === undefined
    ? {}
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || response.statusText)
  return data
}

function toast (message, ok = false) {
  const element = document.createElement('div')
  element.className = ok ? 'toast ok' : 'toast'
  element.textContent = message
  $('#toasts').append(element)
  setTimeout(() => element.remove(), ok ? 3000 : 8000)
}

function act (path, body) {
  return api(path, body).catch(err => { toast(err.message) })
}

function save (changes) {
  return api('/api/settings', { changes }).catch(err => {
    toast(`Nie zapisano: ${err.message}`)
    render()
  })
}

function element (tag, props = {}, children = []) {
  const node = document.createElement(tag)
  Object.assign(node, props)
  node.append(...children)
  return node
}

function idle (node) {
  return document.activeElement !== node
}

// --- machines and services ----------------------------------------------------------------

function machineName (id) {
  return state.machines.find(machine => machine.id === id)?.name || id
}

// The agent's errors (scripts/agentClient.js) in a few words; the whole message is in the tooltip and the logs.
function offlineReason (error = '') {
  if (/busy/.test(error)) return 'zajęty przez inne npm run play lub panel'
  if (/older MineBot|refused the connection: it runs/.test(error)) return 'stary MineBot – git pull i restart agenta'
  if (/agent\.token|doesn't know/.test(error)) return 'inny agent.token'
  if (/Can't reach/.test(error)) return 'agent nie odpowiada'
  return 'brak połączenia'
}

function renderMachines () {
  const box = $('#machines')
  box.replaceChildren(...state.machines.filter(machine => machine.used || machine.here).map(machine => {
    const labels = { here: 'ten komputer', connected: 'połączono', connecting: 'łączenie…', unused: 'nieużywany' }
    const status = machine.status === 'offline' ? offlineReason(machine.error) : labels[machine.status]
    const chip = element('span', { className: 'machine', title: machine.error || machine.host }, [
      element('span', { className: `pill ${machine.status === 'offline' ? 'failed' : machine.status === 'connecting' ? 'starting' : 'running'}`, textContent: machine.name }),
      status
    ])
    if (machine.status === 'offline') {
      chip.append(element('button', { textContent: 'Połącz', onclick: () => act('/api/reconnect', { machine: machine.id }) }))
    }
    return chip
  }))
  const offline = state.machines.find(machine => machine.status === 'offline')
  if (offline && offline.error !== renderMachines.lastError) {
    renderMachines.lastError = offline.error
    toast(`${offline.name}: ${offline.error}`)
  }
}

function serviceRow (service) {
  const name = element('div', { className: 'name' })
  const detail = element('div', { className: 'detail' })
  const select = element('select', { 'aria-label': 'Komputer' })
  select.addEventListener('change', () => save({ [`roles.${rows[service].role}`]: select.value || null }))
  const pill = element('span', { className: 'pill' })
  const start = element('button', { className: 'primary', textContent: 'Uruchom', onclick: () => act('/api/start', { service }) })
  const stop = element('button', {
    textContent: 'Zatrzymaj',
    onclick: () => {
      // The server is shared: stopping it disconnects every player.
      if (service === 'server' && !window.confirm('Zatrzymać serwer Minecraft? Wszyscy gracze zostaną rozłączeni, a świat zapisany.')) return
      act('/api/stop', { service })
    }
  })
  const restart = element('button', { textContent: 'Restart', title: 'Zatrzymaj i uruchom z nowymi ustawieniami', onclick: () => act('/api/restart', { service }) })
  const node = element('div', { className: 'service' }, [
    element('div', {}, [name, detail]), select, pill, element('div', { className: 'buttons' }, [start, stop, restart])
  ])
  return { node, name, detail, select, pill, start, stop, restart }
}

function renderServices () {
  const box = $('#services')
  for (const service of state.services) {
    if (!rows[service.service]) {
      rows[service.service] = serviceRow(service.service)
      box.append(rows[service.service].node)
    }
    const row = rows[service.service]
    row.role = service.role
    const active = ['setup', 'starting', 'running', 'stopping'].includes(service.state)

    row.name.textContent = service.label
    if (service.stale) row.name.append(element('span', { className: 'stale', textContent: 'zmiany po restarcie' }))
    const detail = DETAILS[service.detail] || service.detail
    row.detail.textContent = detail || DESCRIPTIONS[service.service]
    row.detail.title = detail || ''

    const options = state.machines.map(machine => [machine.id, machine.name])
    if (service.optional) options.push(['', 'wyłączone'])
    const wanted = options.map(([value, label]) => `${value}:${label}`).join('|')
    if (row.select.dataset.options !== wanted) {
      row.select.replaceChildren(...options.map(([value, label]) => element('option', { value, textContent: label })))
      row.select.dataset.options = wanted
    }
    if (idle(row.select)) row.select.value = service.assigned || ''
    row.select.disabled = active

    if (service.inVoice) {
      row.pill.className = 'pill none'
      row.pill.textContent = 'w usłudze mikrofonu'
    } else if (!service.machine) {
      row.pill.className = 'pill none'
      row.pill.textContent = 'wyłączone'
    } else {
      row.pill.className = `pill ${service.state}`
      row.pill.textContent = STATES[service.state] || service.state
    }

    const usable = Boolean(service.machine)
    const remote = state.machines.find(machine => machine.id === service.machine)
    const reachable = remote && (remote.here || remote.status === 'connected')
    row.start.hidden = active
    row.start.disabled = !usable || !reachable
    row.start.title = !usable ? '' : reachable ? `Uruchom na: ${machineName(service.machine)}` : `${machineName(service.machine)} nie jest połączony`
    // The panel can't stop what it didn't start: the server's window, Ollama from the tray.
    // The server stops only through MineBot's own server window; restarting it is left to the player.
    const own = service.service === 'server' ? service.detail === 'in its own window' : service.detail !== 'started outside MineBot'
    row.stop.hidden = !active || !own || service.state === 'stopping'
    row.restart.hidden = !(service.state === 'running' && own && service.service !== 'server')
    row.restart.className = service.stale ? 'primary' : ''
  }
  const anyActive = state.services.some(service => service.service !== 'server' && ['setup', 'starting', 'running', 'stopping'].includes(service.state))
  $('#stop-all').disabled = !anyActive
  $('#assumed').hidden = !state.assumed
}

// --- microphone ------------------------------------------------------------------------------

function micMachine () {
  return state.services.find(service => service.service === 'voice')?.assigned || null
}

function renderMic () {
  const settings = state.settings
  const machine = micMachine()
  $('#mic-where').textContent = machine ? `Na komputerze: ${machineName(machine)}` : 'Mikrofon jest wyłączony w rolach.'
  for (const control of ['#mic-device', '#mic-refresh', '#mic-test']) $(control).disabled = !machine

  const select = $('#mic-device')
  const current = settings['voice.inputDevice']
  const options = [['', 'Domyślny mikrofon systemu']]
  for (const device of devices || []) options.push([device.query, device.name + (device.default ? ' (domyślny)' : '')])
  if (current && !options.some(([value]) => value === current)) options.push([current, `${current} (z config.json)`])
  const wanted = options.map(([value]) => value).join('|')
  if (select.dataset.options !== wanted) {
    select.replaceChildren(...options.map(([value, label]) => element('option', { value, textContent: label })))
    select.dataset.options = wanted
  }
  if (idle(select)) select.value = current || ''

  for (const radio of document.querySelectorAll('input[name="mode"]')) radio.checked = radio.value === settings['voice.mode']
  $('#ptt-field').hidden = settings['voice.mode'] !== 'push-to-talk'
  const key = settings['voice.pushToTalkKey']
  const preset = PTT_PRESETS.includes(key)
  if (idle($('#ptt-key'))) $('#ptt-key').value = preset ? key : 'other'
  $('#ptt-other').hidden = preset && $('#ptt-key').value !== 'other'
  if (idle($('#ptt-other')) && !preset) $('#ptt-other').value = key
  if (idle($('#vad'))) $('#vad').value = settings['voice.vadThreshold']
  $('#headphones').checked = settings['voice.headphones']
  renderLevels()
}

function renderLevels () {
  const list = $('#mic-levels')
  if (!devices?.some(device => device.loudest !== undefined || device.error)) return list.replaceChildren()
  const current = state.settings['voice.inputDevice']
  list.replaceChildren(...devices.map(device => {
    const loud = device.loudest || 0
    const width = Math.min(100, Math.round(Math.sqrt(loud / 0.2) * 100))
    const value = device.error ? 'nie działa' : loud < 0.001 ? 'cisza' : loud.toFixed(3)
    const item = element('li', { className: device.query === current ? 'chosen' : '', title: device.error || `Wybierz: ${device.name}` }, [
      element('span', { className: 'label', textContent: device.name }),
      element('span', { className: 'value', textContent: value }),
      element('span', { className: 'bar' }, [element('i', { style: `width: ${width}%` })])
    ])
    item.addEventListener('click', () => save({ 'voice.inputDevice': device.query }))
    return item
  }))
}

async function loadDevices (seconds = 0) {
  if (!micMachine()) return
  const button = seconds ? $('#mic-test') : $('#mic-refresh')
  const label = button.textContent
  button.disabled = true
  if (seconds) button.textContent = 'Mów teraz…'
  try {
    devices = (await api('/api/mics', { seconds })).devices
    renderMic()
  } catch (err) {
    toast(`Mikrofony: ${err.message}`)
  } finally {
    button.disabled = false
    button.textContent = label
  }
}

function wireMic () {
  $('#mic-device').addEventListener('change', event => save({ 'voice.inputDevice': event.target.value || null }))
  $('#mic-refresh').addEventListener('click', () => loadDevices())
  $('#mic-test').addEventListener('click', () => loadDevices(4))
  for (const radio of document.querySelectorAll('input[name="mode"]')) {
    radio.addEventListener('change', () => save({ 'voice.mode': radio.value }))
  }
  $('#ptt-key').addEventListener('change', event => {
    if (event.target.value === 'other') {
      $('#ptt-other').hidden = false
      $('#ptt-other').focus()
    } else {
      save({ 'voice.pushToTalkKey': event.target.value })
    }
  })
  $('#ptt-other').addEventListener('change', event => {
    const key = event.target.value.trim()
    if (key) save({ 'voice.pushToTalkKey': key })
  })
  $('#vad').addEventListener('change', event => {
    const value = Number(event.target.value)
    if (value > 0 && value < 1) save({ 'voice.vadThreshold': value })
    else toast('Próg musi być między 0 a 1, zwykle około 0.0015.')
  })
  $('#headphones').addEventListener('change', event => save({ 'voice.headphones': event.target.checked }))
}

// --- models ----------------------------------------------------------------------------------

function renderModels () {
  for (const input of document.querySelectorAll('[data-model]')) {
    const key = input.dataset.model
    const remote = state.models[key]
    const note = input.parentElement.querySelector('.remote')
    input.readOnly = Boolean(remote)
    if (input.tagName === 'SELECT') input.disabled = Boolean(remote) // a select has no read-only
    if (remote) {
      input.value = remote.value ?? ''
      input.placeholder = remote.value === null ? 'nieznany (brak połączenia)' : ''
      note.textContent = `Ustawiany w config.json na: ${remote.machine}`
    } else {
      if (idle(input)) input.value = state.settings[key] ?? ''
      input.placeholder = ''
      note.textContent = ''
    }
  }
  // Only the voice field of the engine that speaks (the value as the PC with the speakers has it).
  const tts = document.querySelector('[data-model="voice.tts"]').value
  for (const field of document.querySelectorAll('[data-tts]')) field.hidden = field.dataset.tts !== tts
}

function wireModels () {
  for (const input of document.querySelectorAll('[data-model]')) {
    input.addEventListener('change', () => {
      const value = input.value.trim()
      if (!input.readOnly && value) save({ [input.dataset.model]: value })
      if (input.dataset.model === 'voice.tts') renderModels()
    })
  }
}

// --- GPU ---------------------------------------------------------------------------------------
// One chart per GPU: load and VRAM, both in % of the whole on one 0-100 axis, the last 5 minutes.

const GPU_WINDOW_MS = 5 * 60 * 1000
const GPU_GAP_MS = 8000 // no reading for longer (agent disconnected): the lines break
const SVG = 'http://www.w3.org/2000/svg'
const gpus = {} // `${machine}:${index}` → { machine, machineName, index, name, memoryTotal, samples, error, view }
const gpuErrors = {} // machine → error

function svg (tag, attributes = {}) {
  const node = document.createElementNS(SVG, tag)
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value)
  return node
}

const gb = mib => (mib / 1024).toLocaleString('pl-PL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const vramPercent = (sample, gpu) => sample.memoryUsed == null || !gpu.memoryTotal ? null : sample.memoryUsed / gpu.memoryTotal * 100
const shortName = name => String(name).replace(/^NVIDIA\s+/, '').replace(/^GeForce\s+/, '')

function gpuView (gpu) {
  const title = element('div', { className: 'gpu-head' }, [
    element('b', { textContent: gpu.machineName }),
    element('span', { className: 'model', textContent: shortName(gpu.name) })
  ])
  const stats = element('div', { className: 'gpu-stats' })
  const chart = svg('svg', { role: 'img' })
  const tip = element('div', { className: 'gpu-tip', hidden: true })
  const box = element('div', { className: 'gpu-chart' }, [chart, tip])
  const node = element('div', { className: 'gpu' }, [title, stats, box])
  chart.addEventListener('pointermove', event => showGpuTip(gpu, event))
  chart.addEventListener('pointerleave', () => { gpu.hover = null; drawGpu(gpu) })
  return { node, stats, chart, tip }
}

function statsLine (gpu) {
  const last = gpu.samples[gpu.samples.length - 1]
  if (!last) return []
  const item = (swatch, label, value) => element('span', {}, [
    ...(swatch ? [element('span', { className: `swatch ${swatch}` })] : []), `${label} `, element('b', { textContent: value })
  ])
  return [
    item('load', 'Obciążenie', last.load == null ? '–' : `${last.load}%`),
    item('vram', 'VRAM', last.memoryUsed == null ? '–' : `${gb(last.memoryUsed)} / ${gb(gpu.memoryTotal)} GB`),
    ...(last.temperature == null ? [] : [item(null, 'Temp.', `${last.temperature} °C`)])
  ]
}

// Segments of [x, y] without the gaps, as an SVG path.
function linePath (points) {
  let path = ''
  let previous = null
  for (const point of points) {
    if (point.y == null) { previous = null; continue }
    path += `${previous && point.time - previous.time <= GPU_GAP_MS ? 'L' : 'M'}${point.x.toFixed(1)},${point.y.toFixed(1)}`
    previous = point
  }
  return path
}

function drawGpu (gpu) {
  const { chart, stats } = gpu.view
  stats.replaceChildren(...statsLine(gpu))
  const width = chart.clientWidth || 300
  const height = 120
  const left = 34
  const right = 6
  const top = 6
  const bottom = 18
  const now = gpu.samples.length ? gpu.samples[gpu.samples.length - 1].time : Date.now()
  const x = time => left + (time - (now - GPU_WINDOW_MS)) / GPU_WINDOW_MS * (width - left - right)
  const y = percent => top + (1 - percent / 100) * (height - top - bottom)
  chart.setAttribute('viewBox', `0 0 ${width} ${height}`)
  const last = gpu.samples[gpu.samples.length - 1]
  chart.setAttribute('aria-label', last
    ? `${gpu.machineName}: obciążenie GPU ${last.load}%, VRAM ${gb(last.memoryUsed)} z ${gb(gpu.memoryTotal)} GB`
    : `${gpu.machineName}: brak danych`)

  const nodes = []
  for (const percent of [0, 50, 100]) {
    nodes.push(svg('line', { class: 'grid', x1: left, x2: width - right, y1: y(percent), y2: y(percent) }))
    const label = svg('text', { class: 'axis', x: left - 6, y: y(percent) + 3.5, 'text-anchor': 'end' })
    label.textContent = `${percent}%`
    nodes.push(label)
  }
  for (const [time, text, anchor] of [[now - GPU_WINDOW_MS, '−5 min', 'start'], [now, 'teraz', 'end']]) {
    const label = svg('text', { class: 'axis', x: x(time), y: height - 4, 'text-anchor': anchor })
    label.textContent = text
    nodes.push(label)
  }
  const points = valueOf => gpu.samples.map(sample => {
    const value = valueOf(sample)
    return { time: sample.time, x: x(sample.time), y: value == null ? null : y(value) }
  })
  nodes.push(svg('path', { class: 'line vram', d: linePath(points(sample => vramPercent(sample, gpu))) }))
  nodes.push(svg('path', { class: 'line load', d: linePath(points(sample => sample.load)) }))

  if (gpu.hover) {
    const sample = gpu.hover
    nodes.push(svg('line', { class: 'cross', x1: x(sample.time), x2: x(sample.time), y1: top, y2: height - bottom }))
    const vram = vramPercent(sample, gpu)
    if (vram != null) nodes.push(svg('circle', { class: 'dot vram', cx: x(sample.time), cy: y(vram), r: 4 }))
    if (sample.load != null) nodes.push(svg('circle', { class: 'dot load', cx: x(sample.time), cy: y(sample.load), r: 4 }))
  }
  chart.replaceChildren(...nodes)
  gpu.view.tip.hidden = !gpu.hover
  gpu.scale = { x, left, right, width }
}

function showGpuTip (gpu, event) {
  if (!gpu.samples.length || !gpu.scale) return
  const rect = gpu.view.chart.getBoundingClientRect()
  const pointer = (event.clientX - rect.left) * (gpu.scale.width / rect.width)
  let nearest = gpu.samples[0]
  for (const sample of gpu.samples) {
    if (Math.abs(gpu.scale.x(sample.time) - pointer) < Math.abs(gpu.scale.x(nearest.time) - pointer)) nearest = sample
  }
  gpu.hover = nearest
  drawGpu(gpu)
  const tip = gpu.view.tip
  const row = (swatch, text) => element('div', {}, [element('span', { className: `swatch ${swatch}` }), text])
  tip.replaceChildren(
    element('div', { className: 'time', textContent: new Date(nearest.time).toLocaleTimeString('pl-PL') }),
    row('load', `Obciążenie ${nearest.load ?? '–'}%`),
    row('vram', `VRAM ${nearest.memoryUsed == null ? '–' : `${gb(nearest.memoryUsed)} / ${gb(gpu.memoryTotal)} GB`}`)
  )
  const at = gpu.scale.x(nearest.time) / gpu.scale.width * rect.width
  const flip = at > rect.width / 2
  tip.style.left = flip ? '' : `${at + 10}px`
  tip.style.right = flip ? `${rect.width - at + 10}px` : ''
}

function addGpuSample (reading) {
  if (reading.error) {
    gpuErrors[reading.machine] = `${reading.machineName}: ${reading.error}`
    return renderGpus()
  }
  delete gpuErrors[reading.machine]
  const key = `${reading.machine}:${reading.index}`
  const gpu = gpus[key] || (gpus[key] = { machine: reading.machine, index: reading.index, samples: [] })
  Object.assign(gpu, { machineName: reading.machineName, name: reading.name, memoryTotal: reading.memoryTotal })
  if (reading.time !== undefined) gpu.samples.push({ time: reading.time, load: reading.load, memoryUsed: reading.memoryUsed, temperature: reading.temperature })
  while (gpu.samples.length && gpu.samples[0].time < reading.time - GPU_WINDOW_MS) gpu.samples.shift()
  renderGpus()
}

function renderGpus () {
  const box = $('#gpus')
  const list = Object.values(gpus).sort((a, b) => a.machineName.localeCompare(b.machineName) || a.index - b.index)
  for (const gpu of list) {
    if (!gpu.view) gpu.view = gpuView(gpu)
  }
  const errors = Object.values(gpuErrors).map(text => element('p', { className: 'hint', textContent: `Brak danych o GPU – ${text}` }))
  const wanted = [...list.map(gpu => gpu.view.node), ...errors]
  if (!wanted.length) return
  if (wanted.some((node, i) => box.children[i] !== node) || box.children.length !== wanted.length) box.replaceChildren(...wanted)
  for (const gpu of list) drawGpu(gpu)
}

async function loadGpuHistory () {
  const history = await api('/api/gpu').catch(() => ({}))
  for (const [machine, entry] of Object.entries(history)) {
    if (entry.error) addGpuSample({ machine, machineName: entry.name, error: entry.error })
    for (const [index, gpu] of Object.entries(entry.gpus || {})) {
      for (const sample of gpu.samples) {
        addGpuSample({ machine, machineName: entry.name, index: Number(index), name: gpu.name, memoryTotal: gpu.memoryTotal, ...sample })
      }
    }
  }
}

// --- logs --------------------------------------------------------------------------------------

function logLine (entry) {
  const time = new Date(entry.time).toLocaleTimeString('pl-PL')
  const line = element('div', {}, [
    element('span', { className: 'time', textContent: `${time} ` }),
    element('span', { className: 'src', textContent: `[${entry.source}] ` }),
    entry.line
  ])
  line.dataset.source = entry.source
  return line
}

function addLogs (entries) {
  const box = $('#logs')
  const filter = $('#log-filter').value
  for (const entry of entries) {
    const line = logLine(entry)
    line.hidden = Boolean(filter) && entry.source !== filter
    box.append(line)
    if (!logSources.has(entry.source)) {
      logSources.add(entry.source)
      $('#log-filter').append(element('option', { value: entry.source, textContent: entry.source }))
    }
  }
  while (box.childElementCount > MAX_LOG_LINES) box.firstElementChild.remove()
  if ($('#log-follow').checked) box.scrollTop = box.scrollHeight
}

function wireLogs () {
  $('#log-filter').addEventListener('change', event => {
    for (const line of $('#logs').children) line.hidden = Boolean(event.target.value) && line.dataset.source !== event.target.value
    $('#logs').scrollTop = $('#logs').scrollHeight
  })
}

// --- start -------------------------------------------------------------------------------------

function render () {
  if (!state) return
  renderMachines()
  renderServices()
  renderMic()
  renderModels()
}

function listen () {
  const events = new EventSource('/api/events')
  let hadMic = null
  events.addEventListener('open', () => { $('#offline').hidden = true })
  events.addEventListener('error', () => { $('#offline').hidden = false })
  events.addEventListener('state', event => {
    state = JSON.parse(event.data)
    render()
    // The microphone's PC changed or became reachable: list its devices.
    const machine = micMachine()
    const reachable = machine && state.machines.some(entry => entry.id === machine && (entry.here || entry.status === 'connected'))
    const key = reachable ? machine : null
    if (key !== hadMic) {
      hadMic = key
      devices = null
      if (key) loadDevices()
    }
  })
  events.addEventListener('log', event => addLogs([JSON.parse(event.data)]))
  events.addEventListener('notice', event => toast(JSON.parse(event.data).message))
  events.addEventListener('gpu', event => addGpuSample(JSON.parse(event.data)))
}

async function main () {
  wireMic()
  wireModels()
  wireLogs()
  $('#start-all').addEventListener('click', () => act('/api/start-all', {}))
  $('#stop-all').addEventListener('click', () => act('/api/stop-all', {}))
  $('#quit').addEventListener('click', async () => {
    await act('/api/quit', {})
    window.close()
  })
  addLogs(await api('/api/logs').catch(() => []))
  await loadGpuHistory()
  listen()
  window.addEventListener('resize', renderGpus)
}

main()
