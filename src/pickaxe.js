// The bot's pickaxes, and what their wear means for digging. On Nov 22 the last pickaxe broke
// 60 blocks down while mining for the smelter; the bot, with no wood for another, stayed shut in a
// pocket of deepslate: by hand a block takes 15 s, which pathfinder prices over its limit of 100,
// so it found no way out at all. It sat there until Dec 4, answering "Nie mogę do ciebie dojść."
const PICKAXE_RESERVE = 40 // uses kept for the way out of a mine: mining stops below this

function pickaxes (bot) {
  return (bot.inventory?.items() ?? []).filter(item => item.name.endsWith('_pickaxe'))
}

function hasPickaxe (bot) {
  return pickaxes(bot).length > 0
}

// Uses left in all its pickaxes together (one whose wear isn't known counts as unworn).
function pickaxeUsesLeft (bot) {
  return pickaxes(bot).reduce((sum, item) => item.maxDurability == null
    ? Infinity
    : sum + Math.max(0, item.maxDurability - (item.durabilityUsed ?? 0)), 0)
}

// Under rock (no sky light at its head) with no pickaxe: it can't dig its way anywhere.
function shutInWithoutPickaxe (bot) {
  if (hasPickaxe(bot)) return false
  const head = bot.blockAt?.(bot.entity.position.offset(0, 1.6, 0).floored())
  return head?.skyLight === 0
}

module.exports = { PICKAXE_RESERVE, hasPickaxe, pickaxeUsesLeft, shutInWithoutPickaxe }
