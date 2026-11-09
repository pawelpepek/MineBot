// mineflayer 4.39 can't time a dig with an enchanted tool on 1.21: prismarine-item hands over the raw
// component ({ enchantments: [{ id, level }] }) where mineflayer expects a list of { name, lvl }, and
// with a helmet on bot.digTime throws "enchantments.concat is not a function". Every dig failed (Nov 9
// logs: 31 of 31 with the diamond pickaxe). Without a helmet it wouldn't throw, but Efficiency would
// be left out. The two items digTime reads get the list it expects, so it counts them right.
function attachDigTime (bot) {
  const digTime = bot.digTime
  bot.digTime = block => {
    fixEnchants(bot, bot.heldItem)
    fixEnchants(bot, bot.inventory.slots[bot.getEquipmentDestSlot('head')])
    return digTime(block)
  }
}

function fixEnchants (bot, item) {
  if (!item) return
  Object.defineProperty(item, 'enchants', { value: enchantsOf(bot, item), configurable: true })
}

function enchantsOf (bot, item) {
  const enchants = item.enchants
  const list = Array.isArray(enchants) ? enchants : enchants?.enchantments ?? []
  return list.map(enchant => enchant.name
    ? enchant
    : { name: bot.registry.enchantments[enchant.id]?.name ?? null, lvl: enchant.level })
}

module.exports = { attachDigTime }
