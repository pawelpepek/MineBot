const { Vec3 } = require('vec3')
const { isHandOpenable } = require('./movements')

const CHECK_EVERY_TICKS = 4
const OPEN_DISTANCE = 2.5 // open a door on the path once the bot is this close
const CLOSE_DISTANCE = 3 // close it again once the bot is this far past it

// Opens closed doors and gates that lie on the current pathfinder path, and closes the ones
// it opened once the bot has walked through, so mobs don't get into the player's house.
function attachDoorHandler (bot) {
  let path = []
  const openedByBot = new Map() // "x,y,z" → door block position
  let ticks = 0
  let busy = false

  bot.on('path_update', result => { path = result.path })
  bot.on('path_reset', () => { path = [] })

  bot.on('physicsTick', () => {
    if (busy || ++ticks % CHECK_EVERY_TICKS !== 0) return
    const action = doorToOpen() ?? doorToClose()
    if (!action) return
    busy = true
    bot.activateBlock(action.block)
      .then(() => {
        const key = action.block.position.toString()
        if (action.open) openedByBot.set(key, action.block.position)
        else openedByBot.delete(key)
      })
      .catch(err => console.log(`Door: ${err.message}`))
      .finally(() => { busy = false })
  })

  function doorToOpen () {
    for (const node of path) {
      const block = bot.blockAt(new Vec3(node.x, node.y, node.z))
      if (!isClosedDoor(block)) continue
      if (block.position.offset(0.5, 0, 0.5).distanceTo(bot.entity.position) <= OPEN_DISTANCE) return { block, open: true }
    }
    return null
  }

  function doorToClose () {
    for (const [key, position] of openedByBot) {
      const block = bot.blockAt(position)
      if (!block || !isHandOpenable(block.name) || !block.getProperties().open) {
        openedByBot.delete(key) // gone, or someone closed it already
        continue
      }
      const onPath = path.some(node => node.x === position.x && node.y === position.y && node.z === position.z)
      if (!onPath && position.offset(0.5, 0, 0.5).distanceTo(bot.entity.position) > CLOSE_DISTANCE) return { block, open: false }
    }
    return null
  }
}

function isClosedDoor (block) {
  return block !== null && isHandOpenable(block.name) && !block.getProperties().open
}

module.exports = { attachDoorHandler }
