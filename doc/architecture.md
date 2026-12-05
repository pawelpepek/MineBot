# Architecture

How MineBot is put together: processes, layers, the task queue and the resource budget. The voice command classifier is described in [command-tree.md](command-tree.md), speech input/output in [voice.md](voice.md).

## Principle

**The model decides, the code executes.**

- Models (Basal, LLM) only ever choose from a closed vocabulary of actions — the leaves of the [command tree](command-tree.md#action-vocabulary). Their output is validated before anything happens in game.
- Free text from the LLM goes only to speech and game chat. It never drives actions directly.
- Movement, combat and navigation are executed by Mineflayer and its plugins.
- Critical reactions (`stop`, low health, enemy next to the player) are deterministic code and never wait for a model.

## Processes

| Process | Language | Role | Talks to |
|---|---|---|---|
| Bot | Node.js | game connection, task queue, behaviors, safety rules | Minecraft server (protocol), Basal / LLM / voice (HTTP) |
| MineBot agent | Node.js | starts this PC's part when `npm run play` runs on another PC | the launcher (WebSocket) |
| `basal-serve` | Python | typed decisions with basal-omni-pico | HTTP `/v1/systemone` |
| Voice service | Python | push-to-talk capture, Whisper STT, audio playback | bot (HTTP or WebSocket) |
| Ollama | — | local LLM (up to 11B Q4 — see [LLM](#llm)) | HTTP API |

`npm run play` (`scripts/play.js`) launches and supervises all of them, on every PC at once — see [Machines](#machines). The bot must keep working (rule-based, chat commands) when any model service is down.

## Machines

The parts run on two PCs, and which part runs where changes with the hardware (e.g. Whisper moving to the server PC's GTX 1060 to leave the bot PC's GPU to Basal and the LLM). So `config.json` names the PCs and assigns roles, and everything else follows:

```json
"machines": { "pc1": { "name": "Komputer 1", "host": "192.168.1.20" }, "pc2": { "name": "Komputer 2", "host": "192.168.1.21" } },
"roles": { "server": "pc1", "microphone": "pc1", "whisper": "pc2", "bot": "pc2", "basal": "pc2", "llm": null }
```

| Role | Runs | Notes |
|---|---|---|
| `server` | the Minecraft server, in its own console window (`server.path`, set up by `scripts/setup-server.ps1`; `start.bat` runs through `scripts/serverWindow.js`) | not stopped with MineBot, only with the panel's Stop; `null` = a server MineBot doesn't manage (`server.host`) |
| `bot` | the bot (`index.js`) | required; when it exits, everything stops |
| `microphone` | the voice service: mic and speakers | the PC where the player sits; `null` = no voice |
| `whisper` | speech recognition: in the voice service when on the mic's PC, else `voice/recognizer_service.py` | |
| `basal` | `basal-serve` | `null` = the rules decide |
| `llm` | Ollama (`llm.model` is pulled on start) | not used by the bot yet (stage 4) |

- **Derived settings** (`src/net/topology.js`, unit-tested): `server.host`, `voice.remote` / `voice.botHost` / `voice.recognizeOn`, `decision.basalUrl`, `llm.url`. A service another PC talks to listens on the LAN (`basal-serve --host 0.0.0.0`, `OLLAMA_HOST`), otherwise on localhost only. Without `voice.token` the launcher makes a random one per run. The launcher passes the resulting config to each process in `MINEBOT_CONFIG` (read by `src/config.js` and `voice/common.py`), so the roles are read from the launching PC's `config.json` only — except, on the other PCs, `server.path` and the models (`decision.basalModel`, `llm.model`, `voice.whisperModel`, `voice.piperVoice`), which each agent takes from its own `config.json` (it warns when they differ): what a PC starts and downloads isn't up to whoever reaches its agent.
- **Which PC am I:** the machine whose `host` is one of this PC's addresses or its name; `MINEBOT_MACHINE` overrides.
- **Starting the other PC:** `npm run play` connects to the MineBot agent there (`scripts/agent.js`, WebSocket, port `agent.port` 8766, `agent.token` required: 16+ characters, not the example) and streams its output back, prefixed `[Komputer 2/bot]`. The token never crosses the network (`scripts/agentAuth.js`): both sides prove they know it with an HMAC over both sides' random nonces, so the launcher sends nothing to an impostor and a recorded handshake can't be replayed; the config it sends has `agent.token` and `voice.token` removed, and the run's voice-link token goes AES-GCM-sealed with a key derived from the handshake. The rest of the traffic is not encrypted (the config's addresses and player names, the services' output). The agent runs only MineBot's own setup steps and services — a closed list, as with the models — never commands from the network. It starts hidden at logon from the Startup folder (`npm run agent:install`), so it runs in the user's session: microphone, speakers and GPU work as in a console (an SSH session or a Windows service would not have the user's audio devices). Each connection runs in a fresh process (`scripts/agentSession.js`), so a `git pull` takes effect without restarting the agent. When the connection drops (Ctrl+C at the launcher, network), the agent stops its services. The launcher warns when the two PCs are on different commits.
- **Installing:** before starting, each PC installs what its roles need (`scripts/setup.js`): Node packages, `voice/.venv` (+ CUDA libraries where Whisper runs on an NVIDIA GPU), `basal/.venv`, Ollama (winget), the Minecraft server (only at that PC's own console, since the setup asks to accept the EULA). Each step records what it installed (hash of `package-lock.json` / requirement files), so a repeated start costs seconds; a changed requirement installs again.
- **Firewall:** `npm run agent:install` as administrator opens MineBot's ports (agent 8766, voice link 8765, Basal 8000, Ollama 11434) only to the other PCs' addresses, on every PC — the roles may move. basal-serve and Ollama have no authentication; the address scope is what keeps them private.
- **Start order:** the server's PC first (the launcher waits until the server's port is open), then the others. Everything else tolerates order: the voice service and recognizer retry, the bot reconnects, the rules decide until Basal answers.
- **Without `machines`/`roles`** `npm run play` works as before: everything on this PC, helpers started only when their venv exists, nothing installed.

## Panel

`npm run panel` (`scripts/panel.js`) is the other way to run MineBot: a window where each service starts and stops on its own, and where the roles, the microphone and the models are set (Nov 2026, at the maintainer's request).

- **Window:** a small HTTP server on `127.0.0.1:8767` (`panel.port`) serves `panel/` (plain HTML, CSS and JS, no build) and a JSON API; the page follows the state through server-sent events. The window is Edge with `--app` and its own profile in `%LOCALAPPDATA%\MineBot`. This was chosen over Electron (~150 MB of dependencies and a build) and tkinter. `npm run panel:install` makes a shortcut that starts it through a hidden `wscript`. A second start opens the window of the running panel. Startup errors show in a message box when there is no console.
- **Lifetime:** like `npm run play`, the panel owns what it starts. When no page has been connected for 15 s (the window was closed), it stops its services, disconnects the agents (which stop theirs) and exits. The Minecraft server stays, in its own window.
- **API safety:** it listens on loopback only. Every request must carry `Host: 127.0.0.1:<port>`, which defeats DNS rebinding. Every change is a `POST` with the panel's own `Origin` and a JSON body, which a page from elsewhere can't send without a CORS preflight that never succeeds. `config.json` changes go through a closed list (`scripts/panelSettings.js`): the roles, `voice.inputDevice` / `mode` / `pushToTalkKey` / `vadThreshold` / `headphones`, and the four models, each checked, then `topologyErrors`. Anything else is refused. The file is written in `config.example.json`'s layout (unit-tested), from the file as it is on disk at that moment.
- **Services** (`scripts/serviceHost.js`, used by the panel for its own PC and by agent sessions for the other): each service starts with its setup step first (`setup([name])`, quick when installed) and stops with its process tree (`taskkill /T`, which also takes `ollama serve`'s runners). States are `stopped`, `setup`, `starting`, `running` and `failed`. The server and Basal count as running only once their port answers, so Basal shows "loading the model" until it serves. The server's window can't be typed into from outside, and killing java could lose or damage the world. So MineBot starts `start.bat` through `scripts/serverWindow.js` in that window: what is typed there still goes to the server, and a line `<token> stop` on a random 127.0.0.1 port makes it type `stop` itself, so the world is saved. The port and token are in `%LOCALAPPDATA%\MineBot\server-<port>.json`, readable by this Windows user only, and removed when the server exits (`scripts/serverControl.js`). The panel's Stop asks first, since every player is disconnected. "Zatrzymaj wszystko" and closing the panel leave the server running. A server started some other way shows "okno uruchomione bez MineBota" and has to be stopped in its window. The LLM counts as running while its model is in VRAM (`/api/ps`), not merely while Ollama answers. Ollama usually runs from its tray app, which starts at logon and would bring a killed `ollama serve` back. So stopping the LLM unloads its models (`keep_alive: 0`) and leaves an Ollama the panel didn't start running, which frees the ~7 GB that matter. Starting it pulls `llm.model` and then loads it (`keep_alive: -1`, as the bot asks). Processes started by `npm run play` are not seen, so don't run both at once.
- **Agent connections** (`scripts/agentLinks.js`): the panel connects to the agent of every other PC the roles give a service, again every 15 s when it is lost, and waits for each request's answer by its id; the panel itself (`scripts/panelControl.js`) keeps config.json, the services' states and the log.
- **Agent protocol** (additions; `npm run play`'s `run` is unchanged): `watch` (report the states of this PC's services), `startService` / `stopService` with a request id (only a service the roles give that PC, with the voice-link token sealed as for `run`), and `mics`. The session answers `state`, `done` / `failed` with the id, and `mics` results. The agent's hello lists `features: ['services']` (the panel asks for a `git pull` on an older agent) and the models in its own `config.json`. The panel shows those read-only, since the agent there uses them whatever the panel's `config.json` says.
- **GPU chart:** each PC runs one `nvidia-smi --query-gpu=… -lms=2000` (`scripts/gpuMonitor.js`): the panel for its own PC, and an agent session from the panel's first `watch`, so `agent.js` didn't change for it. The panel keeps 5 minutes per GPU (`scripts/gpuHistory.js`) and draws load and VRAM, both as % on one 0–100 axis, with a crosshair tooltip. The two series colors were checked with the dataviz palette validator, light and dark. A PC without `nvidia-smi` shows why there is no chart.
- **Microphones:** `voice/mic_check.py --json [--seconds N]` on the microphone's PC lists the MME input devices, with levels when recording. The panel stores the device's `"<name>, MME"`. sounddevice matches that exactly, so it survives device numbers changing. Changing a microphone setting restarts a running voice service. Other changes mark the services they affect "zmiany po restarcie" (`relevantConfig`).

## Layers

```
Input        voice (Whisper) · game chat · game events (mob spawned, health changed)
   │
Decision     [0] critical keywords / safety rules      — instant, no model
             [1] command tree (Basal)                   — tens of ms
             [2] LLM fallback                           — 1–3 s, rare
   │
Planning     task queue: ordered list of actions with parameters
   │
Execution    behaviors (FOLLOW, ATTACK_NEAREST, COLLECT, …) on Mineflayer + plugins
   │
Output       game actions · chat messages · voice replies
```

The decision layer sits behind one interface (`decide(input, state) → actions[]`) so the rule-based implementation and the Basal implementation are interchangeable and can be compared on the same inputs.

## Priorities

Behaviors are arbitrated in this order:

1. **Bot safety** — flee, eat when starving, avoid lava/drowning, sneak on magma.
2. **Defending the player** — hostile mob near the player.
3. **Current task** — the head of the task queue.
4. **Following** — default when the queue is empty.

A higher priority pre-empts a lower one. The interrupted task stays in the queue and resumes once the higher-priority behavior finishes (e.g. collecting wood → zombie → fight → back to collecting).

A bot that has **stalled** — a pathfinder goal not reached and not a block further for 20 s (`src/movement/stuckWatch.js`) — gets one rung of the escape ladder (`ESCAPE`, `src/behaviors/escape.js`) after safety, a fight and food, and before the task or following: replan (the behavior simply starts over) → back off (a second of walking back and jumping) → the nearest open spot 3+ blocks away (companion movements: natural terrain only) → dig up until the head is under the sky (mining movements, only with a pickaxe) → say where it is stuck and stop trying there. Each stall within 4 blocks of the last climbs one rung (forgotten after 10 min). For 2 minutes after a rung the behavior that starts over doesn't repeat what it already said.

A creeper standing in the way would make that a loop: the bot runs from it, resumes the task, walks back into it and runs again. In game it did this 75 times in eight minutes, shouting "Uciekam!" each time (1.11). So "Uciekam!" is said once per mob per 30 s. If the bot runs from the same creeper again within 30 s, it **waits** (`WAIT`, standing still with its reflexes on) instead of resuming the task or following, and says once that a creeper is in its way. The wait ends when the creeper is gone or more than 24 blocks away, after 90 s (one more try), or on any new order (`src/tasks/creeperAvoidance.js`).

Distance alone was not enough: in caves the creeper was in the next corridor, 7.7 blocks away through the rock, and the bot waited for a creeper the player couldn't see. Creepers within 8 blocks and hostiles within 8 blocks of the bot now count only when nothing solid stands between the bot's eyes and the mob's feet or head (`inSight` in `src/world/world.js`, a block raycast). Behind blocks, a mob counts only within 4 blocks. A mob near the owner and a warden (which senses vibrations) count as before. Every flight from a creeper is logged with both positions and whether the creeper was in sight.

**Shut in at home, the bot leaves the mobs outside alone** (`src/world/shelter.js`; added 22.11 at the maintainer's request). In game it kept shouting "Uciekam, bo zombie jest za blisko" at zombies behind the house wall (within 4 blocks counts even behind blocks) and ran outside into them. Within 32 blocks of a home ("tu jest dom", any number), the bot looks at the space it stands in. It spreads out from its feet and head cells through every block a mob could get through: air, water, plants, ladders, and doors, gates and trapdoors that stand open. A closed door is wall, as are glass and fences. If that space stays within 20 blocks and 4096 cells and every block of it is loaded, the bot is shut in. Then hostiles, creepers and wardens outside that space don't count as threats near it. Nor do they count near the owner when the owner is in the same room. A mob inside the room (an open door, a basement open to a cave) still counts, and so does any mob that hurts the bot (`src/tasks/attackers.js`). The look is redone at most once a second, or as soon as the bot steps out of the room. An open door means no shelter, and the bot reacts as anywhere else.

The bot digs no holes round a home either (`src/movement/homeGround.js`; added 22.11 at the maintainer's request). It had dug staircases to ore under the house, and mobs spawned in them. Within 24 blocks sideways of any home, at any depth, pathfinder breaks no terrain, and Collect takes nothing there but a tree's logs. The ground within 16 blocks of the mine stays open. Escaping a pocket (the `safeSpot` and `digUp` rungs) may dig home ground: on 4.12 Follow led the bot up an old tunnel under the house into a dead end, one block of dirt from every way out, and both rungs found no way. A behavior that finds no way at all and stands waiting with no goal (Follow, ComeHere) reports it (`stuckWatch.noWay()`), so the ladder still climbs; and `digUp` ends only with nothing solid in the 3 blocks over the head — sky light from the side had stopped it in a ditch under a block of grass.

A hostile mob that hurts the bot counts as a threat near the bot even when it is further than 8 blocks or out of sight. Before this, a skeleton shooting from 12 blocks wasn't a threat at all, and the bot stood there and took the arrows. `entityHurt` names who caused the damage, and for an arrow that is the archer. The mob counts for 10 s after its last hit and only within 16 blocks (`src/tasks/attackers.js`). The bot runs from a mob until it is 16 blocks away, so a threat further than that would be fled from again on every tick. What the bot does about the mob is decided as for any threat near the bot. Armed and armored, it fights, and with a bow when it can't reach the mob (below). Otherwise it runs from archers. Neutral mobs, players and damage with no cause are ignored.

The player's order beats the bot's fear of creepers. After "chodź za mną" or "do mnie" the bot stops running from a creeper and goes past creepers for 60 s. During that time it doesn't wait for one in its way, and it runs only from a creeper within 4 blocks (one lights up at 3). Any other order ends this sooner. None of this applies while the bot's health is at 5 hearts or less (`LOW_HEALTH`). At 1.6 hearts and starving, it answered "przyjdź do mnie" and a creeper's blast from 4 blocks killed it (1.11).

With a shield (in the off-hand or only carried), the bot **blocks** a creeper instead of running from it (`BLOCK`, `src/behaviors/block.js`; added 20.11 at the maintainer's request). It stops, puts the shield in the off-hand if it isn't there, faces the creeper and raises the shield. A shield takes a creeper's whole blast from the front ([research.md](research.md#shields)), so this applies at any health. The shield stays up until the creeper blows up, goes more than 10 blocks away, or 15 s have passed. Then the bot carries on along paths that keep clear of the creeper, as after running from one. It never waits for a creeper it can block. It says "Creeper! Zasłaniam się tarczą." once per creeper per 30 s. If the 15 s run out and the creeper never came (across water, say), that creeper counts only within 4 blocks for the next 90 s or until a new order. The cost is that the creeper blows up where the bot stands, so the blast destroys blocks. Running away mostly avoided that. A warden is still run from.

A fight with a hostile mob the bot can't get to (on a ledge, across water or a ravine, behind a fence, or while pathfinder is still looking for a way) goes on with a **bow or crossbow** if the bot has one and arrows (`src/behaviors/rangedFallback.js` inside `Attack`; added 20.11 at the maintainer's request). The bot switches after 3 s without coming a block closer than its closest yet, if the mob is out of sword reach (3.5 blocks) and in sight. It lets go of the chase and shoots from where it stands, saying once "Nie dojdę do niego, strzelam z łuku." It takes the sword again when the mob comes within reach, is out of sight for 2 s, or the arrows run out. Getting stuck again brings the bow out again after another 3 s. The weapon is a loaded crossbow first, then a bow, then a crossbow (`src/items/archery.js`: one shot, with the arc of the arrow). Animals are always hunted on foot, because an arrow over a fence leaves the meat where the bot can't get it. This happens only in fights already chosen by the rules above. A bot without armor still runs from archers, and one without a sword or axe runs from everything.

## Task queue

- Each entry is one action from the vocabulary plus parameters, e.g. `{ action: 'COLLECT', item: 'log', count: 16 }`.
- A single command usually produces one entry; the LLM can produce several (a "scenario").
- The queue keeps the order (`src/tasks/taskQueue.js`): a new command replaces the task, giving or putting on armor is done in between and the task waits behind it, the same long job said again goes on with its progress, and what a finished job wants next (`followUps`, storing and surveying at home) goes first. When tasks come and go is the task manager's (`src/tasks/taskManager.js`).
- Every behavior is **interruptible** (has `stop()`) and, where it makes sense, **resumable** (keeps its progress, e.g. logs collected so far).
- Every behavior extends `Behavior` (`src/behaviors/behavior.js`), which spells out what the task manager calls (`start`, `update`, `stop`) and reads (`done`, `task`, `target`, `opponent`, and once done `failed`, `needsPlan`, `followUps`, `staysAfter`, `arrivedHome`, `timedOut`), and switches pathfinder movements for it, putting the companion's back when it ends or is stopped. One that does a piece of work and finishes is a `Job` (`src/behaviors/job.js`): an async `run()`, `cleanUp()`, failures said and kept for a plan's repair (`fail()`). A `ContainerJob` opens chests and furnaces through `open()`, with a time limit; a window that opens too late is closed, not left open behind the bot.
- `stop` clears the queue and stops all behaviors immediately.
- A command that has to wait behind fleeing, fighting or eating is acknowledged at once with the status ("Walczę z potworem: fantom. Potem dalej: idę do domu."): without it, "Wróć do domu" during a fight went unanswered for 26 s and the player said it three times (Nov 2).
- On death or respawn the queue is reset and the bot reports what it was doing.

## Autonomy

Besides reacting to commands, the bot watches the game state (nearby entities, health, food, distance to the player) and reacts on its own. This uses a separate set of Basal questions from the command tree — "should the current task be interrupted, and with what?" — sharing the same action vocabulary. See [command-tree.md](command-tree.md#autonomy-is-a-separate-tree).

Models are queried only on a new command or a meaningful state change, never every tick.

## LLM

Decided in Oct 2026. The single-call fallback is implemented (`src/decision/llmFallback.js`); the agent loop is not.

**Fallback** (Oct 2026). A sentence that neither Basal nor the rules turned into a command (the fragment joiner's `none`) goes to the LLM with a short game state (what the bot is doing, health, food, day/night). Ollama's `format` constrains the answer to `{ for_bot, action, command, say }`:

- `for_bot` false — room talk: nothing happens and nothing goes to the chat. Listening is always on, so this is most of what reaches the LLM.
- `action` — one leaf or `NONE`, with `command`: the action written as a short Polish command ("zbierz 16 drewna"). **The rules must read that command as the same action**: Bielik answered "Idź nakarmić owce" with `ATTACK_NEAREST` / "nakarm owce", which no rule reads as an attack, so it is dropped. **What the command names must be in the player's words, and the parameters come from those words** (the rules' parsers run on the player's sentence): the model maps the verb, the object and count are the player's. In game Whisper's garbled "Susty, zroję." had become "zrób 16 drewna" (the bot made planks) and "Zrób tutaj większą dziurę." "wykop więcej ziemi"; both are dropped now. The price: "Jestem głodny" → "daj mi chleb" is dropped too. A negated sentence never becomes an action (except `STOP`), as with Basal and the rules.
- `say` — used only without an action (an answer, a joke, "I can't build yet"); with an action the behavior speaks for itself, and the model's words next to it were promises or guesses ("Mam 18 jedzenia" from the food bar). A reply with a first-person action verb not preceded by "nie" ("Już tam idę.", "Zacznę kopać kamień.", "Może zrobimy ją razem?") is dropped too: Bielik promised actions it didn't take, against the prompt. So is a deed claimed without an action — "oto…", "trzymaj…", or a first-person past tense ("Wyjąłem…", "Dałem ci…"): in game "Wyciągnij ze swojej skrzyni dwie rzeczy" got "Oto 2 przedmioty z mojej skrzyni." and nothing happened (Nov 2). Leading `/` is stripped (the bot is op, a reply must never run as a command) and it is cut to one 200-character line. Everything `say` sends is also put on one line, and no 256-character piece of it may start with `/` (`src/chat.js`): mineflayer sends each line and each 256 characters separately, and a plan's steps are the LLM's words too.
- **Recipes come from the game, not the model** (`RECIPE`, Nov 2026): Bielik made a repeater "from redstone and energy" and a composter "from 4 planks and…". "Jak zrobić kompostownik?", "z czego się robi…", "przepis na…" are the rules' `RECIPE` (Basal isn't asked, it has no such option), which the LLM may pick too; the bot answers from minecraft-data at once, the work goes on ("Kompostownik: 7× płyta (dowolny rodzaj), na stole rzemieślniczym.", `src/behaviors/info.js`). As it only answers, the LLM's `RECIPE` may take its item from the talk ("Jaki jest skład?" after the question), unlike every other action. Items also match by the game's one-word id ("repeater", "hopper"), as players say them.
- One action at most: the task manager runs one command task at a time, so scenarios of several steps wait for the agent's plan executor ([agent.md](agent.md)).
- An answer arriving after a newer command ran ("stój" while the LLM was thinking) is dropped. Unreachable LLM → the bot carries on as before. The model is loaded when the bot starts and kept loaded (`keep_alive: -1`).
- **Recent conversation** (`src/decision/dialogue.js`, Nov 2026, at the maintainer's request): the LLM gets the last exchanges with the player — at most 12 turns, none older than 5 minutes — between the game state and the sentence, so "Jak go szukasz?" after "Ile masz węgla?" / "Nie mam węgla." is about the coal, and a joke can be followed up. Everything the bot says goes in, and what the player said that was meant for the bot (a command the rules or Basal understood, or one the LLM took as `for_bot`); room talk stays out. Kept in memory only, across reconnects but not restarts.

On 12 trial sentences with Bielik 11B: room talk (4) stayed quiet, "Przynieś mi trochę drewna" → `COLLECT`, "Potrzebuję nowego kilofa" → `CRAFT`, "Uważaj, za tobą jest zombie!" → `ATTACK_NEAREST`, a joke and "ile masz życia?" answered from the state, building and feeding refused in words. ~1.3–2 s per sentence (the first ~3 s), slower than the 0.35 s of a bare short answer: the prompt carries the whole action list. First evening in game (Oct 31, 14 sentences in `logs/commands.jsonl`): jokes, refusing to build and "Przejdź do domu" → `GO_HOME` worked, noise stayed quiet; the promise and the two garbled actions above led to the checks.

**Local only.** The LLM runs in Ollama on the bot PC. A cloud API (Claude) was considered — much better planning and Polish than a local 8B, and cheap — but rejected for privacy: listening is always on, so ordinary conversation in the room gets transcribed, Basal doesn't match it to a command, and exactly that text would be the LLM's input. Today nothing leaves the LAN, and it stays that way. Running Claude Code through a shell was rejected as well: seconds of start-up per call, and it is an agent with shell access while its prompt would carry game chat that other players write. The LLM sits behind one interface, so the backend stays swappable and local models can be compared on the same test set.

**Model.** Ollama on the RTX 3060, Q4_K_M, `num_ctx` 2048–4096. Measured in Oct 2026 with `nvidia-smi`, no Minecraft client on the bot PC: the desktop (0.8 GB), Basal (1.9 GB after the first commands) and Whisper large-v3-turbo (1.1 GB after a real transcription) leave 8.2 GB. Bielik 11B v3.0 Q4_K_M (`hf.co/speakleash/Bielik-11B-v3.0-Instruct-GGUF:Q4_K_M`) loads entirely on the GPU next to them: 6.7 GiB at `num_ctx` 2048 (1.4 GB stays free), 7.1 GiB at 4096 (1.0 GB free). It generates ~43 tokens/s and reads the prompt at ~400 tokens/s: a short JSON answer takes ~0.35 s, a 5-step plan ~5 s. Loading takes ~9 s, so the model stays loaded. A loaded, idle LLM costs Basal nothing (~235 ms per command either way); while the LLM generates, Basal takes ~620 ms (one GPU), still inside its 1.5 s timeout.

The player plays on the server PC (pc1), so the game client doesn't share this GPU: **up to 11B Q4 fits.** At least ~0.5 GB must stay free; on overflow Windows spills into system RAM rather than failing, and the LLM slows down. Candidates to compare: Qwen3 (4B/8B) for planning, Bielik (11B, 4.5B) for Polish speech. If it's tight: `num_ctx` 2048, KV cache in q8_0 (not measured), IQ4_XS (6.0 GB for 11B) or a smaller model. Should the game client ever move to the bot PC (~2–3 GB), only ~5–6 GB is left: 11B doesn't fit, 8B Q4 (~5.5–6 GB with KV cache) is borderline, ~4B is safe — measure while playing.

**Hardware.** The server PC has a GTX 1060 6 GB (Pascal, compute capability 6.1) that also renders the player's game. Basal runs on it with PyTorch cu126 and `--dtype float16` (~1.6–1.9 GB), but at ~630–800 ms per command against ~160 ms on the 3060, so it stays on the 3060 ([basal-experiments.md](basal-experiments.md#9-on-a-gtx-1060-6-gb)). Whisper runs on GTX 10xx with `int8` (`voice/speech.py` falls back to it) and is the part to move there if the 3060 runs short: it frees ~1 GB for the LLM, at an estimated ~0.1–0.3 s more per command (not measured yet).

**Agent loop** for commands that need several steps ("zrób mi kilof"). The design has since grown into a recursive planner with plans in files that can be put aside and resumed — [agent.md](agent.md); the loop below is its core:

```
command → [LLM: plan] → 3–5 short steps described in words
           │
           ▼  each step only when the previous one finished:
   [LLM: step + current game state + result of the previous step] → leaves (JSON schema) → task queue
           │
           ▼  a leaf failed → [LLM: repair] (1–2 tries) → otherwise the bot says it can't do it
```

- Expanding a step only when it is next is the point of the loop: it sees the inventory, position and whether the last step worked.
- Every step returns leaves only, constrained by Ollama's `format` (JSON schema) and validated again in the bot.
- What code can compute, code computes: e.g. `CRAFT(item)` resolves the recipe chain itself (`bot.recipesFor`); the LLM picks goals, not sub-steps. Short plans and a few examples in the prompt make up for a small model.
- The agent is just another source of tasks: priorities pre-empt it as usual, `stop` clears its plan as well as the queue, and a new command from the player abandons the plan (superseded in [agent.md](agent.md#putting-plans-aside-and-picking-them-up-again): it suspends the plan, and "kontynuuj plan" resumes it).
- Each call takes ~1–3 s; the next step is computed while the bot works on the current one. The bot says "Muszę się zastanowić…" when it starts.
- What the agent can do is bounded by the leaves: crafting, smelting and placing leaves matter as much as the loop.

Build order: first the single-call fallback (one request → scenario), which brings the prompt, schema and validation; then the loop on top of it.

## Environment

- **Minecraft server** — a separate PC on the LAN, vanilla Java, `online-mode=false` (the bot has no Microsoft account; the server is never exposed to the internet), port 25565/TCP open for the private network. Pinned to 1.21.11 (requires Java 21). Everyone plays Java Edition. Details and setup: [server.md](server.md).
- **Server PC** — also the player's PC: the Minecraft client, microphone and speakers are here. GTX 1060 6 GB (compute capability 6.1), 16 GB RAM.
- **Bot PC** — RTX 3060 12 GB (compute capability 8.6), i5-11400F 6C/12T, 16 GB RAM. Runs the bot, Basal, Whisper and the LLM. The player plays on the server PC (pc1), where the microphone and speakers are (`roles` in `config.json`, see [Machines](#machines)).

## Resource budget

Values marked *measured* come from `nvidia-smi` / Task Manager on the bot PC (Oct 2026, Basal, Whisper and Ollama loaded together, no Minecraft client); the rest are estimates.

| Where | Component | Usage |
|---|---|---|
| Bot PC GPU (12 GB) | Windows desktop | 0.8 GB *measured* |
| | Minecraft client (not here in our setup — the player plays on pc1) | ~2 GB (spikes +0.5–1 GB with high render distance) |
| | basal-omni-pico (eager) | 1.6 GB loaded, 1.9 GB after the first commands *measured* (basal-1.5-mini in `fast-nocompile` took ~8 GB) |
| | Whisper large-v3-turbo (int8_float16) | 1.1 GB *measured* (small: ~0.4 GB), ~0.26 s per short command (small: ~0.11 s) |
| | LLM (later) | Bielik 11B Q4_K_M: 6.7 GiB at `num_ctx` 2048, 7.1 GiB at 4096 *measured*; ~4B Q4 ~3–4 GB, 8B Q4 ~5.5–6 GB |
| Bot PC RAM (16 GB) | Windows + browser | ~4 GB |
| | Minecraft client (not here in our setup) | ~4 GB |
| | `basal-serve` process | 1.7 GB *measured* |
| | Bot (Node.js) | ~0.2 GB |
| Server PC GPU (6 GB) | Minecraft client | ~1.3–1.4 GB idle *measured*, spikes with high render distance |
| | Whisper (int8), if moved | ~1 GB (not measured) |
| Server PC RAM (16 GB) | Minecraft server (`-Xmx3G`) + client | ~7 GB |

Decisions:

- **Basal on GPU.** On CPU a decision takes ~0.5–2 s — too slow for combat. `fast` mode needs sm80+; if it doesn't run on Windows, use WSL2 or `llamacpp` mode.
- **Whisper on the GPU** (changed from CPU after the first in-game test: ~1.3 s per command on the CPU felt too slow, the GPU takes ~0.12 s). The Minecraft client runs on the player's PC in our setup, so the bot PC's 12 GB VRAM has room. Since Oct 2026 the default is `large-v3-turbo` (~0.26 s, ~1 GB VRAM): `small` misheard short commands; `voice.whisperModel` switches back, and `npm run play` downloads whichever model is set.
- **LLM up to 11B Q4: it fits next to Basal and Whisper** (measured: 1.0–1.4 GB stays free), since the game client runs on pc1. Larger than 11B doesn't fit; with the client on the bot PC it would be ~4B (8B Q4 if measured headroom allows). Local only — see [LLM](#llm).
- **RAM is the tighter limit.** Don't run the Minecraft server on the bot PC.
