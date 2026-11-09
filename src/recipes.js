// Recipe chains from minecraft-data (bot.registry, pinned to the game version): what to craft, in
// which order, to get an item from what the bot carries — "zrób kilof" with only logs is
// planks → sticks → pickaxe. Pure: the Craft behavior does the clicking.
// minecraft-data lists every variant as its own recipe (12 wooden pickaxes, one per plank type),
// so choosing a recipe is choosing the variant the bot has the ingredients for.

const MAX_DEPTH = 6
const MAX_TRIALS = 2000 // recipe variants tried per plan; the deepest everyday chain needs ~200
const MOST_AT_ONCE = 256 // "as many as it can": the most it looks for

// Better material first, for "zrób kilof" when several pickaxes could be made.
const MATERIALS = ['netherite', 'diamond', 'iron', 'golden', 'copper', 'stone', 'wooden']

// → { steps: [{ name, recipe, times, table }], missing: [{ name, count }], placeTable }
//   steps     in order, dependencies first; times = how many times to craft that recipe
//   missing   raw materials the bot lacks (logs, coal, ingots — smelting isn't crafting)
//   placeTable a crafting table must be put down first (none nearby; one is in the plan or carried)
// inventory: Map(item name → count). wanted: how many items of name.
function planCraft (registry, name, wanted, inventory, { tableNearby = false } = {}) {
  let plan = solve(registry, [[name, wanted]], inventory)
  if (!tableNearby && plan.steps.some(step => step.table)) {
    plan = { ...solve(registry, [['crafting_table', 1], [name, wanted]], inventory), placeTable: true }
  }
  return { placeTable: false, ...plan }
}

// Of several items ("kilof" — any pickaxe), the one to make: the best material the bot can make
// with what it has; when it can make none, the one it lacks least for, the cheaper material first.
// → { name, plan } or null when none of them has a recipe.
function chooseCraft (registry, names, wanted, inventory, options) {
  const candidates = names
    .filter(name => recipesOf(registry, name).length > 0)
    .map(name => {
      const plan = planCraft(registry, name, wanted ?? resultCount(registry, name), inventory, options)
      return { name, plan, lacking: total(plan.missing), rank: materialRank(name) }
    })
  if (candidates.length === 0) return null
  // then the shorter chain: "zrób stół" is a crafting table, not a cartography table
  const steps = c => c.plan.steps.length
  const ready = candidates.filter(c => c.lacking === 0).sort((a, b) => a.rank - b.rank || steps(a) - steps(b))
  if (ready.length > 0) return ready[0]
  return candidates.sort((a, b) => a.lacking - b.lacking || b.rank - a.rank || steps(a) - steps(b))[0]
}

// How many of the item what the bot carries makes ("zrób chleby ze swojej pszenicy"); 0 for none.
function mostCraftable (registry, names, inventory, options) {
  const makes = wanted => chooseCraft(registry, names, wanted, inventory, options)?.plan.missing.length === 0
  let low = 0
  let high = MOST_AT_ONCE
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (makes(middle)) low = middle
    else high = middle - 1
  }
  return low
}

function solve (registry, goals, inventory) {
  const state = { have: new Map(inventory), steps: [], missing: new Map(), trials: 0 }
  for (const [name, count] of goals) need(registry, state, name, count, [])
  return { steps: state.steps, missing: [...state.missing].map(([name, count]) => ({ name, count })) }
}

// Takes count of name from what the bot has, crafts the rest — trying each recipe variant on a
// copy of the state and keeping the one that leaves the least missing.
function need (registry, state, name, count, path) {
  const have = state.have.get(name) ?? 0
  const taken = Math.min(have, count)
  state.have.set(name, have - taken)
  count -= taken
  if (count === 0) return

  const recipes = path.length < MAX_DEPTH && !path.includes(name) ? recipesOf(registry, name) : []
  if (recipes.length === 0 || state.trials > MAX_TRIALS) {
    state.missing.set(name, (state.missing.get(name) ?? 0) + count)
    return
  }
  const missingBefore = total(state.missing)
  let best = null
  for (const recipe of recipes) {
    const trial = copy(state)
    craft(registry, trial, name, count, recipe, path)
    state.trials = trial.trials
    const missing = total(trial.missing)
    if (!best || missing < best.missing) best = { trial, missing }
    if (missing === missingBefore) break // nothing more missing: no variant can do better
  }
  // An ingredient whose every recipe leaves more missing than the ingredient itself is just missing:
  // white wool for a bed came out as "kość, czarna wełna" (dyeing black wool) instead of "biała
  // wełna (3)" (Nov 4), and the planner was sent after bones. The item asked for always gets a recipe.
  if (path.length > 0 && best.missing > missingBefore + count) {
    state.missing.set(name, (state.missing.get(name) ?? 0) + count)
    return
  }
  Object.assign(state, best.trial, { trials: state.trials })
}

function craft (registry, state, name, count, recipe, path) {
  state.trials++
  const times = Math.ceil(count / recipe.result.count)
  for (const [ingredient, perCraft] of ingredients(registry, recipe)) {
    need(registry, state, ingredient, perCraft * times, [...path, name])
  }
  state.steps.push({ name, recipe, times, table: needsTable(recipe) })
  const extra = times * recipe.result.count - count // 4 sticks made, 2 used: 2 left for later steps
  if (extra > 0) state.have.set(name, (state.have.get(name) ?? 0) + extra)
}

function copy (state) {
  return { have: new Map(state.have), steps: [...state.steps], missing: new Map(state.missing), trials: state.trials }
}

// Recipes for an item, without "uncrafting": an iron ingot from an iron block or from nuggets
// (both are made of ingots) would send the bot looking for blocks instead of saying it lacks ingots.
const cache = new WeakMap()
function recipesOf (registry, name) {
  if (!cache.has(registry)) cache.set(registry, new Map())
  const known = cache.get(registry)
  if (!known.has(name)) {
    const item = registry.itemsByName[name]
    const recipes = (item && registry.recipes[item.id]) || []
    const made = recipes.filter(recipe => ![...ingredients(registry, recipe).keys()].some(ingredient => madeFrom(registry, ingredient, item.id)))
    const recolor = recipe => [...ingredients(registry, recipe).keys()].some(ingredient => recolors(ingredient, name))
    // dyeing is kept where it is the only way: red wool is white wool and red dye
    known.set(name, made.some(recipe => !recolor(recipe)) ? made.filter(recipe => !recolor(recipe)) : made)
  }
  return known.get(name)
}

// What one craft of an item takes, for "jak zrobić…?": { parts: [{ names, count }], makes, table },
// or null without a recipe. The other recipes of the same shape give each slot its alternatives:
// any wooden slab for a composter, coal or charcoal for a torch.
function recipeParts (registry, name) {
  const recipes = recipesOf(registry, name)
  if (recipes.length === 0) return null
  const slots = recipe => recipe.inShape ? recipe.inShape.flat() : recipe.ingredients
  const filled = id => id !== null && id !== undefined
  const shape = slots(recipes[0])
  const alike = recipes.filter(recipe => slots(recipe).length === shape.length &&
    slots(recipe).every((id, i) => filled(id) === filled(shape[i])))
  const parts = new Map() // the slot's alternatives → { names, count }
  shape.forEach((id, i) => {
    if (!filled(id)) return
    const names = [...new Set(alike.map(recipe => registry.items[slots(recipe)[i]].name))]
    const key = names.join(',')
    if (!parts.has(key)) parts.set(key, { names, count: 0 })
    parts.get(key).count++
  })
  return { parts: [...parts.values()], makes: recipes[0].result.count, table: needsTable(recipes[0]) }
}

// Dyeing one colour of a thing into another (a black bed and lime dye → a lime bed): "zrób łóżko"
// chose that and asked for a black bed and dye (Nov 4). A bed is made of wool and planks, so for
// things with a recipe of their own dyeing is left out (recipesOf).
const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black']
const COLORED = new RegExp(`^(${COLORS.join('|')})_(.+)$`)

function recolors (ingredient, name) {
  const [from, to] = [ingredient.match(COLORED), name.match(COLORED)]
  return Boolean(from && to && from[2] === to[2] && from[1] !== to[1])
}

function madeFrom (registry, name, itemId) {
  const recipes = registry.recipes[registry.itemsByName[name].id] ?? []
  return recipes.some(recipe => ids(recipe).includes(itemId))
}

// Map(ingredient name → count per craft)
function ingredients (registry, recipe) {
  const counts = new Map()
  for (const id of ids(recipe)) {
    const name = registry.items[id].name
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return counts
}

function ids (recipe) {
  return (recipe.inShape ? recipe.inShape.flat() : recipe.ingredients).filter(id => id !== null && id !== undefined)
}

// The inventory's grid is 2×2; anything bigger needs a crafting table (as prismarine-recipe decides).
function needsTable (recipe) {
  if (recipe.inShape) return recipe.inShape.length > 2 || recipe.inShape.some(row => row.length > 2)
  return recipe.ingredients.length > 4
}

// How many items one craft makes ("zrób pochodnie" — one craft, 4 torches).
function resultCount (registry, name) {
  return recipesOf(registry, name)[0]?.result.count ?? 1
}

function materialRank (name) {
  const i = MATERIALS.findIndex(material => name.startsWith(`${material}_`))
  return i === -1 ? MATERIALS.length : i
}

function total (missing) {
  let sum = 0
  for (const entry of missing.values ? missing.values() : missing) sum += typeof entry === 'number' ? entry : entry.count
  return sum
}

// What the bot carries, as planCraft wants it.
function inventoryCounts (items) {
  const counts = new Map()
  for (const item of items) counts.set(item.name, (counts.get(item.name) ?? 0) + item.count)
  return counts
}

module.exports = { planCraft, chooseCraft, mostCraftable, inventoryCounts, resultCount, recipesOf, recipeParts }
