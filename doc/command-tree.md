# Command tree

How a spoken or typed command becomes actions. Basal picks the command from one list of all commands (look-alike ones grouped); what it can't place confidently goes to the rules, and later to the LLM. Overall architecture: [architecture.md](architecture.md).

## Flow

```
"zabij tego zombie"
   │
   ▼ [0] critical keywords ("stój", "stop", "przestań")  → act immediately, no model
   ▼ [1] Basal: one question over all commands, look-alikes grouped | UNKNOWN
   ▼ [2] Basal, only when [1] picked a group: the commands of that group
   ▼ command + parameters from the text → task queue → behavior

UNKNOWN or low confidence → the rules decide
   (planned: → bot says "Muszę się zastanowić…" → LLM → a spoken reply or a list of commands)
```

## Current tree

What Basal is asked today (`src/decision/basalOptions.js`): one main question with 26 options — 23 commands, two groups of look-alike commands and `UNKNOWN`. A group's own question is asked only when the main question picked it. There are no categories: grouping commands any other way measured worse (see [Rules](#rules)).

```
[1] „Co gracz każe zrobić botowi?”
│
├─ TO_PLAYER ──────► [2] „Co gracz każe zrobić botowi?”
│                      ├─ FOLLOW
│                      └─ COME_HERE
├─ GO_TO
├─ STAY
├─ STOP
├─ DEFEND_PLAYER
├─ ATTACK_NEAREST
├─ FLEE
├─ SHOOT_BOW
├─ PICK_UP
├─ COLLECT
├─ HARVEST
├─ GIVE
├─ CRAFT
├─ SMELT
├─ STORE
├─ SET_CHEST
├─ RECOVER_ITEMS
├─ LOOT_CHESTS
├─ REPORT_INVENTORY
├─ STATUS
├─ EQUIP_BEST
├─ SET_MINE
├─ HOME ───────────► [2] „Co gracz każe zrobić botowi?”
│                      ├─ GO_HOME
│                      ├─ LEAD_HOME
│                      └─ SET_HOME
├─ SET_SPAWN
├─ SLEEP
└─ UNKNOWN
```

`RECIPE` ("jak zrobić kompostownik?") is not among Basal's options: the rules decide it before Basal is asked, and the LLM may pick it ([architecture.md](architecture.md#llm)). Neither are the [metal smelter](#metal-smelter)'s `SET_SMELTER` and `SERVE_SMELTER`: the rules decide them first, and the LLM may pick `SERVE_SMELTER`. Basal would read "to skrzynia na żelazo" as `SET_CHEST`, and everything the bot brings home would then go into a furnace. Adding them to Basal's question would need measuring first. The same goes for the anvil's `SET_ANVIL` and `REPAIR_PICKAXE`, which only the rules pick.

A new command gets its own option in the main question. It joins a group only if Basal keeps confusing it with that group's commands — measure that on the logged utterances first, as the measurements in [Rules](#rules) were.

## Rules

The measurements behind these rules, with all their tables: [basal-experiments.md](basal-experiments.md).


- **Update after measuring (Oct 2026):** basal-omni-pico takes up to 255 options per question, and one flat question over all actions matched the rules as often as the two-level tree (23/28 logged commands) in one ~100 ms call instead of two. So the classifier asks **one flat question over all leaves**; categories stay as a way to organise the vocabulary and as context for the LLM fallback. The two-level design below applies if a model with the 10-option limit is used.
- **Two levels**, at most 10 options per node (basal-1.5's limit). Deeper trees add places where a wrong turn can't be undone.
- **No not-a-command option (`TALK`), only `UNKNOWN`** (changed Oct 2026, measured). `TALK` was meant to make the bot ignore conversation even when it contained a command word. On 447 logged utterances (287 short commands labelled by the rules, 160 longer sentences without a command labelled as talk) it hardly did: of 39 longer sentences with a rule keyword it silenced none, and it silenced 1 real command. Without it, at the 0.6 threshold Basal was confidently right on 91 commands instead of 60, silenced none, picked a wrong command 9 times instead of 5 (some of them arguably right — "Chodź na mnie." → `COME_HERE`) and acted on talk 8 times instead of 2 (half of those look like misheard commands); conversation goes to `UNKNOWN` (115 of 160), where the rules decide and find nothing. A confident `UNKNOWN` with no action keeps the sentence out of the in-game chat, as a confident `TALK` did.
- **Look-alike commands share one option; labels say what sets commands apart** (Oct 2026, same set). Basal spreads its confidence over look-alikes ("chodź" — `FOLLOW` 0.40, `COME_HERE` 0.35), so neither reached the threshold. `FOLLOW` + `COME_HERE` are one option "go to the player", `GO_HOME` + `LEAD_HOME` + `SET_HOME` one option "home"; when Basal picks a group, a second question with only its commands decides, and the command is as sure as the group times that pick. The labels of `COLLECT`, `GIVE` and `REPORT_INVENTORY` now say what sets them apart (collect what you don't have yet / hand over what you carry / only answer, don't fetch or give): "Kop 16 żelaza" had been taken for "ile masz żelaza?" 9 times, after it 0. Both together at 0.6: 115 commands confidently right instead of 92, 6 wrong instead of 10, 7 acted on talk instead of 8. The labels were written after looking at this set's mistakes (their examples are not in it), so the gain may be a little smaller on new utterances. The group question is a second request, sent only when a group was picked: Basal answers the questions of one request one after another (~125 ms each on the RTX 3060), so asking the groups up front made every command 420 ms; now 165 ms, 265 ms for the grouped ones.
- **Splitting the question doesn't help** (same set, Oct 2026). Categories first (8 options) then the action: commands right 67% vs 51%, talk right 58% vs 81%, confident mistakes at 0.6 doubled. Categories as lists of their commands: commands right 36%, 43 real commands confidently called talk. A yes/no "is it for the bot?" first: 132 real commands confidently called talk. Batches of up to 10 with a final among the best of each: final choices far too confident (36–62 wrong commands at 0.6 instead of 5), and of the half it was surest about it got 67–73% right against 81% for the single question. Dropping `UNKNOWN` instead: 27 real commands confidently called talk. Fewer options per question raise Basal's confidence faster than its accuracy; the threshold should come from `basal-calibrate` on a reviewed set, not from moving options around.
- **Every node has `UNKNOWN`.** The command goes to the LLM when Basal picks `UNKNOWN` *or* when the best option's probability is below a threshold (start with 0.6, tune on the test set).
- **The category is passed to the LLM** when the fallback happens at level 2 — "this is about combat" makes its job easier.
- **Critical keywords bypass the tree** (level 0). `stop` must work even if Basal is down.
- **Game state goes with the text.** Commands like "atakuj go" or "chodź tam" need context: nearest entities, what the player holds, where they look, current task. Basal gets a short textual state together with the command.

## Action vocabulary

The leaves of the tree are the only actions that exist. Both Basal and the LLM produce leaves — the LLM never invents new actions, it only composes a scenario from existing ones, which is validated against a JSON schema.

Adding a skill = adding a leaf (behavior code + tree entry); both Basal and the LLM can use it immediately.

The original plan of categories and leaves (what is built and asked today is in [Current tree](#current-tree); leaves not in it are still to come):

| Category | Leaves |
|---|---|
| `MOVEMENT` | `FOLLOW`, `STOP`, `COME_HERE`, `STAY`, `GO_TO` |
| `REST` | `SET_SPAWN`, `SLEEP` |
| `PLACES` | `SET_MINE`, `SET_HOME` (`clear` forgets it) |
| `HOME` | `GO_HOME` (walks home and stays), `LEAD_HOME` (leads the player, waiting for them) |
| `COMBAT` | `ATTACK_NEAREST`, `ATTACK_STRONGEST`, `DEFEND_PLAYER`, `SHOOT_BOW`, `FLEE` |
| `FOOD` | `EAT`, `GIVE_FOOD`, `FIND_FOOD`, `HARVEST` (ripe crops on farmland, replanted) |
| `MINING` | `COLLECT(resource, count)`, `MINE_DOWN` |
| `INVENTORY` | `PICK_UP`, `GIVE(resource)`, `REPORT_INVENTORY`, `EQUIP_BEST`, `DROP_ITEMS`, `LOOT_CHESTS` |
| `CRAFTING` | `CRAFT(item, count)`, `SMELT`, `PLACE`, `SET_SMELTER(slot)`, `SERVE_SMELTER` ([metal smelter](#metal-smelter)), `SET_ANVIL`, `REPAIR_PICKAXE` ([repairing the pickaxe](#repairing-the-pickaxe)) |
| `TALK` | `JOKE`, `STATUS`, `GREETING` |
| `UNKNOWN` | → LLM |

### Metal smelter

A smelter the player builds and the bot only feeds (`src/items/smelter.js`). There is a chest over each of three blast furnaces, one for iron, copper and gold. A hopper under each chest feeds its furnace from the top. Behind the furnaces, one coal chest feeds a row of hoppers, which pass the coal along to hoppers in the furnaces' backs. Hoppers under the furnaces carry the ingots to a double chest. The player shows each chest once, looking at it: "to skrzynia na żelazo" (na miedź, na złoto, na węgiel) → `SET_SMELTER(slot)`, kept in `data/places.json` as `smelter_<slot>`. The chest they look at counts, and only when they look at none, the one nearest their feet. With the chests side by side, the nearest one was the same for three slots (Nov 22), so each slot took that chest from the one before. A chest shown again for another slot leaves its old slot, and the bot says so. "Zapomnij skrzynię na węgiel" forgets one chest, "zapomnij hutę" forgets all of them. A chest that was the bot's own chest stops being its own: it would empty its pockets into a furnace.

"Obsługuj hutę" → `SERVE_SMELTER`. The bot first takes what it lacks from the chests of the home it is near, never from the smelter's own chests: raw ores up to four stacks, and coal for them. Then it puts raw ores and ore blocks into their chests. Into the coal chest it puts at least what the ores waiting in the chests still need (8 per coal, less what is already there). The rest of its coal goes in too, as a store — all of it (Dec 5: it kept 4 for torches until the maintainer asked for all of it; its trips for the smelter make no torches either, so the coal it digs isn't burnt on the way). Still short, it gets the rest itself (Nov 22, at the maintainer's request, after "Nie mam rud ani węgla dla huty"). When the iron or gold chest is empty, it goes for ore, even when it put other ores in (Nov 22: with copper put in, the iron and gold chests stayed empty). Such a trip lasts until it has at least 16 iron and 8 gold, whichever chest was empty ("ma tak długo kopać wszystkie rudy, aż ma przynajmniej 8 złota i 16 żelaza"). Other ores don't count towards that, but whatever is near is dug. It also digs the coal that all the waiting ores need, at least 8 coal. All of it is one trip: `COLLECT` of an ore group with a share for each kind (`ores: ['coal', 'iron', …], each: { coal: 8, iron: 16 }`). A kind that has its share is no longer searched for, because coal is everywhere and would otherwise fill the whole count. From then on, like copper, it is dug only within 5 blocks of the bot: more coal close by is still worth taking ("to ma brać", Nov 22), just not a detour. The trip ends when every share is done, or earlier (Dec 4: plenty of ore dug, 4 gold short, it kept looking): with the coal and one metal's share done, it comes back once it has dug as many ore blocks of any kind as the shares add up to (`enough: { blocks: 32, full: ['coal'], anyFull: ['iron', 'gold'] }`; blocks, not items, since a lapis ore drops several). The gold still short waits in its chest and is dug on a later trip. The ores no furnace takes (diamonds, redstone, lapis, emeralds) are in the group without a share. The maintainer's priorities (Nov 22): go down to the level of diamonds and gold, dig the nearest ore, and leave copper for last. When iron or gold is short, the trip has `deep: -54`. Coal comes first, though (`first: ['coal']`, at least 16): it lies above y 0, and a trip that went straight down found none there and kept looking for it at y -56 with its iron and gold long dug (Dec 5); with no coal left within reach up there it goes on down without it. While the bot is above that level, Collect looks for ore there, under the bot, and digs down to it in stretches. Ore within 8 blocks on the way still comes first. Down there, the nearest ore of any kind still wanted comes first. Copper is `aside`: dug only within 5 blocks of the bot (`EXTRA_REACH`), with a share of its own only when nothing else is short. Once the bot is in the mine (8+ blocks below its entrance and near it), it searches around itself before around the entrance. It doesn't walk back to the entrance either. On Nov 22, at y 35, it went for the iron nearest the entrance, up under the home, and then spent a minute looking for a way back down. "Co robisz?" names each share ("węgiel 8 z 8, żelazo 0 z 16"), so a total of "8 z 40" that doesn't move is no longer a mystery. The trip is queued as the job's `followUps`, then `SERVE_SMELTER(trip)` serves again. It goes on until another command (Nov 22: "ma tę hutę obsługiwać w nieskończoność"). When nothing is short, it queues `SERVE_SMELTER(waitMs)`, which waits 2 minutes by the smelter and then looks again. "W hucie są rudy i węgiel" is said only on the first round. Two trips in a row that bring nothing end it ("przestaję ją obsługiwać"): the mine has no more ore. Any new command drops the queued rounds. A fifth chest, "to skrzynia na inne rudy", gets those other ores. A chest that doesn't open (twice on Nov 22, `windowOpen` timed out) is tried once more from where the bot can see it (`GoalLookAtBlock`), then skipped. It never opens a furnace. A hopper takes the ingots out, and the furnace keeps the experience until a player takes an ingot from it or breaks it (Java). This is how the player gets the experience: with a lever on the hopper under a furnace, the ingots stay in the furnace for the player to take. Blast furnaces smelt twice as fast for the same coal per item.

### Repairing the pickaxe

Added on Dec 6 at the maintainer's request, after the bot stood by the smelter waiting for a new pickaxe. "Tu masz kowadło" → `SET_ANVIL`: the anvil the player looks at, or else the one nearest their feet, is kept in `data/places.json` as `anvil`. "Zapomnij kowadło" forgets it. "Napraw kilof" → `REPAIR_PICKAXE` mends the most worn pickaxe there. `SERVE_SMELTER` does the same on its own before a trip, once the pickaxe is half worn. The maintainer's words: "przed pęknięciem ma brać sztabki ze skrzyni pod hutą i naprawiać kilof, jak wróci oddać rudy".

The code is in `src/items/repair.js` (what to mend, how many ingots, how many levels) and `src/behaviors/repairPickaxe.js`. Only iron and golden pickaxes are mended, with iron or gold ingots. Diamonds stay for the player. Each ingot mends a quarter of the durability, so it takes as many as mend the pickaxe fully, at most 4.

The ingots come from the chests under the smelter's ore chests (up to 2 blocks to the side and 6 down), not from the smelter's own chests. Hoppers keep filling that chest, so the bot looks there itself rather than trusting the last survey of the home. With no smelter known, it uses the home's chests that held ingots when it last looked.

An anvil costs experience levels: one per ingot, plus the pickaxe's prior-work penalty (0, 1, 3, 7, 15, 31), which doubles and adds one with every repair. Survival anvils refuse 40 levels or more. So a pickaxe can be mended about six times, and the bot mends seldom and fully, only once a pickaxe is half worn. It checks the levels before it fetches ingots.

Mineflayer's own `anvil.combine()` reckons the cost from the pre-1.20.5 item format. So the bot does the clicks itself: the pickaxe goes into the left slot and the ingots into the right one. It waits for the result slot, reads the server's cost from the window's property 0, then takes the result. An anvil wears out after about 25 uses. When the block isn't an anvil any more, the bot forgets it.

When a repair before a trip can't be done (no ingots, too few levels, too expensive), the bot says why only if the pickaxe is about to break, and only once. A half-worn pickaxe still goes digging, and Collect brings it back before it breaks. While it waits for a new pickaxe, it tries again every round, because the smelter makes ingots meanwhile. Tested in game in `gametest/anvil.scenario.js`.

## Parameters

Basal picks the leaf, not its arguments ("zbierz **16** drewna"). The model card recommends doing exact values in code, so parameters are extracted separately:

- numbers and item names — regex plus a Polish → Minecraft name dictionary (`drewno` → any `*_log`, `kamień` → `stone`/`deepslate`); implemented in `src/world/resources.js` for stage 1 (`parseResource`: resource by word stem, count from digits or number words, capped at 64);
- any other item by its name in the Polish game (`src/items/itemNames.js`): names from the game's own `pl_pl.json` (downloaded once by `src/world/minecraftLang.js`, not committed — it is Mojang's text) over `minecraft-data`'s item list, 1504 items for 1.21.11. Matched by word stems in any order (Polish puts adjectives either side and inflects: "desek dębowych" = "Dębowe deski"); a stem shares at least 4 letters, and a mobile "e" is ignored ("desek" ~ "deski"). A full multi-word name beats the built-in resource words ("żelazny kilof" isn't "żelazo"), a built-in word beats a partial name, and a word shared by several names means all of them ("deski"), up to 24. Checked against every logged utterance: 7 of 333 parse differently, all for the better or harmless;
- defaults when missing (`COLLECT` without a count → e.g. 16);
- anything the extractor can't resolve → LLM.

## Compound commands

"Zbierz drewno i wróć do mnie" contains two actions; a single-choice classifier would drop one. Before the tree, Basal answers a yes/no question — *does the command contain several steps?* — and if yes, the command goes straight to the LLM, which returns a scenario: `[COLLECT(log, 16), COME_HERE]`.

## Incomplete commands

Commands sometimes arrive in pieces — "Atakuj pierwszego" … "zombiaka" — when the player releases push-to-talk mid-thought, presses it twice, or (later) when continuous listening splits speech on pauses. Waiting for silence alone can't tell a pause from the end of a command; Basal judges whether the sentence is finished.

**1. Is the command complete?** Each new fragment gets a yes/no question: *is this a complete command?* "Atakuj pierwszego" is grammatically unfinished (an adjective without its noun), so:

- **complete** → classify and act as usual;
- **incomplete** → wait for a continuation (window ~1.5 s, to be tuned);
- **timeout without a continuation** → act on what was said, with defaults (`ATTACK_NEAREST` with no target filter).

**2. How does the next fragment relate?** A fragment arriving within ~2 s of the previous one gets a choice question:

| Option | Example | Effect |
|---|---|---|
| `CONTINUATION` | "Atakuj pierwszego" + "zombiaka" | merge into one command and classify it |
| `NEW_COMMAND` | "Chodź za mną" + "stój" | handle separately |
| `CORRECTION` | "Atakuj tego…" + "nie, tamtego szkieleta" | replace the previous command |

A fragment after the window is always a new command.

**3. Starting early.** Every leaf has a flag saying whether it may start before the command is known to be complete:

- **safe to start early** — movement and following (`FOLLOW`, `COME_HERE`, `GO_TO`): if a continuation arrives, the bot just changes its goal;
- **irreversible** — attacking, dropping items, digging (`ATTACK_*`, `SHOOT_BOW`, `DROP_ITEMS`, `COLLECT`): wait until the command is complete or the window times out. The "first" mob might be a wolf, an iron golem or a villager — one hit is enough to do damage.

**4. Revising the task.** A continuation or correction **updates the current task in place** (`ATTACK_NEAREST` → `ATTACK_NEAREST(target: zombie)`) instead of queueing a new one. Behaviors already support stop/resume, so the behavior restarts with the new parameters.

Both questions ride in the same `/v1/systemone` request as the tree classification, so they add no extra round trip. Critical keywords (level 0) skip all of this — `stój` never waits for a continuation.

**What runs today** (`src/commands/fragments.js`, no extra Basal questions yet). The logs showed the split almost always falls between a verb with a count and the resource ("Wykop szesnaście." … "żelaza"), with the always-on segmenter ending an utterance after 0.5 s of silence. So completeness is judged from the parameters, not from grammar: `COLLECT` without a resource and `GIVE` without a resource or "wszystko" are *incomplete* (`isIncomplete` in `chatParser.js`) — they don't run; the bot asks "Co mam zebrać?" / "Co mam ci dać?" and waits 20 s (8 s was too short in game: answers came 9–11 s after the question started). A text that is no command at all waits 3 s. The next fragment is decided on its own first: a complete command wins and drops what was pending (that covers `NEW_COMMAND`); otherwise it is joined to the pending text and decided again (`CONTINUATION`), up to three fragments. `CORRECTION` and the timeout-with-defaults aren't done: an incomplete command that is never completed is simply dropped. Every owner utterance is logged, including the unrecognized ones, with `joined` / `incomplete` when they apply.

## Autonomy is a separate tree

The command tree answers "what did the player ask for?". Reacting to the situation without a command ("a zombie appeared", "health is low") is a different question — *should the current task be interrupted, and with what?* — with a different input (game state, no text). It uses its own Basal questions but the **same leaves**. The two must not be mixed into one tree.

First step: shadow mode (`src/decision/situationShadow.js`). On game events Basal picks `FIGHT` / `FLEE` / `EAT` / `CARRY_ON` — the kinds `selectBehavior()` chooses between — from a Polish description of the state, and the pick is only logged next to the rules' choice in `logs/situations.jsonl`. Basal gets to act only after that log shows where it judges better than the rules ([plan.md](plan.md#stage-3--basal), [basal-experiments.md](basal-experiments.md#7-situations-shadow-mode)).

## Optimisation (later)

`/v1/systemone` accepts several questions about one shared state in a single request. The level-1 question and all level-2 questions can be asked at once and only the sub-answer for the chosen category used — one round trip instead of two.

## Evaluation

- Collect 100–200 real utterances (e.g. "zabij go", "daj coś do jedzenia", "chodź tu szybko") and label each with the expected leaf and parameters → `test/commands.jsonl`.
- Add fragment pairs labelled with the expected relation ("atakuj pierwszego" + "zombiaka" → `CONTINUATION`, "chodź za mną" + "stój" → `NEW_COMMAND`) and single fragments labelled complete/incomplete.
- Measure: correct leaf, sent to LLM, wrong leaf. A wrong leaf is worse than a fallback.
- Use the same set to compare Basal with the rule-based classifier (roadmap stage 3) and to tune the confidence threshold.
