const test = require('node:test')
const assert = require('node:assert')
const { finalText } = require('../scripts/services')

test('a spinner redrawn in place leaves only its last frame in the log', () => {
  // `ollama pull` as it reached play.log (Nov 2)
  const spinner = '\x1b[?2026h\x1b[?25l\x1b[1Gpulling manifest ⠋ \x1b[K\x1b[?25h\x1b[?2026l\x1b[?2026h\x1b[?25l\x1b[1Gpulling manifest ⠙ \x1b[K\x1b[?25h\x1b[?2026l\x1b[?2026h\x1b[?25l\x1b[1Gpulling manifest \x1b[K'
  assert.strictEqual(finalText(spinner), 'pulling manifest')
  assert.strictEqual(finalText('success \x1b[K\x1b[?25h\x1b[?2026l'), 'success')
  assert.strictEqual(finalText('Whisper runs on the CUDA (INT8_FLOAT16)'), 'Whisper runs on the CUDA (INT8_FLOAT16)')
})
