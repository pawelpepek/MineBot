const { ACTIONS } = require('../actions')
const { RESOURCES, parseResource, parseOreGroup } = require('../world/resources')
const { METALS } = require('../items/smelting')
const { parseMob } = require('../world/mobs')
const { smelterSlot } = require('../items/smelter')
const { normalize } = require('./normalize')
const { itemNames } = require('../items/itemNames')

// Harvesting: a verb of gathering or tending, and the crops or the plot it is about.
const HARVEST_VERBS = '(zbierz|zbieraj|pozbieraj|nazbieraj|zetnij|zznij|skos\\w*|wykop|nakop|obrob\\w*|obrabiaj|posadz|zasadz)'
const CROP_WORDS = '(plon\\w*|grzad\\w*|zboz\\w*|pszenic\\w*|marchew\\w*|marchw\\w*|ziemniak\\w*|kartofl\\w*|burak\\w*|upraw\\w*)'
// "zapomnij kopalnię", "usuń skrzynię": taking back a place it was shown.
const FORGET = /\b(zapomnij|usun|skasuj)\w*\b/
const forgets = place => new RegExp(`${FORGET.source}.*${place}`)
const SMELTER = '\\b(hut[aeyo]|hucie|hutami)\\b' // "huta", not "piec hutniczy"

// Polish keywords, matched on normalized text (lowercase, no diacritics), with optional parameters
// (an object, or a function of the normalized text). Order matters: more specific phrases first
// ("chodz tu" before "chodz").
const PATTERNS = [
  [ACTIONS.STOP, /\b(stoj|stop|przestan|zatrzymaj sie)\b/],
  // Plans (src/plans/): "kontynuuj plan 2", "porzuć plan zbroja", "jakie masz plany?" — before
  // COME_HERE ("wróć do planu") and STORE ("zostaw")
  // "Continuuj plan." — Whisper's spelling (Nov 4)
  [ACTIONS.RESUME_PLAN, /\b(kontynuuj|kontynuj|continuuj|kontinuuj|wznow|dokoncz|wracaj do|wroc do)\w*\b.*\bplan\w*\b/, planRef],
  [ACTIONS.DROP_PLAN, /\b(porzuc|usun|skasuj|anuluj|zapomnij|zostaw)\w*\b.*\bplan\w*\b/, planRef],
  // "jaki jest plan 1?", "co jest w planie łuk?": that plan's steps; "jakie masz plany?": all of them.
  // Before RECIPE: "jaki jest plan jeden?" went to the LLM and came back as the bow's recipe (Nov 4).
  [ACTIONS.LIST_PLANS, /\b(jaki|jaka|co|opowiedz|powiedz)\b.*\bplan(ie|ach|u)?\b.*\S/, planRef],
  [ACTIONS.LIST_PLANS, /\b(jakie|jaki|jaka|ile|pokaz|wymien|masz)\b.*\bplan\w*\b|^plany$/],
  // "zaplanuj łuk": a plan the LLM writes (src/plans/planner.js). Usually the LLM fallback starts one
  // itself, or a craft or a collect missing what it needs does (src/tasks/taskManager.js).
  [ACTIONS.PLAN, /\b(zaplanuj|uloz plan|zrob plan|wymysl plan)\b/, planParams],
  // "poszukaj skrzyń", "idź szukać skarbów", "przeszukaj skrzynie w okolicy": a trip out for the world's
  // chests (src/behaviors/lootChests.js) — before TAKE_FROM_CHEST and COLLECT ("szukaj", "znajdź").
  // Not "poszukaj w skrzyni kości": that is looking into a chest of its own, no command yet. "Łup", not
  // "łupkowe złoże" (deepslate ore).
  [ACTIONS.LOOT_CHESTS, /\b(szukaj|poszukaj|szukac|poszukac|znajdz|przeszukaj|przeszukuj|przeszukac|wyszukaj|zdobadz|przynies|przyniesc)\b.*\b(skrzyn\w*|skarb\w*|lup(y|u|ow|em|ami)?)\b|\bwypraw\w*\b.*\b(skrzyn\w*|skarb\w*)\b/,
    normalized => IN_CHEST.test(normalized) ? null : {}],
  // "weź 12 węgla ze skrzyni" — before PICK_UP ("weź") and COLLECT ("przynieś")
  [ACTIONS.TAKE_FROM_CHEST, /\b(wez|wyjmij|wyciagnij|zabierz|przynies|przyniesc)\b.*\bze? (skrzyn\w*|beczk\w*)\b/, takeParams],
  // before COLLECT ("zbierz swoje rzeczy") and COME_HERE ("wróć po rzeczy")
  // "swoje rzeczy" alone isn't enough: "daj mi wszystkie swoje rzeczy" is GIVE
  [ACTIONS.RECOVER_ITEMS, /\b(po (swoje |moje )?rzeczy|(zbierz|podnies|wez)\w* (swoje|moje) rzeczy|odzyskaj\w*)\b/],
  // The anvil (src/behaviors/repairPickaxe.js): "napraw kilof"; "tu masz kowadło", "zapomnij kowadło" —
  // before REPORT_INVENTORY and GIVE ("masz"). Mending comes first: "napraw kilof na kowadle".
  [ACTIONS.REPAIR_PICKAXE, /\b(napraw|naprawiaj|zreperuj|odnow)\w*\b.*\bkilof\w*\b|\bkilof\w*\b.*\bnapraw\w*\b/],
  [ACTIONS.SET_ANVIL, forgets('\\bkowadl\\w*\\b'), { clear: true }],
  [ACTIONS.SET_ANVIL, /\b(tu|tutaj|oto|ustaw\w*|zapamietaj)\b.*\bkowadl\w*\b|\bto (jest )?(twoje |moje )?kowadl\w*\b|\bkowadl\w*\b.*\b(tu|tutaj)\b/,
    normalized => QUESTION.test(normalized) ? null : {}],
  // The metal smelter (src/items/smelter.js): "to skrzynia na żelazo", "zapomnij skrzynię na węgiel",
  // "zapomnij hutę"; "obsługuj hutę", "zanieś rudy do huty" — before SET_CHEST and STORE, whose
  // words these have too.
  [ACTIONS.SET_SMELTER, forgets(SMELTER), { clear: true }],
  [ACTIONS.SET_SMELTER, /\b(skrzyn\w*|beczk\w*)\b.*\bna\b/, smelterChestParams],
  [ACTIONS.SERVE_SMELTER, new RegExp(`\\b(obsluz|obsluguj|zaladuj|nakarm|uzupelnij|zanies|zawiez|dostarcz|wloz|wrzuc|odloz|zasil|napelnij)\\w*\\b.*${SMELTER}|${SMELTER}.*\\b(obsluz|obsluguj)\\w*\\b`)],
  // "Obsługuj piec hutniczy" — and as Whisper heard it on Nov 22: "pies chutniczy", "piec krupniczy"
  [ACTIONS.SERVE_SMELTER, /\b(obsluz|obsluguj)\w*\b.*\b(piec\w*|pieca|piecami|pies|hutnicz\w*|chutnicz\w*|krupnicz\w*)\b/],
  // "tu jest twoja skrzynia", "zapomnij skrzynię"; "odłóż rzeczy do skrzyni", "schowaj wszystko"
  [ACTIONS.SET_CHEST, forgets('\\bskrzyn\\w*\\b'), { clear: true }],
  [ACTIONS.STORE, /\b(odloz|odkladaj|schowaj|wloz|wrzuc)\w*\b/, storeParams],
  // A question isn't setting it: "Ile tu jest skrzyni?" made the bot take the chest at its feet (Nov 2).
  [ACTIONS.SET_CHEST, /\b(tu|tutaj|to|ta|oto|ustaw\w*|zapamietaj)\b.*\bskrzyn\w*\b|\bskrzyn\w*\b.*\b(tu|tutaj|twoja)\b/,
    normalized => QUESTION.test(normalized) ? null : {}],
  // "jak zrobić kompostownik?", "z czego się robi łóżko?", "przepis na pochodnię": the game's recipe,
  // not the LLM's — Bielik made a repeater "from redstone and energy". Before SMELT ("jak zrobić
  // szkło") and CRAFT; without an item named it isn't one.
  [ACTIONS.RECIPE, /\b(jak|z czego)\b.*\b(zrob\w*|robi\w*|wytworz\w*|stworz\w*|craft\w*|scraft\w*|skraft\w*)\b|\bprzepis\w*\b|\bco (jest )?potrzeb\w*\b.*\b(na|do)\b|\bz czego (jest|sa)\b/, craftParams],
  // "zbierz plony", "pozbieraj jedzenie z grządek", "zbierz zboże i posiej", "obrób grządki" — before
  // COLLECT, which "zbierz" would be. A crop word alone isn't enough: "daj mi pszenicę" is GIVE.
  [ACTIONS.HARVEST, new RegExp(`\\b${HARVEST_VERBS}\\b.*\\b${CROP_WORDS}\\b|\\b${CROP_WORDS}\\b.*\\b${HARVEST_VERBS}\\b`)],
  [ACTIONS.HARVEST, /\b(zniw\w*|posiej\w*|zasiej\w*|obsiej\w*)\b|\b(obrob\w*|obrabiaj)\b.*\bpol[aeu]\b/],
  // "przynieść": Whisper's infinitive for "przynieś" ("Przynieść 16 żelaza.", Nov 2)
  [ACTIONS.COLLECT, /\b(zbierz|zbieraj|wykop|kop|nakop|wydobadz|zetnij|scinaj|narab|przynies|przyniesc|znajdz|szukaj|poszukaj|zdobadz|zdobywaj)\b/, collectParams],
  [ACTIONS.GIVE, /\b(daj|oddaj)\b/, giveParams],
  // "przetop żelazo", "upiecz mięso"; "zrób sztabki / węgiel drzewny / szkło" too — a furnace makes those
  [ACTIONS.SMELT, /\b(przetop\w*|wytop\w*|upiecz\w*|usmaz\w*|ugotuj\w*)\b/, smeltParams],
  [ACTIONS.SMELT, /\b(zrob\w*)\b.*\b(sztab\w*|szkl\w*|drzewn\w*)\b/, smeltParams],
  [ACTIONS.CRAFT, /\b(zrob|stworz|wytworz|craftuj|scraftuj|skraftuj|wycraftuj)\b/, craftParams],
  [ACTIONS.STATUS, /\b(co (teraz )?robisz|co porabiasz|czym sie (teraz )?zajmujesz)\b/],
  [ACTIONS.EQUIP_BEST, /\b(zaloz|ubierz sie|uzbroj sie|wyekwipuj sie)\b/],
  [ACTIONS.REPORT_INVENTORY, /\bile\b.*\b(masz|jest|mamy)\b|\bmasz\b.*\bile\b/, inventoryQuestion], // "ile masz żelaza?"
  [ACTIONS.REPORT_INVENTORY, /\b(masz|jakie|pokaz)\b.*\b(rud\w*|cenn\w*|diament\w*|sztab\w*|jedzeni\w*|zarci\w*|inne|innych)\b/, inventoryQuestion],
  [ACTIONS.REPORT_INVENTORY, /\b(co masz|pokaz (mi )?(co masz|ekwipunek|plecak)|ekwipunek|inwentarz)\b/],
  [ACTIONS.REPORT_INVENTORY, /\bmasz\b/, haveQuestion], // "masz chleb?"
  // "tu jest kopalnia", "ustaw wejście do kopalni tutaj", "zapomnij kopalnię"
  [ACTIONS.SET_MINE, forgets('\\bkopalni\\w*\\b'), { clear: true }],
  [ACTIONS.SET_MINE, /\b(tu|tutaj|ustaw\w*|zapamietaj|oto)\b.*\bkopalni\w*\b|\bkopalni\w*\b.*\b(tu|tutaj)\b/],
  // "tu jest dom", "ustaw dom tutaj", "zapomnij dom"; "prowadź do domu" and "wróć do domu" come first —
  // both name the home too, and "wróć" is also COME_HERE. Numbered homes: "dom 2", "do drugiego domu" (homeParams).
  [ACTIONS.SET_HOME, forgets('\\bdom(u|ek|ku|em)?\\b'), normalized => homeParams(normalized, { clear: true })],
  [ACTIONS.LEAD_HOME, /\b(prowadz|poprowadz|zaprowadz)\w*\b.*\bdo (\w+ )?dom(u|ku)\b/, homeParams],
  [ACTIONS.GO_HOME, /\b(idz|pojdz|chodz|wroc|wracaj|biegnij|ruszaj)\b.*\bdo (\w+ )?dom(u|ku)\b/, homeParams],
  // "idź tam", "chodź tam": where the owner looks — before COME_HERE / FOLLOW, which "chodź" would be
  [ACTIONS.GO_TO, /\b(idz|pojdz|chodz|biegnij|ruszaj|stan|podejdz)\b.*\btam\b/],
  // "strzelaj z łuku", "strzel do szkieleta" — before ATTACK_NEAREST
  [ACTIONS.SHOOT_BOW, /\b(strzel\w*|z luku)\b/, attackParams],
  [ACTIONS.SET_HOME, /\b(tu|tutaj|ustaw\w*|zapamietaj|oto)\b.*\bdom(u|ek|ku|em)?\b|\bdom(u|ek|ku|em)?\b.*\b(tu|tutaj)\b/, homeParams],
  [ACTIONS.SET_SPAWN, /\bustaw (sobie )?(spawn|respawn) (tu|tutaj)\b/, { here: true }],
  [ACTIONS.SET_SPAWN, /\b(ustaw (sobie )?(spawn|respawn)|spawn na lozku)\b/],
  // "Pójdę spać." is the player talking about themselves, not a command
  [ACTIONS.SLEEP, /\b(idz spac|spij|(?<!\b(pojde|ide|bede|chce|musze|moge|chyba) )spac)\b/],
  [ACTIONS.PICK_UP, /\b(wez|podnies|zabierz|lap)\b/],
  [ACTIONS.COME_HERE, /\b(do mnie|chodz tu|chodz tutaj|wracaj|wroc)\b/],
  [ACTIONS.DEFEND_PLAYER, /\b(bron mnie|pilnuj mnie|ochraniaj mnie)\b/],
  [ACTIONS.FOLLOW, /\b(chodz|za mna)\b/],
  // "Czekaj, bo ja gadam." was said to someone in the room (Nov 22): the bot stopped its trip for ore
  // and stood on the smelter. "Czekaj, bo…" gives a reason, which people do and commands don't.
  [ACTIONS.STAY, /\b(zostan|czekaj)\b/, normalized => /\b(zostan|czekaj)\s+bo\b/.test(normalized) ? null : {}],
  [ACTIONS.FLEE, /\b(uciekaj)\b/],
  [ACTIONS.ATTACK_NEAREST, /\b(atakuj|zaatakuj|zabij|bij|upoluj|poluj)\b/, attackParams]
]

const QUESTION = /\b(ile|czy|gdzie|jak\w*|ktor\w*)\b/
const IN_CHEST = /\b(w|we|z|ze)\b( \w+)? (skrzyn\w*|beczk\w*)\b/

// "To skrzynia na żelazo": which smelter chest; "zapomnij skrzynię na węgiel" forgets it. Not a
// question ("ile masz skrzyń na żelazo?"), nor putting things into one ("włóż to do skrzyni na
// żelazo" is STORE), nor a chest for anything else ("skrzynia na dole").
function smelterChestParams (normalized) {
  const slot = smelterSlot(normalized)
  if (!slot || QUESTION.test(normalized) || /\b(odloz|odkladaj|schowaj|wloz|wrzuc)\w*\b/.test(normalized)) return null
  return FORGET.test(normalized) ? { slot, clear: true } : { slot }
}

// What to put in the chest: everything gathered (blocks too with "wszystko"), or what it names.
function storeParams (normalized) {
  const what = normalized.replace(/\b(do )?(skrzyn\w*|beczk\w*)\b/g, ' ') // where it goes is not what goes
  const all = /\bwszystk\w*\b/.test(what)
  const { resource } = parseResource(what)
  if (resource) return { resource }
  const found = all ? null : itemNames()?.find(what, { partial: false })
  if (found) return { items: found.names, label: found.label }
  return all ? { all: true } : {}
}

// "weź 12 węgla ze skrzyni": the thing and how many; where from is not what is taken.
function takeParams (normalized) {
  const what = normalized.replace(/\bze? (skrzyn\w*|beczk\w*)\b/g, ' ')
  const { count } = parseResource(what)
  const { resource = null, items, label } = namedThing(what, { partial: false })
  return items ? { resource, count, items, label } : { resource, count }
}

// What to smelt (src/items/smelting.js): a metal, food, charcoal, or anything by its name in the game.
function smeltParams (normalized) {
  if (/\bdrzewn\w*\b/.test(normalized)) return { charcoal: true, label: 'węgiel drzewny' }
  if (/\b(jedzeni\w*|mies\w*|zarci\w*)\b/.test(normalized)) return { food: true, label: 'jedzenie' }
  const { resource } = parseResource(normalized)
  if (METALS[resource]) return { metal: resource, label: RESOURCES[resource].label }
  if (resource === 'wood') return { charcoal: true, label: 'węgiel drzewny' }
  if (/\bsztab\w*\b/.test(normalized)) return { metal: 'iron', label: 'żelaza' }
  const found = itemNames()?.find(normalized)
  return found ? { names: found.names, label: found.label } : {}
}

// "zabij świnkę", "atakuj szkieleta" — a named mob (src/world/mobs.js); "atakuj" alone: the nearest hostile one.
function attackParams (normalized) {
  const mob = parseMob(normalized)
  return mob ? { mob } : {}
}

// What a command names: one of the built-in resources (src/world/resources.js — "drewno" is any log,
// "żelazo" raw iron and ingots) or any item by its Polish name in the game (src/items/itemNames.js).
// A full name of two or more words beats the built-in words ("żelazny kilof" isn't "żelazo",
// "węgiel drzewny" isn't "węgiel"); a built-in word beats a partial name ("kamień" = cobblestone).
// partial: false — only an item's full name counts ("masz czas?" mustn't find "czarna wełna").
// → { resource } | { items: [item names], label } | {}
function namedThing (normalized, { partial = true } = {}) {
  const catalog = itemNames()
  const specific = catalog?.find(normalized, { partial: false })
  if (specific && specific.words >= 2) return { items: specific.names, label: specific.label }
  const { resource } = parseResource(normalized)
  if (resource) return { resource }
  const found = catalog?.find(normalized, { partial })
  return found ? { items: found.names, label: found.label } : {}
}

// "zbierz 16 drewna" — the built-in resources first, they know where the blocks are; then any
// block by name with its variants ("Łupkowe złoże złota"). Collect mines only natural ones.
function collectParams (normalized) {
  // "poszukaj w skrzyni kości": it would go digging for the chest. Looking through chests is no
  // command yet, so not a collect at all.
  if (IN_CHEST.test(normalized)) return null
  const { resource, count } = parseResource(normalized)
  if (resource) return { resource, count }
  const ores = parseOreGroup(normalized) // "szukaj wszystkich rud", "wykop cenne rudy"
  if (ores) return { resource: null, count, ores }
  // "szukaj jedzenia", "zdobądź mięso": hunting the nearest animal kept for food
  if (/\b(jedzeni\w*|mies\w*|zarci\w*)\b/.test(normalized)) return { resource: null, count, food: true }
  const found = itemNames()?.find(normalized, { variants: true })
  return found ? { resource: null, count, items: found.names, label: found.label } : { resource: null, count }
}

// Which part of the inventory a question asks about: "jakie masz rudy?", "masz jedzenie?",
// "jakie masz inne przedmioty?"; no category means everything ("co masz?"). "Ile masz żelaza?"
// and "masz chleb?" ask about one thing.
function inventoryQuestion (normalized) {
  const asksHowMany = /\bile\b/.test(normalized)
  const { resource } = parseResource(normalized)
  if (resource && asksHowMany) return { resource }
  if (/\b(rud\w*|cenn\w*|diament\w*|sztab\w*)\b/.test(normalized)) return { category: 'valuable' } // "rudy" = ores, not just raw iron
  if (/\b(jedzeni\w*|zarci\w*)\b/.test(normalized)) return { category: 'food' }
  if (/\b(inne|innych)\b/.test(normalized)) return { category: 'other' }
  const { items, label } = namedThing(normalized, { partial: asksHowMany })
  return items ? { items, label } : (resource ? { resource } : {})
}

// "Masz chleb?" — only when it names something; "masz rację" is not a question for the bot.
function haveQuestion (normalized) {
  const { resource, items, label } = namedThing(normalized, { partial: false })
  if (resource) return { resource }
  if (items) return { items, label }
  return null
}

// "daj mi żelazo" names a resource, "daj mi pochodnie" an item, "daj mi wszystko" / "oddaj swoje
// rzeczy" asks for everything; a bare "daj mi" (often cut off by the speech segmenter) is none
// of these — see isIncomplete.
function giveParams (normalized) {
  // "daj mi rudy" means what "jakie masz rudy?" lists — raw iron, gold, diamonds… — not the game's
  // items with "rudy" in their name (blocks of raw iron and copper, which it never has)
  if (/\b(rud\w*|cenn\w*)\b/.test(normalized) && !parseResource(normalized).resource) {
    return { resource: null, category: 'valuable' }
  }
  // "…daj mi wszystko": a stray word nearby mustn't turn everything into one item, so only full names
  const all = /\b(wszystk\w*|cal\w*|rzeczy)\b/.test(normalized)
  const { resource = null, items, label } = namedThing(normalized, { partial: !all })
  const params = items ? { resource, items, label } : { resource }
  return all ? { ...params, all: true } : params
}

// "zrób pochodnie", "zrób 16 pochodni", "zrób kilof" — any item by its name in the game. Without
// one it isn't a command: "zrób to" is said to people too.
// "zrób chleby ze swojej pszenicy": what is made comes before "z", what from after it — the recipe
// knows that part. Read as a whole it was bread and wheat to make, and the wheat, being what was asked
// for, didn't count as material. A longer name wins: "wagonik ze skrzynią" is one item.
// Plural with a material, or "wszystkie", "tyle ile możesz": as many as what it carries makes (all).
function craftParams (normalized) {
  const catalog = itemNames()
  const whole = catalog?.find(normalized, { countAsName: true })
  const product = normalized.match(/^(.*?)\bze? \w/)?.[1]
  const part = product ? catalog?.find(product, { countAsName: true }) : null
  const made = part && (!whole || (part.exact && part.words >= whole.words))
  const found = made ? part : whole
  if (!found) return null
  const count = found.countAsName ? null : parseResource(normalized).count
  const params = { items: found.names, label: found.label, count }
  const singular = made && normalize(found.label).split(' ').every(word => product.split(' ').includes(word))
  const all = /\b(wszystk\w*|tyle|ile moz\w*|cal[aąe]\w*)\b/.test(normalized) || (made && !singular)
  return all && count == null ? { ...params, all: true } : params
}

// Which home a command means: "dom 2", "domu numer dwa", "drugi dom", "do drugiego domu". Home 1 is the
// one without a number (data/places.json "home"), so it gets no parameter: { home: 2 } only from 2 up.
const ORDINALS = { pierwsz: 1, drug: 2, trzec: 3, czwart: 4, piat: 5, szost: 6, siodm: 7, osm: 8, dziewiat: 9 }

function homeNumber (normalized) {
  const after = normalized.match(/\bdom(?:u|ek|ku|em)?\s+(?:nr |numer )?(\S+)/)?.[1]
  const before = normalized.match(/\b(\w+)\s+dom(?:u|ek|ku|em)?\b/)?.[1]
  for (const word of [after, before].filter(Boolean)) {
    const ordinal = Object.keys(ORDINALS).find(stem => word.startsWith(stem))
    if (ordinal) return ORDINALS[ordinal]
  }
  return (after && parseResource(after).count) || 1 // digits or number words: "dom 2", "dom dwa"
}

function homeParams (normalized, params = {}) {
  const home = homeNumber(normalized)
  return home > 1 ? { ...params, home } : params
}

// "Zaplanuj łuk", "ułóż plan: zbroja z żelaza" → { goal: 'łuk' } in the player's own words, for the
// LLM planner (src/plans/planner.js); null without a goal.
function planParams (normalized, text = normalized) {
  const goal = text.replace(/^.*?\b(zaplanuj|ułóż plan|uloz plan|zrób plan|zrob plan|wymyśl plan|wymysl plan)\b[\s:,]*/i, '').replace(/[.!?]+$/, '').trim()
  return goal ? { goal } : null
}

// Which plan "kontynuuj plan 2" / "porzuć plan łuk" means: a number, words of its name (matched
// against the plans there are, src/plans/planRunner.js), or neither (the latest).
function planRef (normalized) {
  const after = normalized.match(/\bplan\w*\s+(.*)$/)?.[1] ?? ''
  const { count } = parseResource(after) // "plan 2", "plan numer dwa"
  if (count !== null) return { number: count }
  return after ? { name: after } : {}
}

// A command that can't run yet: what to collect or to give is missing ("zbierz szesnaście…",
// "daj mi…"). The rest often comes in the next utterance (src/commands/fragments.js).
function isIncomplete ({ action, params = {} }) {
  if (action === ACTIONS.COLLECT) return !params.resource && !params.items && !params.ores && !params.food
  if (action === ACTIONS.GIVE) return !params.resource && !params.items && !params.all && !params.category
  if (action === ACTIONS.TAKE_FROM_CHEST) return !params.resource && !params.items
  return false
}

// "Nie, przyjdź do mnie." — a "nie" said on its own, before a pause, takes back what was said
// before; it doesn't negate the command that follows (that is "nie atakuj", with no pause).
function withoutCorrection (text) {
  return text.replace(/^\s*(nie\s*[,.!;:–—-]+\s*)+/i, '')
}

// Returns { action, params } or null when the text is not a known command. A parameter function
// returning null means the pattern doesn't apply after all, and the next one is tried.
function parseCommand (text) {
  const normalized = normalize(withoutCorrection(text))
  for (const [action, pattern, params = {}] of PATTERNS) {
    if (!pattern.test(normalized)) continue
    // "nie atakuj" must not trigger an attack; only STOP is safe to act on when negated.
    if (action !== ACTIONS.STOP && /\bnie\b/.test(normalized)) return null
    const found = typeof params === 'function' ? params(normalized) : { ...params }
    if (found === null) continue
    return { action, params: found }
  }
  return null
}

const forgetParams = normalized => FORGET.test(normalized) ? { clear: true } : {}
const craftOrNone = normalized => craftParams(normalized) ?? {}
const homeOnly = normalized => homeParams(normalized)

// How the parameters of an action chosen elsewhere (by Basal) are read from the text; an action
// not here takes none.
const PARAMS_OF = {
  [ACTIONS.COLLECT]: collectParams,
  [ACTIONS.GIVE]: giveParams,
  [ACTIONS.CRAFT]: craftOrNone,
  [ACTIONS.RECIPE]: craftOrNone,
  [ACTIONS.SET_SPAWN]: normalized => /\b(tu|tutaj)\b/.test(normalized) ? { here: true } : {},
  [ACTIONS.SET_MINE]: forgetParams,
  [ACTIONS.SET_HOME]: normalized => homeParams(normalized, forgetParams(normalized)),
  [ACTIONS.SET_CHEST]: forgetParams,
  [ACTIONS.GO_HOME]: homeOnly,
  [ACTIONS.LEAD_HOME]: homeOnly,
  [ACTIONS.REPORT_INVENTORY]: inventoryQuestion,
  [ACTIONS.ATTACK_NEAREST]: attackParams,
  [ACTIONS.SHOOT_BOW]: attackParams,
  [ACTIONS.SMELT]: smeltParams,
  [ACTIONS.STORE]: storeParams,
  [ACTIONS.TAKE_FROM_CHEST]: takeParams,
  [ACTIONS.PLAN]: (normalized, text) => planParams(normalized, text) ?? {},
  [ACTIONS.RESUME_PLAN]: planRef,
  [ACTIONS.DROP_PLAN]: planRef
}

// Parameters of an action chosen elsewhere, extracted from the text the same way as the rules do.
// null: the text is not that command after all (collectParams).
function paramsFor (action, text) {
  const read = PARAMS_OF[action]
  return read ? read(normalize(text), text) : {}
}

function isNegated (text) {
  return /\bnie\b/.test(normalize(withoutCorrection(text)))
}

module.exports = { parseCommand, paramsFor, isNegated, isIncomplete, normalize }
