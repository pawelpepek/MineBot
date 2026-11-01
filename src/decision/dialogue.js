const MAX_AGE_MS = 5 * 60 * 1000 // older than this, it isn't "a moment ago" any more
const MAX_TURNS = 12
const MAX_TURN_LENGTH = 160

// The last few exchanges with the player, for the LLM: "Jak go szukasz?" means the coal it just
// talked about, and a joke can be followed up. Only what was said to and by the bot goes in — what
// the LLM took for room talk is left out (src/bot.js) — and only while it is fresh: after a
// few minutes' silence the conversation starts over.
class Dialogue {
  constructor ({ maxAgeMs = MAX_AGE_MS, maxTurns = MAX_TURNS, now = Date.now } = {}) {
    this.maxAgeMs = maxAgeMs
    this.maxTurns = maxTurns
    this.now = now
    this.turns = [] // { who: 'player' | 'bot', text, at }
  }

  add (who, text) {
    const line = String(text).replace(/\s+/g, ' ').trim()
    if (!line) return
    const at = this.now()
    const last = this.turns.at(-1)
    // the same status repeated within seconds says nothing new
    if (last && last.who === who && last.text === line && at - last.at < 10000) return
    this.turns.push({ who, text: line.length > MAX_TURN_LENGTH ? line.slice(0, MAX_TURN_LENGTH - 1) + '…' : line, at })
    if (this.turns.length > this.maxTurns) this.turns.shift()
  }

  // The fresh turns, oldest first: "Gracz: …" / "Bot: …".
  recent () {
    const since = this.now() - this.maxAgeMs
    this.turns = this.turns.filter(turn => turn.at >= since)
    return this.turns.map(turn => `${turn.who === 'player' ? 'Gracz' : 'Bot'}: ${turn.text}`)
  }
}

module.exports = { Dialogue, MAX_AGE_MS }
