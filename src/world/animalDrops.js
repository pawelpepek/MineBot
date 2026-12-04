// Things that come only from animals and which ones to look for ("przynieś 16 skóry"). Apart from
// src/world/mobs.js on purpose: that table is what a command can name as a target, and horses stay out of
// it. Here a horse is only ever a wild one.
const SOURCES = {
  leather: { label: 'skóry', animals: 'krów i koni', entities: ['cow', 'mooshroom', 'horse'] }
}

// Entity metadata indexes (minecraft-data 1.21.11): every entity, every ageable mob, every horse.
const CUSTOM_NAME = 2
const BABY = 16
const HORSE_FLAGS = 17
const TAMED = 0x02

// The item a command's names lead to an animal for, or null: "skóra" is read as leather and all
// that is made of it, but only leather itself comes off an animal.
function dropSource (items = []) {
  return Object.keys(SOURCES).find(item => items.includes(item)) ?? null
}

// Never a named animal, a young one (it drops nothing) or a horse somebody tamed.
function isSourceOf (entity, item) {
  if (!SOURCES[item].entities.includes(entity.name)) return false
  const { metadata = [] } = entity
  if (metadata[CUSTOM_NAME] || metadata[BABY]) return false
  return entity.name !== 'horse' || !(metadata[HORSE_FLAGS] & TAMED)
}

module.exports = { SOURCES, dropSource, isSourceOf }
