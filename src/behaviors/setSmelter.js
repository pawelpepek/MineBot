const { ownerPlace } = require('../movement/ownerLocator')
const { Job } = require('./job')
const { containerIds, CHEST_REACH } = require('./setChest')
const { CHESTS } = require('./surveyHome')
const { lookedAt } = require('./goTo')
const { ownerEntity } = require('../world/world')
const { SLOTS, placeKey } = require('../items/smelter')

const LOOK_REACH = 6 // a chest the owner looks at further off is not the one they stand at

// "To skrzynia na żelazo" (na miedź, na złoto, na węgiel): the chest the owner looks at (or else the
// one nearest where they stand) becomes that
// chest of the metal smelter (src/items/smelter.js), kept across restarts. "Zapomnij skrzynię na węgiel"
// forgets one, "zapomnij hutę" all of them. params: { slot, clear }.
class SetSmelter extends Job {
  async run () {
    const { bot, owner, say, places } = this.ctx
    const { slot = null, clear = false } = this.params
    if (clear) {
      for (const key of slot ? [slot] : Object.keys(SLOTS)) places.remove(placeKey(key))
      return slot ? say('smelterChestForgotten', SLOTS[slot].label) : say('smelterForgotten')
    }
    const where = await ownerPlace(bot, owner)
    const chest = this.lookedAtChest(where.position) ??
      bot.findBlock({ matching: containerIds(bot), point: where.position, maxDistance: CHEST_REACH })
    if (!chest) return say('noChestNearYou')
    // one chest, one kind: shown again for another, it is that one's now — and the player hears it
    let was = null
    for (const other of Object.keys(SLOTS)) {
      if (other === slot || !places.get(placeKey(other))?.position.equals(chest.position)) continue
      places.remove(placeKey(other))
      was = SLOTS[other].label
    }
    places.set(placeKey(slot), chest.position, where.dimension)
    say('smelterChestSet', SLOTS[slot].label, was)
    // Its own chest gets everything it brings home: in a smelter chest that would go into the furnace.
    if (places.get('chest')?.position.equals(chest.position)) {
      places.remove('chest')
      say('smelterTookMyChest')
    }
  }

  // The chest the owner looks at, if within their reach. The smelter's chests stand side by side, and
  // the one nearest the owner's feet was the same for three of them: on Nov 22 iron, then gold, then
  // copper went to one chest, each taking it from the one before.
  lookedAtChest (ownerPosition) {
    const { bot, owner } = this.ctx
    const entity = ownerEntity(bot, owner)
    const block = entity && bot.world ? lookedAt(bot, entity) : null
    return block && CHESTS.includes(block.name) && block.position.distanceTo(ownerPosition) <= LOOK_REACH ? block : null
  }
}

module.exports = { SetSmelter }
