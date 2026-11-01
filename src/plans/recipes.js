const { ACTIONS } = require('../actions')

// Hand-written plans (doc/agent.md, build order step 1: the executor without the LLM). Each step
// is one command the bot already has and a done condition (src/plans/conditions.js). A step whose
// condition already holds is skipped when its turn comes: with a stone pickaxe in the inventory,
// "zrób żelazny kilof" starts at the iron. For COLLECT and CRAFT the count asked for is what's
// still missing for the step's condition, not the whole of it (src/plans/planRunner.js).

const PICKAXES = ['wooden_pickaxe', 'stone_pickaxe', 'copper_pickaxe', 'golden_pickaxe', 'iron_pickaxe', 'diamond_pickaxe', 'netherite_pickaxe']
// what mines iron ore (copper is between stone and iron)
const STONE_OR_BETTER = ['stone_pickaxe', 'copper_pickaxe', 'iron_pickaxe', 'diamond_pickaxe', 'netherite_pickaxe']
const ARMOR = [
  ['iron_helmet', 'żelazny hełm'],
  ['iron_chestplate', 'żelazny napierśnik'],
  ['iron_leggings', 'żelazne nogawice'],
  ['iron_boots', 'żelazne buty']
]

const anyOf = (...entries) => ({ anyOf: entries })
// two sticks, or what makes them
const STICKS_OR_WOOD = anyOf({ items: ['stick'], count: 2 }, { suffix: '_planks', count: 2 }, { resource: 'wood', count: 1 })

// Wood, a wooden pickaxe, cobblestone and a stone pickaxe — what mining iron needs. `enough`:
// entries that make these steps unnecessary (the goal's own result, or the iron already mined).
function stonePickaxeSteps ({ logs, enough = [], woodEnough = enough }) {
  return [
    {
      goal: `zetnij ${logs} drewna`,
      action: ACTIONS.COLLECT,
      params: { resource: 'wood' },
      until: anyOf(...woodEnough, { resource: 'wood', count: logs }, { suffix: '_planks', count: logs * 4 })
    },
    {
      goal: 'zrób drewniany kilof',
      action: ACTIONS.CRAFT,
      params: { items: ['wooden_pickaxe'], label: 'drewniany kilof' },
      until: anyOf(...enough, { items: PICKAXES, count: 1 })
    },
    {
      goal: 'wykop 3 kamienia',
      action: ACTIONS.COLLECT,
      params: { resource: 'stone' },
      until: anyOf(...enough, { items: STONE_OR_BETTER, count: 1 }, { resource: 'stone', count: 3 })
    },
    {
      goal: 'zrób kamienny kilof',
      action: ACTIONS.CRAFT,
      params: { items: ['stone_pickaxe'], label: 'kamienny kilof' },
      until: anyOf(...enough, { items: STONE_OR_BETTER, count: 1 })
    }
  ]
}

// Iron: mined, 8 cobblestone for a furnace (Smelt makes one when none is within 32 blocks), smelted.
function ironSteps (ingots, enough = []) {
  return [
    {
      goal: `wykop ${ingots} żelaza`,
      action: ACTIONS.COLLECT,
      params: { resource: 'iron' },
      until: anyOf(...enough, { resource: 'iron', count: ingots })
    },
    {
      goal: 'wykop kamień na piec',
      action: ACTIONS.COLLECT,
      params: { resource: 'stone' },
      until: anyOf(...enough, { items: ['iron_ingot'], count: ingots }, { items: ['furnace'], count: 1 }, { resource: 'stone', count: 8 })
    },
    {
      goal: 'przetop żelazo',
      action: ACTIONS.SMELT,
      params: { metal: 'iron', label: 'żelaza' },
      until: anyOf(...enough, { items: ['iron_ingot'], count: ingots })
    }
  ]
}

const RECIPES = {
  stone_pickaxe: {
    name: 'kamienny kilof',
    words: /\bkamienn\w* kilof\w*\b|\bkilof\w* z kamienia\b/,
    steps: stonePickaxeSteps({ logs: 3 })
  },
  iron_pickaxe: {
    name: 'żelazny kilof',
    words: /\bzelazn\w* kilof\w*\b|\bkilof\w* z zelaza\b/,
    steps: [
      // with the iron mined, wood is still needed for two sticks
      ...stonePickaxeSteps({
        logs: 6,
        enough: [{ items: ['iron_pickaxe'], count: 1 }, { resource: 'iron', count: 3 }],
        woodEnough: [{ items: ['iron_pickaxe'], count: 1 }, { allOf: [{ resource: 'iron', count: 3 }, STICKS_OR_WOOD] }]
      }),
      ...ironSteps(3, [{ items: ['iron_pickaxe'], count: 1 }]),
      {
        goal: 'zrób żelazny kilof',
        action: ACTIONS.CRAFT,
        params: { items: ['iron_pickaxe'], label: 'żelazny kilof' },
        until: anyOf({ items: ['iron_pickaxe'], count: 1 })
      }
    ]
  },
  iron_armor: {
    name: 'żelazna zbroja',
    words: /\bzelazn\w* zbro[ij]\w*\b|\bzbro[ij]\w* z zelaza\b/, // "zbroja", "zbroi"
    steps: [
      ...stonePickaxeSteps({ logs: 3, enough: [{ resource: 'iron', count: 24 }] }),
      {
        goal: 'wykop 4 węgla na opał',
        action: ACTIONS.COLLECT,
        params: { resource: 'coal' },
        until: anyOf({ items: ['iron_ingot'], count: 24 }, { resource: 'coal', count: 4 })
      },
      ...ironSteps(24),
      ...ARMOR.map(([name, label]) => ({
        goal: `zrób ${label}`,
        action: ACTIONS.CRAFT,
        params: { items: [name], label },
        until: anyOf({ items: [name], count: 1 })
      })),
      { goal: 'załóż zbroję', action: ACTIONS.EQUIP_BEST, params: {}, until: null }
    ]
  }
}

// Which recipe a command names: "zrób żelazny kilof" → 'iron_pickaxe'. normalized: see normalize().
function parseRecipe (normalized) {
  return Object.keys(RECIPES).find(key => RECIPES[key].words.test(normalized)) ?? null
}

// A new plan from a recipe; steps are copied, so the plan's statuses are its own.
function createPlan (key, id, now = new Date()) {
  const recipe = RECIPES[key]
  return {
    id,
    recipe: key,
    name: recipe.name,
    status: 'active',
    reminded: false,
    created: now.toISOString(),
    steps: recipe.steps.map(step => ({ ...structuredClone(step), status: 'pending', attempts: 0 }))
  }
}

module.exports = { RECIPES, parseRecipe, createPlan, PICKAXES, STONE_OR_BETTER }
