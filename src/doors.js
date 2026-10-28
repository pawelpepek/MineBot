const { Vec3 } = require('vec3')
const { isHandOpenable } = require('./movements')

const CHECK_EVERY_TICKS = 4
const OPEN_DISTANCE = 2.5 // open a door on the path once the bot is this close
const CLOSE_DISTANCE = 3 // close it again once the bot is this far past it
const RETRY_MS = 1000 // the server answers a click in a tick or two: until then the door still looks unchanged

// Opens closed doors and gates that lie on the current pathfinder path (or that the bot stands in),
// and closes the ones it opened once the bot has walked through, so mobs don't get into the player's house.
function attachDoorHandler (bot) {
  let path = []
  const openedByBot = new Map() // "x,y,z" → door block position (the lower half)
  const clickedAt = new Map() // "x,y,z" → when the bot last clicked that door
  let ticks = 0
  let busy = false

  bot.on('path_update', result => {
    path = result.path
    centerDoorNodes(bot, path)
  })
  bot.on('path_reset', () => { path = [] })

  bot.on('physicsTick', () => {
    if (busy || !bot.entity || ++ticks % CHECK_EVERY_TICKS !== 0) return
    const now = Date.now()
    const action = doorToOpen(now) ?? doorToClose(now)
    if (!action) return
    busy = true
    const key = action.block.position.toString()
    clickedAt.set(key, now)
    bot.activateBlock(action.block, faceToward(action.block.position, bot.entity.position))
      .then(() => {
        if (action.open) openedByBot.set(key, action.block.position)
        else openedByBot.delete(key)
      })
      .catch(err => console.log(`Door: ${err.message}`))
      .finally(() => { busy = false })
  })

  function clickedRecently (block, now) {
    const at = clickedAt.get(block.position.toString())
    return at !== undefined && now - at < RETRY_MS
  }

  function doorToOpen (now) {
    if (path.length === 0) return null
    // the bot's own cell too: a path planned from inside a doorway starts beyond the door
    const cells = [bot.entity.position, ...path].map(p => new Vec3(p.x, p.y, p.z).floored())
    for (const cell of cells) {
      const block = doorAt(bot, cell)
      if (!block || block.getProperties().open || clickedRecently(block, now)) continue
      if (block.position.offset(0.5, 0, 0.5).distanceTo(bot.entity.position) <= OPEN_DISTANCE) return { block, open: true }
    }
    return null
  }

  function doorToClose (now) {
    for (const [key, position] of openedByBot) {
      const block = bot.blockAt(position)
      if (!block || !isHandOpenable(block.name) || !block.getProperties().open) {
        openedByBot.delete(key) // gone, or someone closed it already
        continue
      }
      if (clickedRecently(block, now)) continue
      const onPath = path.some(node => new Vec3(node.x, node.y, node.z).floored().equals(position))
      if (!onPath && position.offset(0.5, 0, 0.5).distanceTo(bot.entity.position) > CLOSE_DISTANCE) return { block, open: false }
    }
    return null
  }
}

// The lower half of the door (or the fence gate) in a cell, else null.
function doorAt (bot, cell) {
  const block = bot.blockAt(cell)
  if (!block || !isHandOpenable(block.name)) return null
  if (block.getProperties().half !== 'upper') return block
  const lower = bot.blockAt(cell.offset(0, -1, 0))
  return lower && isHandOpenable(lower.name) ? lower : null
}

// Pathfinder moves each path node onto the top of the block in it, so a door node ends up a block
// up, on the edge of the panel (e.g. -456.7, 64, 231.5 for a door at -457, 63, 231). The bot can
// never reach it: it stalled in front of a closed door or pressed into the doorway, and once a new
// path started from inside the doorway the door wasn't on it any more and stayed shut. Puts door
// nodes back in the middle of the doorway at foot level. Pathfinder only moves the nodes before the
// first one that breaks or places a block; the ones after are left as they are.
function centerDoorNodes (bot, path) {
  for (const node of path) {
    if (node.toBreak?.length > 0 || node.toPlace?.length > 0) break
    const cell = new Vec3(node.x, node.y, node.z).floored()
    const door = doorAt(bot, cell) ?? doorAt(bot, cell.offset(0, -1, 0))
    if (!door) continue
    node.x = door.position.x + 0.5
    node.y = door.position.y
    node.z = door.position.z + 0.5
  }
}

// The side of the door facing the bot, the face a player would click.
function faceToward (doorPosition, botPosition) {
  const dx = botPosition.x - (doorPosition.x + 0.5)
  const dz = botPosition.z - (doorPosition.z + 0.5)
  return Math.abs(dx) > Math.abs(dz) ? new Vec3(Math.sign(dx), 0, 0) : new Vec3(0, 0, Math.sign(dz) || 1)
}

module.exports = { attachDoorHandler, centerDoorNodes }
