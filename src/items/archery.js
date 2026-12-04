// Shooting a bow or a crossbow at a mob: which one to take, how high to aim, and one shot.
// Used by "strzelaj z łuku" (src/behaviors/shoot.js) and by a fight the bot can't walk up to
// (src/behaviors/attack.js).
const { sleep } = require('../delay')
const { serialized } = require('./equipment')

const BOW_DRAW_MS = 1100 // a full draw: arrows fly fastest and straightest
const CROSSBOW_CHARGE_MS = 1400 // 1.25 s to load, and a little for the server's word that it is
const LOADED_WAIT_MS = 200 // after loading: the crossbow's new state comes in a slot update
const RELEASE_MS = 100
const GRAVITY = 0.05 // blocks per tick², arrows
const SPEED = { bow: 3, crossbow: 3.15 } // blocks per tick: a bow at full draw, a crossbow
const TARGET_HEIGHT = 0.9 // aim at the middle of a mob, not its feet

function hasArrows (bot) {
  return bot.inventory.items().some(item => item.name.endsWith('arrow'))
}

// A crossbow already holding an arrow fires at once; loading it again would waste the shot.
function isLoaded (item) {
  if (item?.name !== 'crossbow') return false
  const data = item.componentMap?.get('charged_projectiles')?.data
  const projectiles = Array.isArray(data) ? data : data?.projectiles
  return Array.isArray(projectiles) && projectiles.length > 0
}

// What the bot would shoot with: a loaded crossbow (no wait), else a bow, else a crossbow — the
// last two only with arrows. null when it can't shoot.
function rangedWeapon (bot) {
  const items = bot.inventory.items()
  const loaded = items.find(isLoaded)
  if (loaded) return loaded
  if (!hasArrows(bot)) return null
  return items.find(item => item.name === 'bow') ?? items.find(item => item.name === 'crossbow') ?? null
}

// The pitch (radians, up positive) that drops an arrow onto a point `distance` away and `rise`
// higher: the flatter of the two ballistic solutions; straight at it when out of reach.
function bowPitch (distance, rise, speed = SPEED.bow) {
  const v2 = speed * speed
  const root = v2 * v2 - GRAVITY * (GRAVITY * distance * distance + 2 * rise * v2)
  if (distance === 0) return rise >= 0 ? Math.PI / 2 : -Math.PI / 2
  if (root < 0) return Math.atan2(rise, distance)
  return Math.atan((v2 - Math.sqrt(root)) / (GRAVITY * distance))
}

async function aim (bot, target, speed) {
  const from = bot.entity.position.offset(0, bot.entity.eyeHeight ?? 1.62, 0)
  const to = target.position.offset(0, TARGET_HEIGHT, 0)
  const dx = to.x - from.x
  const dz = to.z - from.z
  const yaw = Math.atan2(-dx, -dz)
  await bot.look(yaw, bowPitch(Math.hypot(dx, dz), to.y - from.y, speed), true)
}

// One arrow at `target` with `weapon` (from rangedWeapon). stopped(): checked after every wait —
// once true it returns false and touches nothing more: whoever stopped it lets go of the bow
// (deactivateItem) at once, since by the end of a draw the next behavior may be eating with
// activateItem. → true when an arrow went off.
// A bow is drawn fully, aimed and released. A crossbow is loaded first if it is empty (aimed at
// the mob meanwhile: if it was loaded after all, the shot still goes there), then aimed and fired.
async function shootOnce (bot, target, weapon, stopped = () => false) {
  if (bot.heldItem?.name !== weapon.name) await serialized(bot, () => bot.equip(weapon, 'hand'))
  if (stopped()) return false
  if (weapon.name === 'crossbow') {
    if (!isLoaded(bot.heldItem)) {
      await aim(bot, target, SPEED.crossbow)
      if (stopped()) return false
      bot.activateItem()
      await sleep(CROSSBOW_CHARGE_MS)
      if (stopped()) return false
      bot.deactivateItem()
      await sleep(LOADED_WAIT_MS)
      if (stopped()) return false
    }
    await aim(bot, target, SPEED.crossbow)
    if (stopped()) return false
    bot.activateItem()
    bot.deactivateItem()
  } else {
    bot.activateItem()
    await sleep(BOW_DRAW_MS)
    if (stopped()) return false
    await aim(bot, target, SPEED.bow)
    if (stopped()) return false
    bot.deactivateItem()
  }
  await sleep(RELEASE_MS)
  return true
}

module.exports = { rangedWeapon, hasArrows, isLoaded, bowPitch, shootOnce }
