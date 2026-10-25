# Work plan

The README roadmap broken into tasks. Tick tasks off as they land; each stage ends with something playable. The current stage is detailed; later stages get refined when we reach them.

## Stage 0 — Groundwork

Goal: a server to test against and a project skeleton.

- [x] Main server running on the LAN: vanilla 1.21.11, offline mode — the bot logged in and spawned from the bot PC.
- [ ] Optional: local test server in `server/` per [server.md](server.md#test-server-for-development) (flat world, peaceful) for repeatable tests without the other PC. Set up with `scripts\setup-server.ps1 -Test`.
- [x] Config file (`config.json`, git-ignored, with a committed `config.example.json`): server host/port/version, bot username, owner, `players` (also used by `scripts/setup-server.ps1`). Loaded by `src/config.js`. Chat messages live in code (`src/messages.js`), not in the config.
- [x] Source layout:
  ```
  index.js            entry point: load config, create bot, graceful shutdown
  src/config.js       load and validate config.json
  src/bot.js          createBot, logging (plugins and reconnect in stage 1)
  src/messages.js     Polish chat messages
  src/commands/       text → action (chat parser now, voice/Basal later)     — stage 1
  src/decision/       decide(input, state) → actions[]  (rules now, Basal later) — stage 1
  src/tasks/          task queue and priority arbiter                         — stage 1
  src/behaviors/      one file per action: start / stop / resume              — stage 1
  ```
- [x] `npm start` script; `standard` (the style Mineflayer uses) as linter with `npm run lint`.

**Done when:** `npm start` connects the bot to the server and it says hello in chat. ✅ Verified on the LAN server (1.21.11): the bot spawned, its greeting came back in chat, and shutdown disconnects cleanly.

## Stage 1 — Rule-based bot

Goal: a useful companion controlled by game chat, no AI. Action names follow the [command tree](command-tree.md#action-vocabulary).

- [x] **Connection** — reconnect on disconnect with backoff (5 s → 60 s), clean shutdown, log kicks and errors. (`index.js`, `src/bot.js`)
- [x] **Chat commands** — Polish keywords → actions: `chodź` → `FOLLOW`, `stój` → `STOP`, `do mnie` / `chodź tu` → `COME_HERE`, `zostań` → `STAY`, `broń mnie` → `DEFEND_PLAYER`, `atakuj` → `ATTACK_NEAREST`, `uciekaj` → `FLEE`. Only the owner's messages count; negated commands ("nie atakuj") are ignored except stop. (`src/commands/chatParser.js`)
- [x] **Behavior framework** — behaviors with `start` / `stop` / `update` and a `done` flag; one command task at a time; `selectBehavior()` picks by priority every 250 ms; a pre-empted task stays queued and restarts (resume = restart). `STOP` stops everything instantly, switches to stay mode and pauses reflexes for 10 s. (`src/tasks/`)
- [x] **Movement** — `FOLLOW` (`GoalFollow`, dynamic), `COME_HERE`, `STAY`; `canDig = false`, no pillaring. When the owner is out of entity-tracking range (~128 blocks with `view-distance=8`), the bot asks the server for their position and dimension with `/data get entity` every 5 s (needs op) and walks there, however far — no teleporting. Another dimension: it says so and waits. Tried in game: following, coming from far away, staying, stopping — works.
- [x] **Combat** — `ATTACK_NEAREST`, `DEFEND_PLAYER`, `FLEE`; the defend reflex fights hostiles within 8 blocks of the bot or 10 of the owner, never neutral mobs (enderman, piglins) and always flees from wardens/creakings; a fight continues until the mob dies or is 24+ blocks away. pvp chases with the bot's no-dig movements. Tried in game: attacking, defending and fleeing — works.
- [ ] **Bot safety** — eats the best food when food < 14 (own `EAT` behavior instead of `mineflayer-auto-eat`, which is ESM-only and wouldn't go through the priority arbiter), flees at ≤ 3 hearts, resets tasks on death and reports after respawn. Fleeing and dying tried in game; **eating not tested yet** — the one open item of stage 1.
- [x] **Water** — first in-game reports: the bot often couldn't get out of water. Pathfinder swims only while it follows a path and often can't plan from water onto a bank one block higher; then the bot sank. `src/water.js`: floats (holds jump) while waiting in water, and after 2 s in water without moving a block steers to the nearest standable bank (6 blocks) for up to 5 s. Swimming costs 3× in path planning, so land routes win. Tried in game after the fix — works.
- [ ] **Equipment** — the bot picked up armor but never wore it, and fought with whatever it held. `src/equipment.js`: best armor per slot (netherite > diamond > iron/turtle > chainmail > copper > golden > leather) and a shield in a free off-hand go on after every pickup and on spawn ("Dzięki, zakładam!"); before every fight it takes its best sword, else axe; `załóż zbroję` / `ubierz się` → `EQUIP_BEST` does all of it. Equips are serialized so inventory clicks don't overlap. Own code instead of `mineflayer-armor-manager` (last updated 2023, doesn't know copper armor). Unit-tested; not yet tried in game.
- [ ] **Holes** — in game the bot couldn't get out of a hole (e.g. one it dug while mining): walking had digging and pillaring switched off entirely. `CompanionMovements` now breaks natural terrain only (the rule `MiningMovements` had) and digs/pillars as a last resort: `digCost` 2, `placeCost` 10 vs 1 and 2 when mining. A first try with `digCost` 5 still left it stuck — pathfinder drops any move costing over 100, and a step up through stone by hand cost ~118. Tests: climbs out of a stone shaft by digging, not out of a planks-lined one without blocks, pillars out with blocks from the inventory, and walks out through a door rather than tunnelling. Risk: builds of dirt or natural stone count as terrain. Not yet tried in game.
- [x] **Gifts** — `weź to` / `podnieś` / `łap` → `PICK_UP`: walk onto the nearest item on the ground (8 blocks). An item thrown by the owner (appears at their eye height, straight above them — unlike drops from mined blocks) starts `PICK_UP` on its own. Done when `playerCollect` reports the bot took it, the item is gone, or after 15 s. Tried in game — works.
- [x] **Doors** — stock pathfinder treats doors as walls (and opens only fence gates, unreliably), so with digging off the bot got stuck in houses. `CompanionMovements` plans through wooden/copper doors and fence gates (not iron doors); `src/doors.js` opens the ones on the path when the bot is within 2.5 blocks and closes those it opened once it is 3 blocks past, to keep mobs out. Path planning covered by a unit test on an in-memory hut. In game it worked, but the bot sometimes got stuck in open doorways: the planner cut corners diagonally into the door block (the test reproduced `1,1 → 2,0`) and caught the frame or the door panel. Diagonal moves into, out of or past a door/gate are now excluded. Still stuck sometimes in an open doorway (screenshot: village house, spruce door open against the frame, bot standing in the doorway). Likely cause: pathfinder counts a node as reached 0.35 blocks from its centre, so after a turn the bot enters off-centre and pushes against the frame or the panel (~0.2 blocks of play); possibly also a step up under a lintel. `src/doorUnstick.js`: pathing with no progress for 1.5 s within 1.6 blocks of a door → it lines up on the cell in front of the door and walks straight through towards where its path goes (jumping on a step or when blocked), then hands back to pathfinder; each case is written to `logs/stuck.log` (door, its state, blocks below and above) to confirm the cause. Unit-tested; not yet tried in game. Tried in game after the fix — works.
- [x] **Beds** — `ustaw spawn` → `SET_SPAWN`: walk to the nearest free bed (32 blocks) and right-click it, which sets the respawn point at any time of day (confirmed by the server's "Respawn point set"); fixes respawning far away from the owner. `idź spać` / `śpij` → `SLEEP` at night until the morning `wake`. The bot also goes to sleep when the owner lies down, because the night can't be skipped while an awake bot is online. Any other command wakes the bot first and starts once it is out of bed. `ustaw spawn tutaj` sets the spawn with `/spawnpoint` where the owner stands (needs op, no bed); `ustaw spawn` falls back to that when there's no free bed or clicking it isn't confirmed. Tried in game, incl. `ustaw spawn tutaj` — works.
- [x] **Decision interface** — chat parsing behind `decide(input, state)` (`RuleDecider`), so Basal can replace it in stage 3. Priority rules live in `selectBehavior()`.
- [x] **Utterance log** — every owner message with the actions it produced, timestamped, in `logs/commands.jsonl` (git-ignored).
- [x] **Unit tests** — parser, decider and selector (`npm test`, `node:test`).

**Done when:** on the main server, at night in survival, the bot follows the player for 15 minutes, defends them from mobs, obeys `stój` instantly and doesn't die of hunger. ✅ Played for over an hour (Oct 2026); everything except eating checked.

## Stage 2 — Voice

Goal: stage 1 controlled by voice, with spoken replies. Design: [voice.md](voice.md).

- [x] Voice service (`voice/voice_service.py`, Python 3.12 venv in `voice/.venv` — faster-whisper and Piper have no wheels for 3.15): push-to-talk hotkey (`keyboard`, default V), mic recording resampled to 16 kHz, `faster-whisper` small int8 on CPU with the vocabulary as `initial_prompt` and VAD. Loads in ~5 s (first run downloads ~480 MB of Whisper and ~60 MB of Piper voice into `voice/models/`).
- [x] Bot ↔ voice service protocol: local WebSocket (`src/voiceLink.js`, `ws`, port 8765): `utterance` text in, `say` key + text out. The link outlives bot reconnects. Covered by a unit test.
- [x] Spoken commands go through the same decider as chat (`source: 'voice'`, logged); an utterance that isn't a command gets "Nie rozumiem."
- [x] Reply clips with Piper (`pl_PL-gosia-medium`): `voice/clips/<key>/<text hash>.wav`, pre-rendered by `voice/generate_clips.py`, missing ones (e.g. "Uwaga, zombie!") rendered on first use and cached. Pressing push-to-talk cuts the bot off; it never starts talking while recording. One variant per reply for now.
- [x] Measure recognition on real commands; switch to `large-v3-turbo` only if needed. Round trip Piper → Whisper small: 8–9 of 11 commands right, ~1.3 s each on the CPU; misses are short single words in the synthetic voice ("Stój" → "Soj", "Broń mnie" → "Ponie mnie", "Zabij tego" → "Zabitego"). Real voice: 71 voice commands in a ~75 min session reached the bot, every command type used; `small` on the GPU is good enough, no switch to `large-v3-turbo`. Misses can't be counted yet — always-on listening logs only recognized commands.
- [x] Start script: `npm run play` starts the bot and the voice service with prefixed output; Ctrl+C stops both (`scripts/play.js`). Without the venv it starts the bot only. If the voice service dies, the bot keeps running without voice; the voice processes log a failed reply or utterance and carry on instead of exiting (unit-tested for the recognizer).
- [x] Microphone selectable (`voice.inputDevice` in `config.json`; default = system default); `voice/mic_check.py` shows which mic hears you.
- [x] Hands-free mode (default): continuous listening, utterances cut by an adaptive loudness segmenter (`voice/segmenter.py`, unit-tested), mic ignored while the bot talks, non-commands ignored silently and not logged. Push-to-talk stays as `voice.mode: "push-to-talk"`. First in-game try: push-to-talk impractical and no speech reached the bot — because the player's mic is on the other PC (the server PC), not the bot's.
- [x] Lower latency: recognition moved to the bot PC's GPU (`voice.recognizeOn: "bot"`, `voice/recognizer_service.py`, CUDA libraries from `voice/requirements-gpu.txt`): ~0.12 s instead of ~1.3 s on the CPU; 0.35 s measured from the player's audio to the bot's reply over the link. End-of-speech wait 0.7 → 0.5 s. First in-game feedback was "works, but too slow"; its log showed recognition still on the player's CPU (2–3 s; `recognizeOn` missing from that config, its GTX can't do int8_float16) and utterances stretched to 6–8 s by game audio. Fixed: end of speech also judged against the utterance's own peak, max 5 s, and the service prints where it recognizes and warns about unknown config keys. Not re-tested in game yet.
- [x] What was heard is shown privately to the owner in game chat (`/tellraw`, gray, `(?)` for non-commands).
- [x] Voice service on the player's PC: bot link on the LAN (`voice.remote`, `voice.botHost`) with a shared token (unit-tested), `npm run play` starts only the bot when voice is remote. To do on the player's PC: repo, Python 3.12 venv, `config.json` voice section, firewall rule on the bot's PC (its network profile is Public, so the rule is scoped to the player's IP instead of the Private profile). Set up and used in game; that PC's CPU (2–3 s per command) was too slow, so recognition runs on the bot PC's GPU.

**Done when:** a full play session works with voice only. ✅ Oct 2026.

## Stage 3 — Basal

Goal: the command tree and situational decisions on Basal, proven against the rules. Design: [command-tree.md](command-tree.md).

- [x] Install `basal-serve` and measure (bot PC, RTX 3060; `basal/.venv`, Python 3.12, PyTorch 2.11 cu128, model cache in `basal/models`). basal-1.5-mini (`basal` 1.5.0, `fast-nocompile`): ~90 ms per question, but ~8 GB VRAM even with `--max-batch 1`, max 10 options per question. **basal-omni-pico** (0.8B, `basal` 2.4.0, `eager` — `fast` needs flash-linear-attention, H100 only): ~100 ms per question, **~1.6 GB VRAM**, up to 255 options. On 28 distinct logged voice commands: two-level tree 23/28 agreement with the rules, one flat question over all actions also 23/28 in a single ~100 ms call — so a single question replaces the two-level tree. Disagreements: "Chodź tu/tutaj" → FOLLOW instead of COME_HERE at low confidence (0.53–0.57), "A za mną" → TALK (0.38), "Uciekaj, podnieś" (two commands) → FLEE, "Łap, sklep" (misheard) → TALK. Chosen: basal-omni-pico, flat question.
- [ ] Evaluation set `test/commands.jsonl`: 100–200 real utterances labelled with leaf and parameters (from the stage 1–2 logs).
- [x] `BasalDecider` (`src/decision/basalDecider.js`, options in `basalOptions.js`): one flat `choice` question over all actions + `TALK` (not a command) + `UNKNOWN`. Level 0: the rules catch `stop` without asking the model. Below `decision.threshold` (0.6), on `UNKNOWN`, or when basal-serve is unreachable (1.5 s timeout) the rules decide; a confident `TALK` overrides rule keywords; negated commands are never acted on; parameters (resource, count, "tutaj") come from the text as before. Async decider interface; every logged command records `decidedBy`, `basalChoice`, `confidence`; in game the heard text shows `[basal 0.91]` / `[reguły]`. `npm run play` starts basal-serve (eager); the bot runs on the rules until it's up. Option labels carry examples — that moved "Chodź tu" from FOLLOW (0.53) to COME_HERE (0.68–0.82). The state text must not presuppose the words were for the bot: "Gracz powiedział do bota: …" made "Mamo, zaraz przyjdę" a COME_HERE (0.67); the neutral wording ("…ma włączony mikrofon. Usłyszane zdanie: … Bot ma reagować tylko na polecenia skierowane do niego.") gives TALK there and was never worse than the rules on 44 phrases (log + new): misheard "Łap, sklep" and "Idź umyć zęby" are ignored, "Leć do mnie" / "Biegnij za mną" understood by Basal alone; unsure cases fall to the rules. Median `decide()` 120 ms. Game state in the request: not yet. First game session (10 voice commands, 4 min): Basal decided 6 (0.63–0.87), "Atakuj" stayed with the rules (0.43); meaningless `(?)` lines in chat → Whisper hallucination filter and confident small talk hidden from the chat; the bot crashed at the end: right after "Kop kamień" Node ran out of heap (~4 GB). collectblock resolves without mining when it won't break a block (no harvesting tool, water or gravel next to it), and `Collect` picked the same block again in a loop that never yielded. Fixed: a block still in place after `collect()` counts as failed, the loop yields every round, and a resource that needs a tool the bot lacks gets "Potrzebuję kilofu." up front; reproduced in `test/collect.test.js` (the old code hung the test). Errors now also go to `logs/errors.log`.
- [ ] Parameter extractor (numbers, Polish → Minecraft item names).
- [ ] Compound-command check (yes/no question).
- [ ] [Incomplete commands](command-tree.md#incomplete-commands): completeness check, wait for a continuation (~1.5 s) and act with defaults on timeout; `CONTINUATION` / `NEW_COMMAND` / `CORRECTION` for the next fragment; continuations and corrections update the current task in place.
- [ ] Mark every leaf as safe-to-start-early (movement) or irreversible (attack, drop, dig) — irreversible ones wait for a complete command or the timeout.
- [ ] Add fragment pairs and complete/incomplete labels to the evaluation set; tune the wait window.
- [ ] Compare `BasalDecider` vs `RuleDecider` on the set; tune the threshold.
- [ ] Autonomy questions (interrupt the task? with what?) on game events.

**Done when:** Basal beats the rules on the evaluation set and plays at least as well in game.

## Stage 4 — Skills and LLM

Refined when stage 3 is done.

- [x] `COLLECT` with `mineflayer-collectblock` — pulled forward on request after stage 2, rule-based: `zbierz/wykop/zetnij/nakop/przynieś <resource> [count]` (`src/resources.js`: 13 resources, counts from digits or words, default 4–16, max 64). `src/behaviors/collect.js` mines one block at a time within 32 blocks until the inventory holds `count` more, keeps progress on the task so a pre-empted collect continues, and stops on full inventory or nothing left. Safety: collectblock would switch pathfinder to its own digging movements for good, so `bot.collectBlock.movements = null` and the behavior swaps in `MiningMovements` (digs only natural terrain + the target block, natural leaves) and back to the no-dig `CompanionMovements`. Logs only from trees (non-persistent leaves within 3 blocks). No pickaxe → "Potrzebuję kilofu." Tall trees: unreachable top logs are skipped (no pillaring). Mining downwards digs a staircase, never a vertical shaft: pathfinder's dig-straight-down move is disabled (dropping into open space still works), so it goes down by its drop-down move, which breaks the blocks ahead and the one below them — every step can be walked back up (in game it had left shafts nobody could climb out of). `GIVE` (`daj mi <resource>` / `daj mi wszystko`) walks to the owner and throws the items. Tried in game (wood, stone) — works.
- [ ] Ollama with a ~4B model; LLM fallback for `UNKNOWN` returning a spoken reply or a scenario validated against a JSON schema.
- [ ] Piper live for dynamic replies.
- [ ] Jokes: curated list first, then LLM-generated with the safety filter.
- [ ] Further skills as leaves: `GIVE_FOOD`, `REPORT_INVENTORY`, `EQUIP_BEST`, `SHOOT_BOW`, …

## Throughout

- Keep [README.md](../README.md) and the design docs in sync with decisions.
- No feature counts as done until it was tried in game — see the testing rules in [CLAUDE.md](../CLAUDE.md#testing).
