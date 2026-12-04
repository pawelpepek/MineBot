// Mobs a command can name as a target ("zabij świnkę", "atakuj szkieleta"), with their Polish words
// (normalized: lowercase, no diacritics). Only these can be hunted: animals kept for food and
// hostile mobs. Pets, horses, villagers and golems are not here, so no command can make the bot
// attack them, and a mob somebody named (a name tag) is always left alone.
// label: nominative, for replies; food: killed for meat ("szukaj jedzenia").
// The game's own names (src/items/itemNames.js) don't fit here: short Polish nouns change their last
// letter ("owca" → "owcę", "kura" → "kurę"), which matching by word stems can't tell from noise.
const MOBS = {
  pig: { label: 'świnia', words: /\b(swin\w*|prosi\w*|wieprz\w*)\b/, entities: ['pig'], food: true },
  cow: { label: 'krowa', words: /\b(krow\w*|krowk\w*|byk\w*)\b/, entities: ['cow', 'mooshroom'], food: true },
  sheep: { label: 'owca', words: /\b(owc\w*|owiecz\w*|baran\w*)\b/, entities: ['sheep'], food: true },
  chicken: { label: 'kura', words: /\b(kur[aeyo]?|kurk\w*|kurcz\w*|kogut\w*)\b/, entities: ['chicken'], food: true },
  rabbit: { label: 'królik', words: /\b(krolik\w*|krolicz\w*|zajac\w*)\b/, entities: ['rabbit'], food: true },
  zombie: { label: 'zombie', words: /\b(zombi\w*|zomb\w*)\b/, entities: ['zombie', 'husk', 'zombie_villager'] },
  drowned: { label: 'utopiec', words: /\b(utop\w*)\b/, entities: ['drowned'] },
  skeleton: { label: 'szkielet', words: /\b(szkielet\w*|kosciotrup\w*)\b/, entities: ['skeleton', 'stray', 'bogged'] },
  spider: { label: 'pająk', words: /\b(pajak\w*|pajecz\w*)\b/, entities: ['spider', 'cave_spider'] },
  creeper: { label: 'creeper', words: /\b(creeper\w*|kriper\w*|krieper\w*)\b/, entities: ['creeper'] },
  witch: { label: 'wiedźma', words: /\b(wiedzm\w*|czarownic\w*)\b/, entities: ['witch'] },
  enderman: { label: 'enderman', words: /\b(enderm\w*)\b/, entities: ['enderman'] },
  slime: { label: 'szlam', words: /\b(szlam\w*|slime\w*|slajm\w*)\b/, entities: ['slime'] },
  phantom: { label: 'fantom', words: /\b(fantom\w*)\b/, entities: ['phantom'] }
}

const CUSTOM_NAME = 2 // entity metadata index of custom_name (minecraft-data 1.21.11, every entity)

// The mob a normalized command names, or null.
function parseMob (normalized) {
  return Object.keys(MOBS).find(key => MOBS[key].words.test(normalized)) ?? null
}

// May the bot hunt this entity as "key" (or, with key null, as food)? Never one with a name tag.
function isHuntable (entity, key = null) {
  if (entity.metadata?.[CUSTOM_NAME]) return false
  const kinds = key ? [MOBS[key]] : Object.values(MOBS).filter(mob => mob.food)
  return kinds.some(mob => mob.entities.includes(entity.name))
}

module.exports = { MOBS, parseMob, isHuntable }
