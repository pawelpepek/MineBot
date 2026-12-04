// Corrections to the block data minecraft-data gives for the pinned version.

// In 1.21.11's data, ores, metal and copper blocks, obsidian and a few more have the material
// "incorrect_for_wooden_tool" (the game's tag for which tiers can't harvest them) instead of
// "mineable/pickaxe". prismarine-block takes tool speeds from the material, so the bot dug them at
// bare-hand speed whatever pickaxe it held: deepslate iron ore took 6.75 s instead of 1.7 s with
// a stone pickaxe (0.9 s with diamond), and mineflayer-tool saw no reason to pick the better
// pickaxe. In game it stood at a wall of iron ore for half a minute. Blocks that only pickaxes
// harvest get the pickaxe material back. Returns how many it changed.
function fixPickaxeMaterials (registry) {
  if (!registry.materials['mineable/pickaxe']) return 0
  let fixed = 0
  for (const block of registry.blocksArray) {
    if (!block.material?.startsWith('incorrect_for_')) continue
    const tools = Object.keys(block.harvestTools ?? {}).map(id => registry.items[id]?.name)
    if (tools.length === 0 || !tools.every(name => name?.endsWith('_pickaxe'))) continue
    block.material = 'mineable/pickaxe'
    fixed++
  }
  return fixed
}

module.exports = { fixPickaxeMaterials }
