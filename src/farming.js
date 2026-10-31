const { polishPlural } = require('./inventory')

// Crops on farmland the bot harvests and replants ("zbierz plony"). A crop is ripe at its last
// growth stage; what it is replanted with comes from what it drops (carrots and potatoes are
// their own seed). `forms` are the Polish words for the produce after a count (1 / 2–4 / 5+).
const CROPS = {
  wheat: { ripeAge: 7, seed: 'wheat_seeds', produce: 'wheat', forms: ['pszenicy', 'pszenicy', 'pszenicy'] },
  carrots: { ripeAge: 7, seed: 'carrot', produce: 'carrot', forms: ['marchewkę', 'marchewki', 'marchewek'] },
  potatoes: { ripeAge: 7, seed: 'potato', produce: 'potato', forms: ['ziemniaka', 'ziemniaki', 'ziemniaków'] },
  beetroots: { ripeAge: 3, seed: 'beetroot_seeds', produce: 'beetroot', forms: ['buraka', 'buraki', 'buraków'] }
}

const PRODUCE = new Set(Object.values(CROPS).map(crop => crop.produce))
// What harvesting drops: worth picking up off the ground.
const DROPS = new Set(Object.values(CROPS).flatMap(crop => [crop.produce, crop.seed]))

function isCrop (name) {
  return Object.hasOwn(CROPS, name)
}

// Only the last growth stage: breaking a young crop gives back nothing but its seed.
function isRipe (name, age) {
  return isCrop(name) && Number(age) >= CROPS[name].ripeAge
}

// For bot.findBlocks: a block (from a state id, so its properties are known) that is a ripe crop.
function isRipeBlock (block) {
  return Boolean(block) && isCrop(block.name) && isRipe(block.name, block.getProperties().age)
}

function seedFor (name) {
  return CROPS[name]?.seed ?? null
}

// The crop to harvest next: the nearest to `from` (where the bot stands) of those not given up on.
// Walking from one to the nearest keeps the bot going along a row instead of zig-zagging.
function nextCrop (positions, from, failed = new Set()) {
  let best = null
  for (const position of positions) {
    if (failed.has(position.toString())) continue
    if (!best || position.distanceTo(from) < best.distanceTo(from)) best = position
  }
  return best
}

// "23 pszenicy, 5 marchewek" from { wheat: 23, carrot: 5 } — counts of produce picked up, in the
// order of CROPS. Nothing picked up (it went to someone else) falls back to the plants broken.
function describeHarvest (picked, harvested = 0) {
  const parts = Object.values(CROPS)
    .filter(crop => picked[crop.produce] > 0)
    .map(crop => `${picked[crop.produce]} ${polishPlural(picked[crop.produce], crop.forms)}`)
  if (parts.length > 0) return parts.join(', ')
  return `${harvested} ${polishPlural(harvested, ['roślinę', 'rośliny', 'roślin'])}`
}

module.exports = { CROPS, PRODUCE, DROPS, isCrop, isRipe, isRipeBlock, seedFor, nextCrop, describeHarvest }
