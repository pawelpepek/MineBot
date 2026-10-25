const { botDimension } = require('./ownerLocator')

// Where the bot died, so it can go back for what it dropped: { position, dimension, at, lost }.
// lost: the items are gone for good — burnt in lava, or fallen out of the world.
function recordDeath (bot) {
  const position = bot.entity.position.clone()
  const lost = Boolean(bot.entity.isInLava) || position.y < bot.game.minY
  return { position, dimension: botDimension(bot), at: Date.now(), lost }
}

module.exports = { recordDeath }
