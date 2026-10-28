const fs = require('fs')
const path = require('path')
const { Vec3 } = require('vec3')
const { isHandOpenable } = require('./movements')

const STUCK_MS = 1500 // pathing but no progress for this long, next to a door → stuck
const PROGRESS_BLOCKS = 0.3
const DOOR_REACH = 1.6 // a door this close (horizontally) counts as the cause
const ALIGNED = 0.15 // close enough to a maneuver point
const MANEUVER_MS = 3500
const COOLDOWN_MS = 3000
const LOG_PATH = path.join(__dirname, '..', 'logs', 'stuck.log')

// The two points a doorway is passed through in a straight line: the centre of the cell in front
// of the door, then the centre of the cell beyond it, beyond meaning towards where the path goes
// (`toward`, else away from the bot). A door's (and a fence gate's) `facing` is the passage axis.
function passagePoints (doorPosition, facing, botPosition, toward = null) {
  const axis = facing === 'north' || facing === 'south' ? new Vec3(0, 0, 1) : new Vec3(1, 0, 0)
  const center = doorPosition.offset(0.5, 0, 0.5)
  const beyond = toward
    ? Math.sign(toward.minus(center).dot(axis)) || 1
    : -(Math.sign(botPosition.minus(center).dot(axis)) || 1)
  return [center.plus(axis.scaled(-beyond)), center.plus(axis.scaled(beyond))]
}

// The first point of the path well past the door, to tell which way the bot wanted to go.
function pathBeyond (path, door) {
  const center = door.position.offset(0.5, 0, 0.5)
  // nodes are block corners or, once pathfinder has post-processed them, points inside the block
  const middle = n => new Vec3(Math.floor(n.x) + 0.5, n.y, Math.floor(n.z) + 0.5)
  const node = path.find(n => horizontalDistance(middle(n), center) > 1.2)
  return node ? middle(node) : null
}

// Gets the bot unstuck in doorways. Pathfinder counts a path node as reached 0.35 blocks from its
// centre, so after a turn the bot can enter a doorway off-centre and push against the frame or the
// open door's panel, which leaves ~0.2 blocks of play. When it stops making progress next to a door
// while pathing, it steps to the cell in front of the door, then walks straight through, and
// writes the situation to logs/stuck.log for diagnosis.
// Runs after pathfinder's physicsTick handler (attached on spawn), so its controls win.
function attachDoorUnstick (bot, logPath = LOG_PATH) {
  let samplePosition = null
  let sampleTime = 0
  let maneuver = null // { points, step, until, door }
  let cooldownUntil = 0
  let path = []

  bot.on('path_update', result => { path = result.path })
  bot.on('path_reset', () => { path = [] })

  bot.on('physicsTick', () => {
    if (!bot.entity) return
    const now = Date.now()
    const position = bot.entity.position

    if (maneuver) return steer(now, position)
    if (!bot.pathfinder.isMoving() || now < cooldownUntil) {
      samplePosition = null
      return
    }
    if (!samplePosition || horizontalDistance(position, samplePosition) > PROGRESS_BLOCKS) {
      samplePosition = position.clone()
      sampleTime = now
      return
    }
    if (now - sampleTime < STUCK_MS) return

    const door = nearbyDoor(bot, position)
    samplePosition = null
    if (!door) return
    const points = passagePoints(door.position, door.getProperties().facing, position, pathBeyond(path, door))
    maneuver = { points, step: 0, until: now + MANEUVER_MS, door }
    record(logPath, bot, door, points)
  })

  function steer (now, position) {
    const target = maneuver.points[maneuver.step]
    if (horizontalDistance(position, target) < ALIGNED) maneuver.step++
    if (maneuver.step >= maneuver.points.length || now > maneuver.until) return finish(now)
    const next = maneuver.points[maneuver.step]
    bot.lookAt(next.offset(0, bot.entity.height ?? 1.6, 0), true)
    bot.setControlState('forward', true)
    bot.setControlState('sprint', false)
    // a step up into the doorway, or bumping into something on the way
    bot.setControlState('jump', next.y > position.y + 0.5 || Boolean(bot.entity.isCollidedHorizontally))
  }

  function finish (now) {
    maneuver = null
    cooldownUntil = now + COOLDOWN_MS
    bot.setControlState('forward', false)
    bot.setControlState('jump', false)
  }
}

function nearbyDoor (bot, position) {
  const feet = position.floored()
  let best = null
  for (let dx = -2; dx <= 2; dx++) {
    for (let dz = -2; dz <= 2; dz++) {
      for (let dy = -1; dy <= 1; dy++) {
        const block = bot.blockAt(feet.offset(dx, dy, dz))
        if (!block || !isHandOpenable(block.name) || block.getProperties().half === 'upper') continue
        const distance = horizontalDistance(position, block.position.offset(0.5, 0, 0.5))
        if (distance <= DOOR_REACH && (!best || distance < best.distance)) best = { block, distance }
      }
    }
  }
  return best?.block ?? null
}

function horizontalDistance (a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z)
}

function record (logPath, bot, door, points) {
  const entry = {
    ts: new Date().toISOString(),
    bot: round(bot.entity.position),
    door: { name: door.name, at: round(door.position), ...door.getProperties() },
    below: bot.blockAt(door.position.offset(0, -1, 0))?.name,
    above: bot.blockAt(door.position.offset(0, 2, 0))?.name,
    maneuver: points.map(round)
  }
  console.log(`Stuck at a door, straightening up: ${JSON.stringify(entry)}`)
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true })
    fs.appendFileSync(logPath, JSON.stringify(entry) + '\n')
  } catch {}
}

function round (v) {
  return [v.x, v.y, v.z].map(n => Math.round(n * 100) / 100)
}

module.exports = { attachDoorUnstick, passagePoints, pathBeyond, nearbyDoor }
