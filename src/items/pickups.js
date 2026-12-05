const { ownerEntity, isThrownBy, distanceTo } = require('../world/world')
const { equipBestArmor } = require('./equipment')
const { makeSpace, tierOf, TIER } = require('./inventorySpace')

const GIFT_RADIUS = 8 // a gift is handed over close by; a throw further off is not meant for the bot
const PICKUP_SETTLE_MS = 500

// An item the owner throws near the bot is a gift: onGift(item) — the task manager has it picked up.
function attachGiftPickup (bot, { owner, onGift }) {
  const seen = new Set()
  bot.on('itemDrop', item => {
    if (seen.has(item.id)) return // emitted again on every metadata update
    seen.add(item.id)
    const player = ownerEntity(bot, owner)
    if (player && isThrownBy(item, player) && distanceTo(bot, item) <= GIFT_RADIUS) onGift(item)
  })
  bot.on('entityGone', entity => seen.delete(entity.id))
}

// After each pickup: armor and a shield it picked up go on straight away, if they beat what it wears;
// and when the inventory is nearly full, the least valuable stacks go (src/items/inventorySpace.js) —
// never what is being gathered (keep(): a running Collect's drops, ctx.collecting). The inventory
// slot is updated a moment after the pickup, hence the delay.
function attachPickupCare (bot, { owner, say, keep = () => null, settleMs = PICKUP_SETTLE_MS }) {
  bot.on('playerCollect', (collector, collected) => {
    if (collector !== bot.entity) return
    // what was just picked up decides what may go: cobblestone from tunnelling only pushes out junk
    const picked = collected.getDroppedItem?.()?.name
    const forTier = picked ? tierOf(picked) : TIER.valuable
    setTimeout(() => {
      equipBestArmor(bot)
        .then(count => { if (count > 0) say('wearing') })
        .then(() => makeSpace(bot, { owner, keep: keep() ?? new Set(), forTier }))
        .then(dropped => { if (dropped.length > 0) say('droppingJunk') })
        .catch(err => console.log(`Equipping or making space failed: ${err.message}`))
    }, settleMs)
  })
}

module.exports = { attachGiftPickup, attachPickupCare }
