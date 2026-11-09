const REPEAT_MS = 60000

// Logs why bot.dig fails, once a minute per block and reason. Pathfinder swallows the error and
// resets its path ("dig_error") — on Nov 4 about 15 times a second for two minutes at one coal ore,
// with no word of why. A dig started while another runs (it aborts the first) is logged with who
// started it, since the MaxListenersExceeded warnings for diggingAborted point at digs piling up.
function attachDigLog (bot) {
  const dig = bot.dig.bind(bot)
  const seen = new Map()
  let running = 0
  bot.dig = async (block, ...args) => {
    if (running > 0) note(block, `started while ${running} other dig(s) ran, from ${caller()}`)
    running++
    try {
      return await dig(block, ...args)
    } catch (err) {
      note(block, err.message)
      throw err
    } finally {
      running--
    }
  }

  function note (block, why) {
    const key = `${block?.position}|${why}`
    const now = Date.now()
    if (now - (seen.get(key) ?? 0) < REPEAT_MS) return
    seen.set(key, now)
    const at = bot.entity?.position.floored()
    console.log(`Dig of ${block?.name} at ${block?.position} failed: ${why} (bot at ${at}, holding ${bot.heldItem?.name ?? 'nothing'})`)
  }
}

// The first frame outside this file and mineflayer: which plugin or behavior started the dig.
function caller () {
  const frames = new Error().stack.split('\n').slice(1).map(line => line.trim())
  const outside = frames.find(line => !line.includes('digLog.js') && !line.includes(`mineflayer${require('path').sep}lib`))
  return outside?.replace(/^at /, '').replace(/\(.*node_modules[\\/]/, '(') ?? 'unknown'
}

module.exports = { attachDigLog }
