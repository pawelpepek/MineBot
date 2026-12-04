const { Vec3 } = require('vec3')
const { ownerEntity } = require('../world/world')

// The server only sends the bot players within entity-tracking range (~128 blocks with
// view-distance 8). Beyond that the bot asks the server where the owner is with
// /data get entity, which needs the bot to be op.

const QUERY_TIMEOUT_MS = 2000

// Server replies, e.g.:
//   Steve has the following entity data: [-120.5d, 64.0d, 33.25d]
//   Steve has the following entity data: "minecraft:overworld"
const POSITION_REPLY = /^(\S+) has the following entity data: \[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]$/
const DIMENSION_REPLY = /^(\S+) has the following entity data: "([^"]+)"$/

function isLocatorReply (message) {
  return POSITION_REPLY.test(message) || DIMENSION_REPLY.test(message)
}

function parseReply (message, owner) {
  let match = POSITION_REPLY.exec(message)
  if (match && match[1] === owner) return { position: new Vec3(Number(match[2]), Number(match[3]), Number(match[4])) }
  match = DIMENSION_REPLY.exec(message)
  if (match && match[1] === owner) return { dimension: stripNamespace(match[2]) }
  return null
}

function stripNamespace (name) {
  return name.replace(/^minecraft:/, '')
}

// Resolves to { position, dimension } or null when the owner is offline or the server didn't answer.
function locateOwner (bot, owner) {
  if (!bot.players[owner]) return Promise.resolve(null)
  return new Promise(resolve => {
    const result = {}
    const onMessage = message => {
      Object.assign(result, parseReply(message, owner))
      if (result.position && result.dimension) finish()
    }
    const finish = () => {
      clearTimeout(timer)
      bot.removeListener('messagestr', onMessage)
      resolve(result.position ? result : null)
    }
    const timer = setTimeout(finish, QUERY_TIMEOUT_MS)
    bot.on('messagestr', onMessage)
    bot.chat(`/data get entity ${owner} Pos`)
    bot.chat(`/data get entity ${owner} Dimension`)
  })
}

function botDimension (bot) {
  return stripNamespace(bot.game.dimension)
}

// Where the owner stands: in sight, or asked from the server; the bot's own spot if neither works.
async function ownerPlace (bot, owner) {
  const entity = ownerEntity(bot, owner)
  if (entity) return { position: entity.position, dimension: botDimension(bot) }
  return await locateOwner(bot, owner) ?? { position: bot.entity.position, dimension: botDimension(bot) }
}

module.exports = { locateOwner, parseReply, isLocatorReply, botDimension, ownerPlace }
