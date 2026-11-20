const { ownerPlace } = require('../ownerLocator')
const { Job } = require('./job')
const { containerIds, CHEST_REACH } = require('./setChest')
const { SLOTS, placeKey } = require('../smelter')

// "To skrzynia na żelazo" (na miedź, na złoto, na węgiel): the chest the owner stands at becomes that
// chest of the metal smelter (src/smelter.js), kept across restarts. "Zapomnij skrzynię na węgiel"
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
    const chest = bot.findBlock({ matching: containerIds(bot), point: where.position, maxDistance: CHEST_REACH })
    if (!chest) return say('noChestNearYou')
    // one chest, one kind: shown again for another, it is that one's now
    for (const other of Object.keys(SLOTS)) {
      if (places.get(placeKey(other))?.position.equals(chest.position)) places.remove(placeKey(other))
    }
    places.set(placeKey(slot), chest.position, where.dimension)
    say('smelterChestSet', SLOTS[slot].label)
    // Its own chest gets everything it brings home: in a smelter chest that would go into the furnace.
    if (places.get('chest')?.position.equals(chest.position)) {
      places.remove('chest')
      say('smelterTookMyChest')
    }
  }
}

module.exports = { SetSmelter }
