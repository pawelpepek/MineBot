const { DEFAULT_COUNT } = require('../behaviors/huntForDrops')
const { ACTIONS } = require('../actions')
const { KINDS } = require('./selector')
const { RESOURCES, oreGroup } = require('../world/resources')
const { isHuntable, MOBS } = require('../world/mobs')
const { polishPlural } = require('../items/inventory')

// Polish names of the mobs the bot knows, by entity, in the nominative ("Walczę z potworem: szkielet.");
// any other goes by its game name.
const MOB_NAMES = Object.fromEntries(Object.values(MOBS).flatMap(mob => mob.entities.map(entity => [entity, mob.label])))

// Ores in the nominative, for a list ("węgiel 8 z 8, żelazo 0 z 16")
const SHARE_NAMES = { coal: 'węgiel', iron: 'żelazo', copper: 'miedź', gold: 'złoto' }

function mobName (entity) {
  return MOB_NAMES[entity.name] ?? entity.name.replace(/_/g, ' ')
}

// The answer to "co robisz?": what the bot is busy with now, and the task it gets back to after
// a fight or a meal. state: {
//   kind,     // what selectBehavior picked: FLEE, BLOCK, EAT, DEFEND, WAIT, TASK, or the base mode; null when idle
//   task,     // the task being worked on (kind TASK)
//   target,   // the mob it fights or flees from
//   pending,  // head of the task queue
//   base,     // FOLLOW or STAY
//   sleeping
// }
function describeActivity ({ kind = null, task = null, target = null, pending = null, base, sleeping = false }) {
  if (sleeping) return 'Śpię.'
  const now = describeKind(kind, task, target) ?? (base === ACTIONS.STAY ? 'Czekam tutaj.' : 'Idę za tobą.')
  if (!pending || pending === task) return now
  const later = describeTask(pending, null)
  return `${now} Potem dalej: ${later[0].toLowerCase()}${later.slice(1)}`
}

function describeKind (kind, task, target) {
  switch (kind) {
    case KINDS.FLEE: return target ? `Uciekam, bo ${mobName(target)} jest za blisko.` : 'Uciekam.'
    case KINDS.BLOCK: return 'Zasłaniam się tarczą przed creeperem.'
    case KINDS.WAIT: return 'Czekam, aż creeper zejdzie mi z drogi.'
    case KINDS.EAT: return 'Jem.'
    case KINDS.ESCAPE: return 'Utknąłem, próbuję się wydostać.'
    case KINDS.DEFEND: return target ? `Walczę z potworem: ${mobName(target)}.` : 'Walczę.'
    case KINDS.TASK: return describeTask(task, target)
    default: return null
  }
}

function describeTask (task, target) {
  const { params = {} } = task
  switch (task.action) {
    case ACTIONS.COLLECT: {
      if (params.food) return target ? `Poluję na jedzenie: ${mobName(target)}.` : 'Szukam jedzenia.'
      if (task.shares) { // ores dug in shares ("obsługuj hutę"): each one, so 8 of 40 isn't a mystery
        const each = task.shares.map(({ key, got, count }) => `${SHARE_NAMES[key] ?? key} ${got} z ${count}`)
        return `Szukam ${params.label ?? 'rud'}: ${each.join(', ')}.`
      }
      if (params.items?.includes('leather')) return `Szukam krów i koni, mam ${task.progress ?? 0} z ${params.count ?? DEFAULT_COUNT} skóry.`
      const resource = RESOURCES[params.resource] ?? (params.ores ? { ...oreGroup(params.ores), label: params.label ?? oreGroup(params.ores).label, defaultCount: 8 } : null)
      if (!resource) return 'Zbieram surowce.'
      const goal = params.count ?? resource.defaultCount
      const have = task.progress ?? 0
      if (task.preparing) return `Szukam ${resource.label}, potrzebuję ${goal}. Najpierw robię pochodnie.`
      return have > 0 ? `Szukam ${resource.label}, mam już ${have} z ${goal}.` : `Szukam ${resource.label}, potrzebuję ${goal}.`
    }
    case ACTIONS.HARVEST: {
      const harvested = task.harvest?.harvested ?? 0
      return harvested > 0
        ? `Zbieram plony, zebrałem już ${harvested} ${polishPlural(harvested, ['roślinę', 'rośliny', 'roślin'])}.`
        : 'Zbieram plony z grządek.'
    }
    case ACTIONS.COME_HERE: return 'Idę do ciebie.'
    case ACTIONS.ATTACK_NEAREST:
      if (!target) return 'Walczę.'
      return isHuntable(target) ? `Poluję: ${mobName(target)}.` : `Walczę z potworem: ${mobName(target)}.`
    case ACTIONS.FLEE: return 'Uciekam.'
    case ACTIONS.PICK_UP: return 'Podnoszę przedmiot.'
    case ACTIONS.GIVE: return 'Niosę ci rzeczy.'
    case ACTIONS.CRAFT: return params.label ? `Robię: ${params.label}.` : 'Robię przedmiot.'
    case ACTIONS.SMELT: return 'Przetapiam w piecu.'
    case ACTIONS.STORE: return 'Odkładam rzeczy do skrzyni.'
    case ACTIONS.TAKE_FROM_CHEST: return 'Biorę rzeczy ze skrzyni.'
    case ACTIONS.SURVEY_HOME: return 'Sprawdzam, co jest w domu.'
    case ACTIONS.GO_TO: return 'Idę tam, gdzie pokazałeś.'
    case ACTIONS.SHOOT_BOW: return target ? `Strzelam z łuku: ${mobName(target)}.` : 'Strzelam z łuku.'
    case ACTIONS.SET_CHEST: return 'Zapamiętuję skrzynię.'
    case ACTIONS.SET_SMELTER: return 'Zapamiętuję skrzynię huty.'
    case ACTIONS.SERVE_SMELTER: return params.waitMs ? 'Pilnuję huty, zaraz do niej zajrzę.' : 'Zanoszę rudy i węgiel do huty.'
    case ACTIONS.SET_ANVIL: return 'Zapamiętuję kowadło.'
    case ACTIONS.REPAIR_PICKAXE: return 'Naprawiam kilof na kowadle.'
    case ACTIONS.RECOVER_ITEMS: return 'Wracam po swoje rzeczy.'
    case ACTIONS.LOOT_CHESTS: {
      if (task.loot?.returning) return 'Wracam z wyprawy po skarby.'
      const chests = task.loot?.chests ?? 0
      return chests > 0
        ? `Szukam skrzyń ze skarbami, przeszukałem już ${chests} ${polishPlural(chests, ['skrzynię', 'skrzynie', 'skrzyń'])}.`
        : 'Szukam skrzyń ze skarbami.'
    }
    case ACTIONS.EQUIP_BEST: return 'Zakładam zbroję.'
    case ACTIONS.REPORT_INVENTORY: return 'Sprawdzam, co mam.'
    case ACTIONS.SET_SPAWN: return 'Idę ustawić spawn.'
    case ACTIONS.SET_MINE: return 'Zapamiętuję kopalnię.'
    case ACTIONS.SET_HOME: return `Zapamiętuję dom${params.home > 1 ? ` ${params.home}` : ''}.`
    case ACTIONS.GO_HOME: return `Idę do domu${params.home > 1 ? ` ${params.home}` : ''}.`
    case ACTIONS.LEAD_HOME: return `Prowadzę cię do domu${params.home > 1 ? ` ${params.home}` : ''}.`
    case ACTIONS.SLEEP: return 'Idę spać.'
    default: return 'Wykonuję polecenie.'
  }
}

module.exports = { describeActivity, mobName }
