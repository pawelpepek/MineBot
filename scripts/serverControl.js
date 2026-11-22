// Stopping the Minecraft server that runs in MineBot's server window (scripts/serverWindow.js) on this PC.
const fs = require('fs')
const net = require('net')
const os = require('os')
const path = require('path')

const APP_DIR = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'MineBot')

function controlFile (serverPort) {
  return path.join(APP_DIR, `server-${serverPort}.json`)
}

// The window's control address, or null when the server runs in a window MineBot didn't start
// (or the window is gone).
function serverControl (serverPort) {
  try {
    const { port, token, pid } = JSON.parse(fs.readFileSync(controlFile(serverPort), 'utf8'))
    process.kill(pid, 0) // throws when that window's process has ended
    return { port, token }
  } catch {
    return null
  }
}

// Asks the window to type `stop` into the server; resolves once it accepted.
function askServerToStop (serverPort) {
  const control = serverControl(serverPort)
  if (!control) {
    return Promise.reject(new Error('The Minecraft server runs in a window MineBot did not start - type stop there. Started from the panel next time, it can be stopped from here.'))
  }
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port: control.port })
    let answer = ''
    socket.setEncoding('utf8')
    socket.setTimeout(5000, () => { socket.destroy(); reject(new Error('The server window did not answer')) })
    socket.on('connect', () => socket.write(`${control.token} stop\n`))
    socket.on('data', chunk => { answer += chunk })
    socket.on('end', () => answer.trim() === 'ok' ? resolve() : reject(new Error(`The server window refused: ${answer.trim()}`)))
    socket.on('error', err => reject(new Error(`The server window did not answer: ${err.message}`)))
  })
}

module.exports = { APP_DIR, controlFile, serverControl, askServerToStop }
