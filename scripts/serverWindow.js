// The Minecraft server's own console window (scripts/services.js startServer): runs start.bat as
// before, passes what is typed in the window to the server, and lets MineBot stop it cleanly, the
// way typing `stop` does (the world is saved; killing java could lose or damage it).
//   node scripts/serverWindow.js <server folder> <server port>
// MineBot reaches it on 127.0.0.1 only, with a random token, through a file only this Windows user
// can read: %LOCALAPPDATA%\MineBot\server-<port>.json { port, token, pid }. A line "<token> stop"
// stops the server. The file is removed when the server exits.
const crypto = require('crypto')
const fs = require('fs')
const net = require('net')
const path = require('path')
const { spawn } = require('child_process')
const { controlFile } = require('./serverControl')

const [serverPath, serverPort] = process.argv.slice(2)
const file = controlFile(Number(serverPort))
const token = crypto.randomBytes(24).toString('hex')

// cmd runs start.bat; its stdin is ours, so both the window and MineBot can type into the server.
// The full path: with NoDefaultCurrentDirectoryInExePath set, cmd doesn't look in the current folder.
const child = spawn('cmd.exe', ['/d', '/c', path.join(serverPath, 'start.bat')], { cwd: serverPath, stdio: ['pipe', 'inherit', 'inherit'] })
process.stdin.on('data', data => { if (child.stdin.writable) child.stdin.write(data) })

function removeFile () {
  try {
    if (JSON.parse(fs.readFileSync(file, 'utf8')).pid === process.pid) fs.unlinkSync(file)
  } catch {}
}

const control = net.createServer(socket => {
  socket.setEncoding('utf8')
  socket.setTimeout(5000, () => socket.destroy())
  let input = ''
  socket.on('data', chunk => {
    input += chunk
    if (!input.includes('\n')) return
    const [given, command] = input.trim().split(' ')
    const valid = given && given.length === token.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(token))
    if (!valid || command !== 'stop') return socket.end('refused\n')
    console.log('[MineBot] stopping the server (asked by MineBot)')
    child.stdin.write('stop\n')
    child.stdin.end() // and start.bat's closing `pause` doesn't wait for a key
    socket.end('ok\n')
  })
  socket.on('error', () => {})
})

control.listen(0, '127.0.0.1', () => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify({ port: control.address().port, token, pid: process.pid }))
})

// Ctrl+C reaches java too, which saves and stops by itself: wait for it here.
process.on('SIGINT', () => {})
child.on('exit', code => {
  removeFile()
  process.exit(code ?? 0)
})
process.on('exit', removeFile)
