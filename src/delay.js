function sleep (ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

// Lets physics, chat and timers run: a loop that awaits nothing else must not spin without it.
function nextTick () {
  return new Promise(resolve => setImmediate(resolve))
}

module.exports = { sleep, nextTick }
