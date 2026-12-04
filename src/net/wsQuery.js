// The query of a WebSocket upgrade request. The client decides what req.url is, and `new URL` throws
// on a malformed one ("GET //"), which in an upgrade handler ends the whole process, before any token
// is checked. Such a request simply has no query.
function queryOf (req) {
  return URL.canParse(req.url, 'ws://local') ? new URL(req.url, 'ws://local').searchParams : new URLSearchParams()
}

module.exports = { queryOf }
