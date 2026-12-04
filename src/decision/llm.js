const { postJson } = require('../net/httpJson')

const NUM_CTX = 4096
const MAX_REPLY_LENGTH = 200 // one chat line, with room to spare under the 256-character limit

function ollamaChat (url, body, timeoutMs) {
  return postJson(`${url}/api/chat`, body, timeoutMs)
}

// A chat request whose answer Ollama constrains to the JSON schema `format`; the model stays loaded.
function structuredChat ({ model, messages, format, numCtx = NUM_CTX }) {
  return { model, messages, format, stream: false, keep_alive: -1, options: { num_ctx: numCtx, temperature: 0.2 } }
}

// LLM text goes only to speech and chat (CLAUDE.md). The bot is op, so a reply starting with "/"
// would run as a server command: leading slashes are stripped, and the reply is one short line.
function cleanReply (say) {
  if (typeof say !== 'string') return ''
  const line = say.replace(/\s+/g, ' ').trim().replace(/^[/\\\s]+/, '')
  return line.length > MAX_REPLY_LENGTH ? line.slice(0, MAX_REPLY_LENGTH - 1) + '…' : line
}

module.exports = { ollamaChat, structuredChat, cleanReply }
