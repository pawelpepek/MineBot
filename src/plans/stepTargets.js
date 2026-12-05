const { ACTIONS } = require('../actions')
const { RESOURCES } = require('../world/resources')
const { countOf } = require('./conditions')

const COLLECT_ITEMS_DEFAULT = 16

// What a plan's step is for, by its action: when it is done (a condition on what the bot carries,
// src/plans/conditions.js), how much it still has to get, and whether it needs doing at all. Code
// decides "done", not the model (doc/agent.md). A new action a plan may use and whose result can be
// counted gets its line in each of these. items: [{ name, count }], the inventory and worn things.

// When a step is done, from what it gathers or makes, counted from now: "zetnij 6 drewna" — six
// logs more than the bot has as it starts; "zrób łuk" — one bow more; "przetop żelazo" — an ingot
// more. null: done once its task has run (going home, giving, equipping, hunting).
function untilFor ({ action, params }, items, registry) {
  const more = (entry, n) => ({ anyOf: [{ ...entry, count: countOf(entry, items, registry) + n }] })
  if (action === ACTIONS.COLLECT && params.resource) return more({ resource: params.resource }, params.count ?? RESOURCES[params.resource].defaultCount)
  if (action === ACTIONS.COLLECT && params.items) return more({ items: params.items }, params.count ?? COLLECT_ITEMS_DEFAULT)
  if (action === ACTIONS.CRAFT && params.items) return more({ items: params.items }, params.count ?? 1)
  if (action === ACTIONS.TAKE_FROM_CHEST) return more(params.items ? { items: params.items } : { resource: params.resource }, params.count ?? 1)
  if (action === ACTIONS.SMELT && params.metal) return more({ items: [`${params.metal}_ingot`] }, 1)
  if (action === ACTIONS.SMELT && params.charcoal) return more({ items: ['charcoal'] }, 1)
  return null
}

// The part of the step's condition its command works towards, when the command takes a count
// (Collect gathers `count` more, Craft makes `count`): the step then asks only for what is still
// missing. null: the command runs as written.
function targetOf ({ action, params, until }) {
  const [entry] = until?.anyOf ?? []
  if (!entry) return null
  if (action === ACTIONS.COLLECT && (params.resource ? entry.resource === params.resource : sameItems(entry.items, params.items))) return entry
  if (action === ACTIONS.CRAFT && sameItems(entry.items, params.items)) return entry
  if (action === ACTIONS.TAKE_FROM_CHEST && params.count != null) return entry // no number: as much as there is
  return null
}

// A craft of one thing (no count) the bot already carries or wears: "zrób drewniany kilof" with one
// in the inventory — the model planned what the bot has (in trials it did).
function alreadyHas ({ action, params }, items, registry) {
  return action === ACTIONS.CRAFT && Boolean(params.items) && params.count == null && !params.all &&
    countOf({ items: params.items }, items, registry) > 0
}

// "zrób piec" or "zrób stół rzemieślniczy" with one in the home nearby (home: what was seen in it,
// src/memory/homeContents.js) — nothing to make.
function standsAtHome ({ action, params }, home) {
  if (action !== ACTIONS.CRAFT || !params.items || params.count != null || !home) return false
  return (params.items.includes('furnace') && home.furnaces.length > 0) ||
    (params.items.includes('crafting_table') && home.tables.length > 0)
}

function sameItems (a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((name, i) => name === b[i])
}

module.exports = { untilFor, targetOf, alreadyHas, standsAtHome }
