---
name: mineflayer
description: Mineflayer (Node.js Minecraft Java bot library) reference for this project — bot setup, world/entity/inventory API, pathfinder goals, pvp combat, block collection, and companion-bot patterns (follow, defend, collect, stop). Use when writing or debugging any bot code that touches mineflayer, mineflayer-pathfinder, mineflayer-pvp or mineflayer-collectblock.
---

# Mineflayer

Reference for building the MineBot companion. Versions in this repo: `mineflayer` 4.39.0 (tested up to MC 1.21.11 / 26.1), `mineflayer-pathfinder` 2.4.5, `mineflayer-pvp` 1.3.2. CommonJS (`require`).

## Where to look

| Need | File |
|---|---|
| Full bot API (properties, events, methods, classes) | [references/api.md](references/api.md) — large; `Grep` for `#### bot.<name>` or `#### "<event>"` instead of reading it whole |
| Pathfinder: goals, `Movements` options, events | [references/pathfinder.md](references/pathfinder.md) |
| Connection/auth errors, chat parsing, common errors | [references/faq.md](references/faq.md) |
| Working example code | [examples/](examples/) — index below |

Docs are a snapshot of 4.39.0. If behavior disagrees with the docs, trust `node_modules/mineflayer/index.d.ts` and the plugin `.d.ts` files.

## Setup and lifecycle

```js
const mineflayer = require('mineflayer')
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder')
const pvp = require('mineflayer-pvp').plugin

const bot = mineflayer.createBot({
  host: '192.168.x.x',   // LAN server
  port: 25565,
  username: 'MineBot',   // offline mode: no password, server has online-mode=false
  // version: '1.21.8',  // omit to auto-detect
})

bot.loadPlugin(pathfinder)
bot.loadPlugin(pvp)

bot.once('spawn', () => {
  bot.pathfinder.setMovements(new Movements(bot))
  // safe to read bot.entity, bot.players, world, inventory from here on
})

bot.on('kicked', reason => console.log('kicked', reason))
bot.on('error', err => console.log(err))
bot.on('end', reason => { /* reconnect: see examples/reconnector.js */ })
```

- Touch `bot.entity`, `bot.players[x].entity`, the world or inventory only after `spawn` — before that they are `undefined`.
- Most actions return Promises (`dig`, `equip`, `craft`, `pathfinder.goto`, `collectBlock.collect`, `pvp.attack`). `await` them and catch errors; a rejected promise is often just "interrupted".
- `bot.chat(text)` sends chat (and commands like `/time set day`). Max 256 chars.
- `bot.on('chat', (username, message) => …)` — ignore `username === bot.username`.

## Core API cheat sheet

**State** — `bot.health` (0–20), `bot.food` (0–20), `bot.entity.position` (Vec3), `bot.players[name].entity` (undefined when out of view range), `bot.entities`, `bot.time.isDay`, `bot.game.dimension`, `bot.registry` (minecraft-data for the server version).

**Finding things**
- `bot.nearestEntity(e => …)` — e.g. hostile mobs: `e.type === 'hostile'` (older code and `examples/guard.js` use `'mob'`, which no longer matches hostiles in current minecraft-data). Players: `e.type === 'player'`. Use `e.name` (`'zombie'`) and `e.position.distanceTo(bot.entity.position)`.
- `bot.findBlock({ matching, maxDistance })` → `Block | null`; `bot.findBlocks({ matching, maxDistance, count })` → array of **Vec3 positions** (closest first), convert with `bot.blockAt(pos)`. `matching` is an id, array of ids, or a predicate. `maxDistance` defaults to 16.
- Ids by name: `bot.registry.blocksByName.oak_log.id`, `bot.registry.itemsByName.bread.id`.
- All log types: `Object.values(bot.registry.blocksByName).filter(b => b.name.endsWith('_log')).map(b => b.id)`.

**Acting**
- `bot.lookAt(vec3)`, `bot.setControlState('jump', true)`, `bot.clearControlStates()`.
- `bot.attack(entity)` — single hit; for sustained combat use `bot.pvp`.
- `bot.dig(block)` / `bot.stopDigging()`; `bot.canDigBlock(block)`.
- `bot.placeBlock(referenceBlock, faceVec3)` — places against a face of an existing block.
- `bot.equip(item, 'hand' | 'head' | 'torso' | 'legs' | 'feet' | 'off-hand')`, `bot.consume()` (eat held item), `bot.toss(itemId, null, count)`.
- `bot.inventory.items()` → Item[] (`item.name`, `item.count`); count a type with `.filter(i => i.name === 'oak_log').reduce((n, i) => n + i.count, 0)`.
- Crafting: `bot.recipesFor(itemId, null, 1, craftingTableBlock | null)` then `bot.craft(recipe, count, table)`.
- Containers: `const c = await bot.openContainer(block)`, `c.deposit(id, null, count)`, `c.withdraw(…)`, `c.close()`. See `examples/chest.js`.
- `bot.waitForTicks(n)` — 20 ticks = 1 s.

**Useful events** — `spawn`, `death`, `health` (health/food changed), `entityHurt` (check `entity === bot.entity` or the player), `entitySpawn`, `entityGone`, `playerJoined`/`playerLeft`, `physicsTick` (every tick — keep handlers cheap), `goal_reached` (pathfinder), `stoppedAttacking` (pvp).

## Plugins

**mineflayer-pathfinder** — see [references/pathfinder.md](references/pathfinder.md).
- `bot.pathfinder.setGoal(goal, dynamic)` — fire-and-forget; `dynamic = true` re-plans as the target moves.
- `await bot.pathfinder.goto(goal)` — resolves on arrival, rejects if no path or the goal is replaced.
- `bot.pathfinder.setGoal(null)` or `bot.pathfinder.stop()` — stop.
- Goals: `GoalFollow(entity, range)`, `GoalNear(x, y, z, range)`, `GoalBlock`, `GoalGetToBlock` (adjacent — chests), `GoalXZ`, `GoalLookAtBlock`, `GoalInvert(goal)` (flee), `GoalCompositeAny([...])`.
- `Movements` knobs: `canDig`, `allow1by1towers`, `allowParkour`, `allowSprinting`, `blocksCantBreak`, `scafoldingBlocks`. A companion should usually set `canDig = false` so it doesn't tunnel through the player's base.

**mineflayer-pvp** (`bot.pvp`) — `attack(entity)`, `stop()`, `forceStop()`, `target`; options `attackRange`, `followRange`, `viewDistance`. Emits `stoppedAttacking`. Uses pathfinder to chase. Not actively maintained.

**mineflayer-collectblock** (not installed yet: `npm install mineflayer-collectblock`) — `bot.loadPlugin(require('mineflayer-collectblock').plugin)`, then `await bot.collectBlock.collect(blockOrBlocks)`: walks there, picks the right tool, digs, and picks up drops. Needs pathfinder. See `examples/collectblock.js`.

Other plugins worth knowing (from the mineflayer README): `mineflayer-auto-eat`, `mineflayer-tool` (best tool/weapon), `mineflayer-armor-manager`, `mineflayer-statemachine`, `prismarine-viewer` (web view of what the bot sees — great for debugging).

## Companion patterns

Follow the player (dynamic goal):
```js
function follow (username) {
  const target = bot.players[username]?.entity
  if (!target) return bot.chat('Nie widzę cię.')
  bot.pathfinder.setGoal(new goals.GoalFollow(target, 2), true)
}
```

Defend the player — check nearby hostiles on a timer rather than every tick:
```js
setInterval(() => {
  if (bot.pvp.target) return
  const owner = bot.players[OWNER]?.entity
  if (!owner) return
  const enemy = bot.nearestEntity(e =>
    e.type === 'hostile' && e.position.distanceTo(owner.position) < 10)
  if (enemy) bot.pvp.attack(enemy)
}, 250)

bot.on('stoppedAttacking', () => resumeCurrentTask())
```

Stop everything (must work instantly, no model call):
```js
function stopAll () {
  bot.pvp.forceStop()
  bot.pathfinder.setGoal(null)
  bot.stopDigging()
  bot.clearControlStates()
}
```

Collect N logs of any type:
```js
const logIds = Object.values(bot.registry.blocksByName)
  .filter(b => b.name.endsWith('_log')).map(b => b.id)
const positions = bot.findBlocks({ matching: logIds, maxDistance: 32, count: 16 })
await bot.collectBlock.collect(positions.map(p => bot.blockAt(p)))
```

Project rules from [CLAUDE.md](../../../CLAUDE.md) apply: every behavior interruptible, priorities safety → defend → task → follow, critical reactions never wait for a model.

## Gotchas

- Only one pathfinder goal at a time; `pvp.attack` sets its own goal, so starting combat cancels following. Re-issue the follow goal after `stoppedAttacking`.
- `bot.dig` can't be called again until the current dig finishes or `stopDigging()` is called.
- `bot.players[name].entity` is undefined when the player is farther than the server's entity tracking range — handle it.
- Server version mismatch errors ("Failed to read asymmetric key", protocol errors) → check the server version is supported or set `version` explicitly.
- Spawn protection (near world spawn) silently blocks digging, placing and opening chests for non-op players.
- `physicsTick` fires 20×/s — no heavy work or network calls there.
- On death the bot auto-respawns (`respawn: true` default); tasks and goals must be reset on `death`/`spawn`.

## Examples index

All in [examples/](examples/). They take `<host> <port> [name] [password]` from argv.

| File | Shows |
|---|---|
| `gps.js` | pathfinder: walk to the player on "come" (`GoalNear`) |
| `guard.js` | pvp + pathfinder: guard a spot, attack mobs within 16 blocks, resume after kill (uses outdated `type === 'mob'`) |
| `attack.js` | single `bot.attack` on player or nearest entity |
| `collectblock.js` | `collect <block>` chat command with mineflayer-collectblock |
| `blockfinder.js` | `bot.findBlocks` by name and distance |
| `digger.js` | dig down, build back up, inventory reporting |
| `inventory.js` | list/toss/equip/unequip/use/craft via chat commands |
| `chest.js` | open chests, furnaces, dispensers, enchanting tables; deposit/withdraw |
| `auto-eat.js` | mineflayer-auto-eat plugin setup |
| `sleeper.js` | find a bed and sleep / wake |
| `farmer.js` | harvest and replant crops |
| `looker.js` | look at the nearest entity every tick |
| `chat_parsing.js` | custom chat patterns for non-vanilla chat formats |
| `reconnector.js` | recreate the bot on `end` |
| `plugin_afk.js` | how to write a mineflayer plugin (`inject(bot)`) |

Licenses for the copied files: [LICENSES.md](LICENSES.md).
