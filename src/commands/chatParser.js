const { ACTIONS } = require('../actions')
const { parseResource } = require('../resources')

// Polish keywords, matched on normalized text (lowercase, no diacritics), with optional parameters
// (an object, or a function of the normalized text). Order matters: more specific phrases first
// ("chodz tu" before "chodz").
const PATTERNS = [
  [ACTIONS.STOP, /\b(stoj|stop|przestan|zatrzymaj sie)\b/],
  // before COLLECT ("zbierz swoje rzeczy") and COME_HERE ("wróć po rzeczy")
  // "swoje rzeczy" alone isn't enough: "daj mi wszystkie swoje rzeczy" is GIVE
  [ACTIONS.RECOVER_ITEMS, /\b(po (swoje |moje )?rzeczy|(zbierz|podnies|wez)\w* (swoje|moje) rzeczy|odzyskaj\w*)\b/],
  [ACTIONS.COLLECT, /\b(zbierz|zbieraj|wykop|kop|nakop|wydobadz|zetnij|scinaj|narab|przynies|znajdz)\b/, parseResource],
  [ACTIONS.GIVE, /\b(daj|oddaj)\b/, giveParams],
  [ACTIONS.STATUS, /\b(co (teraz )?robisz|co porabiasz|czym sie (teraz )?zajmujesz)\b/],
  [ACTIONS.EQUIP_BEST, /\b(zaloz|ubierz sie|uzbroj sie|wyekwipuj sie)\b/],
  [ACTIONS.REPORT_INVENTORY, /\bile\b.*\b(masz|jest|mamy)\b|\bmasz\b.*\bile\b/, inventoryQuestion], // "ile masz żelaza?"
  [ACTIONS.REPORT_INVENTORY, /\b(masz|jakie|pokaz)\b.*\b(rud\w*|cenn\w*|diament\w*|sztab\w*|jedzeni\w*|zarci\w*|inne|innych)\b/, inventoryQuestion],
  [ACTIONS.REPORT_INVENTORY, /\b(co masz|pokaz (mi )?(co masz|ekwipunek|plecak)|ekwipunek|inwentarz)\b/],
  [ACTIONS.SET_SPAWN, /\bustaw (sobie )?(spawn|respawn) (tu|tutaj)\b/, { here: true }],
  [ACTIONS.SET_SPAWN, /\b(ustaw (sobie )?(spawn|respawn)|spawn na lozku)\b/],
  [ACTIONS.SLEEP, /\b(idz spac|spij|spac)\b/],
  [ACTIONS.PICK_UP, /\b(wez|podnies|zabierz|lap)\b/],
  [ACTIONS.COME_HERE, /\b(do mnie|chodz tu|chodz tutaj|wracaj|wroc)\b/],
  [ACTIONS.DEFEND_PLAYER, /\b(bron mnie|pilnuj mnie|ochraniaj mnie)\b/],
  [ACTIONS.FOLLOW, /\b(chodz|za mna)\b/],
  [ACTIONS.STAY, /\b(zostan|czekaj)\b/],
  [ACTIONS.FLEE, /\b(uciekaj)\b/],
  [ACTIONS.ATTACK_NEAREST, /\b(atakuj|zaatakuj|zabij|bij)\b/]
]

// Which part of the inventory a question asks about: "jakie masz rudy?", "masz jedzenie?",
// "jakie masz inne przedmioty?"; no category means everything ("co masz?"). "Ile masz żelaza?"
// asks how much of one resource.
function inventoryQuestion (normalized) {
  const { resource } = parseResource(normalized)
  if (resource && /\bile\b/.test(normalized)) return { resource }
  if (/\b(rud\w*|cenn\w*|diament\w*|sztab\w*)\b/.test(normalized)) return { category: 'valuable' }
  if (/\b(jedzeni\w*|zarci\w*)\b/.test(normalized)) return { category: 'food' }
  if (/\b(inne|innych)\b/.test(normalized)) return { category: 'other' }
  return {}
}

// "daj mi żelazo" names a resource, "daj mi wszystko" / "oddaj swoje rzeczy" asks for everything;
// a bare "daj mi" (often cut off by the speech segmenter) is neither — see isIncomplete.
function giveParams (normalized) {
  const { resource } = parseResource(normalized)
  return /\b(wszystk\w*|cal\w*|rzeczy)\b/.test(normalized) ? { resource, all: true } : { resource }
}

// A command that can't run yet: what to collect or to give is missing ("zbierz szesnaście…",
// "daj mi…"). The rest often comes in the next utterance (src/commands/fragments.js).
function isIncomplete ({ action, params = {} }) {
  if (action === ACTIONS.COLLECT) return !params.resource
  if (action === ACTIONS.GIVE) return !params.resource && !params.all
  return false
}

function normalize (text) {
  return text
    .replace(/(\d)[,.](\d)/g, '$1$2') // Whisper wrote "64" as "6,4"; nobody gives the bot decimals
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// "Nie, przyjdź do mnie." — a "nie" said on its own, before a pause, takes back what was said
// before; it doesn't negate the command that follows (that is "nie atakuj", with no pause).
function withoutCorrection (text) {
  return text.replace(/^\s*(nie\s*[,.!;:–—-]+\s*)+/i, '')
}

// Returns { action, params } or null when the text is not a known command.
function parseCommand (text) {
  const normalized = normalize(withoutCorrection(text))
  for (const [action, pattern, params = {}] of PATTERNS) {
    if (!pattern.test(normalized)) continue
    // "nie atakuj" must not trigger an attack; only STOP is safe to act on when negated.
    if (action !== ACTIONS.STOP && /\bnie\b/.test(normalized)) return null
    return { action, params: typeof params === 'function' ? params(normalized) : { ...params } }
  }
  return null
}

// Parameters of an action chosen elsewhere (by Basal), extracted from the text the same way.
function paramsFor (action, text) {
  const normalized = normalize(text)
  switch (action) {
    case ACTIONS.COLLECT: return parseResource(normalized)
    case ACTIONS.GIVE: return giveParams(normalized)
    case ACTIONS.SET_SPAWN: return /\b(tu|tutaj)\b/.test(normalized) ? { here: true } : {}
    case ACTIONS.REPORT_INVENTORY: return inventoryQuestion(normalized)
    default: return {}
  }
}

function isNegated (text) {
  return /\bnie\b/.test(normalize(withoutCorrection(text)))
}

module.exports = { parseCommand, paramsFor, isNegated, isIncomplete, normalize }
