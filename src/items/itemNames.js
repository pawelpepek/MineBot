const { normalize } = require('../commands/normalize')
const { isCountWord } = require('../world/resources')

// Words of a command that are never part of what it names ("daj mi 10 desek" → "desek").
const COMMAND_WORDS = new Set([
  'daj', 'oddaj', 'mnie', 'masz', 'czy', 'ile', 'jakie', 'jaki', 'jakis', 'zbierz', 'zbieraj', 'wykop', 'kop',
  'nakop', 'wydobadz', 'zetnij', 'scinaj', 'narab', 'przynies', 'znajdz', 'szukaj', 'poszukaj', 'zdobadz', 'wszystko', 'wszystkie', 'cale',
  'cala', 'caly', 'troche', 'prosze', 'jeszcze', 'dalej', 'sobie', 'tego', 'tej', 'ten', 'tam', 'tutaj',
  'swoje', 'moje', 'twoje', 'tak', 'dobra', 'teraz', 'sztuk', 'sztuki', 'sztuke', 'razy', 'jest', 'mamy',
  // and words around commands in the log that happened to start like an item's name
  'sie', 'przez', 'spac', 'spij', 'czemu', 'dlaczego', 'zeby', 'zebys', 'niech', 'moze', 'tylko', 'bardzo',
  'jakies', 'jakas', 'wiecej', 'mniej', 'potem', 'dzieki', 'gdzie', 'ktory', 'ktora', 'ktore', 'tobie',
  'zrob', 'stworz', 'wytworz', 'craftuj', 'scraftuj', 'skraftuj', 'wycraftuj',
  'szybko', 'szybciej', 'wolniej', 'zaraz', 'chyba', 'naprawde', 'normalnie', 'czegos', 'jakos', 'dobrze',
  // recipe questions: "jak zrobić…", "z czego się robi…", "co potrzeba na…", "przepis na…"
  'jak', 'czego', 'zrobic', 'robi', 'robic', 'wytworzyc', 'stworzyc', 'przepis', 'przepisu', 'potrzeba', 'potrzebne', 'potrzebuje'
])
const MAX_GROUP = 24 // a word shared by more names than this ("czarna", "miedziany") says too little
const MIN_WORD = 3 // "z", "do", "na" in names ("Pochodnia z czerwonego kamienia") say nothing
const MAX_ENDING = 4 // letters after the shared stem: "dębowymi" ~ "dębowe", not "kompostownik" ~ "kompas"

// Every item by the name the Polish game gives it ("Dębowe deski", "Złoże złota", "Ruda żelaza"
// — that one is raw iron), from minecraft-data's item list and the game's language file
// (src/world/minecraftLang.js). Polish inflects and puts adjectives either side, so a name matches by
// word stems, in any order: "desek dębowych" is "Dębowe deski".
class ItemNames {
  constructor (registry, lang) {
    this.entries = []
    this.byName = new Map()
    for (const { name } of registry.itemsArray) {
      const polish = lang[`item.minecraft.${name}`] ?? lang[`block.minecraft.${name}`]
      if (!polish) continue
      const pairs = polish.split(/\s+/).map(word => [normalize(word), word.toLowerCase()]).filter(([w]) => w.length >= MIN_WORD)
      if (pairs.length === 0) continue
      const entry = { name, polish, words: pairs.map(([w]) => w), spoken: pairs.map(([, word]) => word) }
      this.entries.push(entry)
      this.byName.set(name, entry)
    }
  }

  // The Polish name of an item ("oak_planks" → "Dębowe deski"), or null.
  polish (name) {
    return this.byName.get(name)?.polish ?? null
  }

  // What a normalized command names: { names, label, exact, words, countAsName } or null.
  // countAsName in the result: the name was a count word ("piec"), so the command said no count.
  //  exact — every word of an item's name was said ("chleb", "dębowe deski"); names are those
  //          items, plus with variants: true the ones whose names add a word ("Łupkowe złoże złota")
  //  else  — the items sharing the most said words ("deski" → planks of every wood); only with
  //          partial: true
  // label: how to name it in a reply — the item's name, or the shared word ("deski").
  // countAsName: true — "zrób piec" is a furnace, though "piec" is also "pięć" without its accents:
  // counts are tried as names when nothing else is one. Only for crafting: "zbierz pięć…" waits
  // for what to collect (src/commands/fragments.js).
  find (normalized, { countAsName = false, ...options } = {}) {
    const words = normalized.split(' ').filter(w => w.length >= MIN_WORD && !COMMAND_WORDS.has(w))
    const said = words.filter(w => !isCountWord(w))
    // The game's own one-word id, as players often say it: "repeater", "hopper", "tnt" (Nov 2).
    const english = said.map(word => this.byName.get(word)).find(Boolean)
    if (english) return { names: [english.name], label: lowerFirst(english.polish), exact: true, words: 1, countAsName: false }
    const found = this.match(said, options, false)
    return found ?? (countAsName && said.length < words.length ? this.match(words, options, true) : null)
  }

  match (said, { variants = false, partial = true }, countAsName) {
    if (said.length === 0) return null
    const scored = this.entries.map(entry => ({ entry, matched: matchWords(entry.words, said) })).filter(s => s.matched.size > 0)
    if (scored.length === 0) return null

    const exact = scored.filter(s => s.matched.size === s.entry.words.length)
    if (exact.length > 0) {
      const longest = Math.max(...exact.map(s => s.entry.words.length))
      const best = exact.filter(s => s.entry.words.length === longest)
      const used = [...best[0].matched.values()].map(i => said[i])
      const group = variants ? scored.filter(s => matchWords(used, s.entry.words).size === used.length) : best
      return { names: unique(group.map(s => s.entry.name)), label: lowerFirst(best[0].entry.polish), exact: true, words: longest, countAsName }
    }
    if (!partial) return null
    const most = Math.max(...scored.map(s => s.matched.size))
    const group = scored.filter(s => s.matched.size === most)
    if (new Set(group.map(s => s.entry.name)).size > MAX_GROUP) return null
    // label: the matched words as most of the names spell them ("zbroja", not "Zbrojony łupek")
    const spellings = group.map(s => [...s.matched.keys()].map(i => s.entry.spoken[i]).join(' '))
    const label = spellings.reduce((best, w) => count(spellings, w) > count(spellings, best) ? w : best)
    return { names: unique(group.map(s => s.entry.name)), label, exact: false, words: most, countAsName }
  }
}

// Each word of the name matched by a different said word: Map(name word index → said word index).
// One-to-one, so "sztabkę złota" doesn't also count as "Złoże złota" (złota ~ złoże).
function matchWords (nameWords, said) {
  const matched = new Map()
  const taken = new Set()
  nameWords.forEach((word, i) => {
    let best = -1
    let bestLength = 0
    said.forEach((s, j) => {
      if (taken.has(j) || !stemsMatch(word, s)) return
      const length = commonPrefix(word, s)
      if (length > bestLength) {
        best = j
        bestLength = length
      }
    })
    if (best !== -1) {
      matched.set(i, best)
      taken.add(best)
    }
  })
  return matched
}

// Same word, different ending: "żelaza" ~ "żelazo", "dębowe" ~ "dębowych", "łuk" ~ "łuku".
// The shared beginning is at least 4 letters and all but the last two of the shorter word; with
// 3 it let speech match anything ("się" ~ "siewka"). A three-letter word may only gain an ending.
// Polish drops an "e" when a word is inflected ("deska" → "desek", "węgiel" → "węgla"), so the
// words are also compared without it. An ending is at most 4 letters ("dębowymi" ~ "dębowe"):
// "kompostownik" isn't "kompas", though they share 4 (Nov 2).
function stemsMatch (a, b) {
  return sameStem(a, b) || sameStem(withoutMobileE(a), b) || sameStem(a, withoutMobileE(b))
}

function sameStem (a, b) {
  const shorter = Math.min(a.length, b.length)
  const prefix = commonPrefix(a, b)
  if (shorter <= MIN_WORD) return prefix === shorter && Math.max(a.length, b.length) - prefix <= 2
  return prefix >= Math.max(4, shorter - 2) && Math.max(a.length, b.length) - prefix <= MAX_ENDING
}

// "desek" → "desk", "wegiel" → "wegl": an "e" (or "ie") among the last three letters.
function withoutMobileE (word) {
  return word.replace(/i?e([a-z]{0,2})$/, '$1')
}

function commonPrefix (a, b) {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  return i
}

function count (list, value) {
  return list.filter(v => v === value).length
}

function unique (names) {
  return [...new Set(names)]
}

function lowerFirst (text) {
  return text.charAt(0).toLowerCase() + text.slice(1)
}

// One catalog for the running game, set once the language file is loaded (src/bot.js). Until then
// — or offline — there is none, and commands know only the resources in src/world/resources.js.
let current = null

function useItemNames (names) {
  current = names
}

function itemNames () {
  return current
}

// "oak_planks" → "Dębowe deski", or null without the language file.
function polishName (name) {
  return current?.polish(name) ?? null
}

module.exports = { ItemNames, useItemNames, itemNames, polishName }
