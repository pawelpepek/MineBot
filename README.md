# MineBot

A local, voice-controlled companion bot for Minecraft Java Edition, taking commands in Polish. The bot joins a server as a separate player, follows the player, defends them, carries out simple tasks (e.g. collecting wood) and answers by voice. All AI models run locally — no cloud, no API costs.

> Status: stages 1–2 done and play-tested — a rule-based companion controlled by game chat or voice, answering by voice, that can also mine. Next: stage 3, decisions with Basal.

## Architecture

```
Microphone ──(push-to-talk)──▶ Whisper (STT) ──▶ command text
                                                     │
                                                     ▼
                                   command tree (basal-omni-pico)
                                   category → action, or UNKNOWN
                                         │               │
                                         │               ▼
                                         │      small LLM (fallback):
                                         │      spoken reply or a scenario
                                         ▼               │
                       Node.js bot: task queue, priorities, safety rules
                                         ▼
                Mineflayer + pathfinder / pvp / collectblock
                                         ▼
                          Minecraft Java server (LAN)

                  Replies: pre-recorded clips / Piper TTS + game chat
```

Principle: **the model decides, the code executes.** Models only pick from a closed list of actions; Mineflayer carries them out. Critical reactions (`stop`, low health) never wait for a model.

| Component | Role | Technology |
|---|---|---|
| Bot | game connection, task queue, behaviors | Node.js, [Mineflayer](https://github.com/PrismarineJS/mineflayer), `mineflayer-pathfinder`, `mineflayer-pvp`, (planned) `mineflayer-collectblock` |
| Decisions | command classification, reacting to the situation | [basal-omni-pico](https://huggingface.co/Remek/basal-omni-pico) (0.8B, PL/EN) via `basal-serve` |
| Speech in | voice → text | Whisper (`faster-whisper`, `large-v3-turbo`, GPU) |
| Speech out | bot replies | pre-recorded clips, Piper TTS |
| LLM | commands Basal and the rules missed, answers, jokes (compound commands later) | local model via Ollama, up to 11B Q4 (e.g. Bielik 11B / Qwen3 4B–8B) |

## Documentation

- [Work plan](doc/plan.md) — tasks per stage with done criteria and progress.
- [Architecture](doc/architecture.md) — processes, layers, priorities, task queue, environment, resource budget.
- [Command tree](doc/command-tree.md) — how Basal classifies commands, action vocabulary, LLM fallback, parameters, evaluation.
- [Voice](doc/voice.md) — push-to-talk and Whisper, voice replies, jokes.
- [Server](doc/server.md) — server requirements, Windows setup, test server for development.
- [Research notes](doc/research.md) — Basal models, prior art, Mineflayer findings, hardware checks.

## Requirements

- Minecraft Java Edition. A vanilla server on the LAN with `online-mode=false`, pinned to version 1.21.11 — see [doc/server.md](doc/server.md).
- Bot PC: Node.js 24, Python (for Basal and Whisper), NVIDIA GPU with compute capability 8.0+ for Basal's fast mode. Developed on an RTX 3060 12 GB / 16 GB RAM.

## Roadmap

1. **Rule-based bot** — in-game chat commands: follow me, stop, come back, fight mobs. No AI.
2. **Voice** — push-to-talk → Whisper → command; replies from pre-recorded clips.
3. **Basal** — the command tree and situational decisions; compared against the rules from stage 1.
4. **Skills and LLM** — resource gathering, LLM fallback and scenarios, Piper for dynamic replies, jokes.

Every stage ends with something playable. Task breakdown and progress: [doc/plan.md](doc/plan.md).

## Getting started

1. Set up the server — see [doc/server.md](doc/server.md).
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy `config.example.json` to `config.json` and fill in the server address and player names.
4. Start the bot (Ctrl+C disconnects it):
   ```bash
   npm start
   ```

Lint with `npm run lint` ([standard](https://standardjs.com/) style), unit tests with `npm test`.

### One start for every PC

MineBot's parts can run on different PCs: the Minecraft server, the bot, the microphone (voice service), Whisper, Basal and the LLM. Say in `config.json` which PC runs which, and `npm run play` on either PC installs what's missing and starts everything, everywhere, with all output in one window (and in `logs/play.log`, the previous run in `play.1.log`); Ctrl+C stops it on all PCs (the Minecraft server keeps running in its own window).

```json
"machines": {
  "pc1": { "name": "Komputer 1", "host": "192.168.1.20" },
  "pc2": { "name": "Komputer 2", "host": "192.168.1.21" }
},
"roles": { "server": "pc1", "microphone": "pc1", "whisper": "pc2", "bot": "pc2", "basal": "pc2", "llm": null },
"agent": { "port": 8766, "token": "<a long random password>" }
```

Moving a part is a one-word change, e.g. `"whisper": "pc1", "basal": "pc1"`. `null` turns a part off (`basal: null` → the rules decide, `microphone: null` → no voice, `llm: null` → no Ollama). The addresses between the parts (`voice.remote`, `voice.botHost`, `voice.recognizeOn`, `decision.basalUrl`, `server.host`) follow from the roles — don't set them. Details: [doc/architecture.md](doc/architecture.md#machines).

Once per PC:
1. Node.js 24, Git, the repo, `npm install`.
2. The same `config.json` on both PCs (copy it; at least `machines` and `agent` must match). `agent.token`: at least 16 characters, not the example one. The other PC takes the roles and game settings from the PC you run `npm run play` on, but `server.path` and the models from its own `config.json` — it warns when they differ.
3. In an administrator console, so the firewall rules can be added:
   ```bash
   npm run agent:install
   ```
   This starts the MineBot agent hidden at every logon; through it `npm run play` on one PC starts the other PC's part. It runs only MineBot's own services, and only for whoever proves to know `agent.token` — the token itself never crosses the network.
4. On the PC with the Minecraft server, the first time: `npm run setup` there — the server setup asks you to accept the Minecraft EULA.

Then, on either PC:
```bash
npm run play
```
The first start installs Python 3.12 environments, PyTorch, the CUDA libraries and the models (several GB). `npm run setup` only installs, `npm run play -- --no-setup` skips the check. The other PC must be on and logged in.

### Panel

Instead of `npm run play`, a window to start and stop each part on its own:
```bash
npm run panel
```
`npm run panel:install`, once on each PC, adds a "MineBot" shortcut (a grass-block icon) to the desktop and the Start menu that opens it without a console. The panel shows every service (Minecraft server, Basal, LLM, bot, Whisper, microphone) with its state and the PC that runs it. You can change that PC there (`roles`), start and stop the services one by one or all at once, pick the microphone from the list of the microphone PC's devices (with a 4-second level test), and set the listening mode, the push-to-talk button, the threshold, headphones and the models. A chart shows each PC's GPU load and VRAM over the last 5 minutes (`nvidia-smi`). Changes go to `config.json`. A running microphone restarts at once with the new settings; other services show "zmiany po restarcie". Closing the window stops MineBot on every PC, like Ctrl+C in `npm run play`; the Minecraft server keeps running. The server stops only with its own Stop button, which asks first and types `stop` into its window, so the world is saved. That works for a server started by the panel or `npm run play`. The other PC is reached through its agent, as with `npm run play`, and only one of the two can use it at a time. Output also goes to `logs/panel.log`. The window is Edge in app mode with its own profile; `npm run panel -- --no-window` only prints the address. `"panel": { "port": 8767 }` in `config.json` changes the port (127.0.0.1 only).

### Voice

The voice service runs on the PC where you play — it needs your microphone and speakers. That can be the bot's PC or another one on the LAN (see [Bot and player on different PCs](#bot-and-player-on-different-pcs)). It needs Python 3.12 — faster-whisper and Piper have no packages for newer versions yet.

1. Create its environment (once):
   ```bash
   py install 3.12
   ```
   ```bash
   py -3.12 -m venv voice/.venv
   ```
   ```bash
   voice/.venv/Scripts/python -m pip install -r voice/requirements.txt
   ```
2. Optionally pre-render the bot's replies (otherwise each is rendered the first time it's said):
   ```bash
   voice/.venv/Scripts/python voice/generate_clips.py
   ```
3. Check which microphone hears you — speak while it runs, then put the best device into `config.json` → `voice.inputDevice`:
   ```bash
   voice/.venv/Scripts/python voice/mic_check.py
   ```
4. Start the bot and the voice service together:
   ```bash
   npm run play
   ```
   Just speak a command — the service listens all the time and picks out commands; anything else is ignored. The first start downloads the Whisper and Piper models (~550 MB into `voice/models/`).

Settings in `config.json` → `voice`:

| Key | Default | |
|---|---|---|
| `mode` | `"always"` | `"always"`: listens all the time; `"push-to-talk"`: only while `pushToTalkKey` is held (the bot then also says when it didn't understand) |
| `pushToTalkKey` | `"mouse"` | what to hold in push-to-talk mode: `"mouse"` either side mouse button, `"mouse4"` the back one, `"mouse5"` the forward one, or a keyboard key (`"v"`) |
| `inputDevice` | `null` | microphone number or name from `mic_check.py`; `null` = system default |
| `headphones` | `false` | `true` keeps listening while the bot talks; with `false` the mic is ignored then, so it doesn't hear itself from the speakers. Only with headphones — from speakers the bot would take its own replies for commands |
| `vadThreshold` | `0.0015` | minimum loudness that counts as speech; raise it if the bot reacts to noise |
| `remote`, `botHost`, `token`, `recognizeOn` | `false`, `"127.0.0.1"`, `null`, `"here"` | voice service on another PC — see below |
| `whisperModel`, `whisperDevice` | `"large-v3-turbo"`, `"auto"` | Whisper model (`small`, `medium`, `large-v3-turbo`, … or a Hugging Face repo id); `npm run play` / `npm run setup` downloads it into `voice/models/whisper/` when it changes. On the CPU use `small`: the large ones are too slow there. `auto` = GPU when the CUDA libraries are installed (`voice/requirements-gpu.txt`), else CPU |
| `piperVoice`, `port`, `enabled` | | reply voice, link port, voice on/off |

What the voice service heard is shown in your game chat, in gray, only to you (`[głos] chodź za mną`; `(?)` when it wasn't a command).

**GPU:** on an NVIDIA card recognition takes ~0.1 s instead of ~1.3 s on the CPU (RTX 3060 vs i5-11400F, Whisper small; `large-v3-turbo` ~0.26 s on the GPU). Install the CUDA libraries (~2 GB) into the venv on the PC that recognizes speech:
```bash
voice/.venv/Scripts/python -m pip install -r voice/requirements-gpu.txt
```

#### Bot and player on different PCs

With `machines` and `roles` in `config.json` all of this is set up and started by `npm run play` — see [One start for every PC](#one-start-for-every-pc). Below is the manual way.

When the bot runs on one PC and you play on another, the voice service runs on **your** PC (microphone, speakers) and connects to the bot over the LAN, with a shared password (`voice.token`, at least 16 characters; both sides prove they know it, so it never crosses the network). Speech can be recognized on the bot's PC — use that when it has the better GPU/CPU: your PC then only records and plays.

On the **bot's PC**: the voice venv with the GPU libraries (steps above), and in `config.json`:
```json
"voice": { "remote": true, "token": "<a long random password>" }
```
and allow the link through the firewall (PowerShell as administrator; `<player-PC-IP>` is your PC's address):
```powershell
New-NetFirewallRule -DisplayName "MineBot voice" -Direction Inbound -Protocol TCP -LocalPort 8765 -RemoteAddress <player-PC-IP> -Action Allow
```
Start with `npm run play` — it starts the bot and the speech recognizer (`voice/recognizer_service.py`).

On **your PC**: the repo, Python 3.12 and the voice venv (steps 1–3 above; no GPU libraries needed), and in `config.json`:
```json
"voice": { "botHost": "<bot-PC-IP>", "token": "<the same password>", "recognizeOn": "bot" }
```
Then start the voice service:
```bash
voice/.venv/Scripts/python voice/voice_service.py
```

### Basal

Commands are understood by [basal-omni-pico](https://huggingface.co/Remek/basal-omni-pico) on the bot's PC (NVIDIA GPU, ~1.6 GB VRAM, ~120 ms per command), with the keyword rules as a fast path for "stój" and as a fallback when Basal is unsure (confidence < `decision.threshold`) or not running. Without Basal the bot works on the rules alone.

On the bot's PC (needs Python 3.12; ~3 GB of PyTorch with CUDA):
```bash
py -3.12 -m venv basal/.venv
```
```bash
basal/.venv/Scripts/python -m pip install torch==2.11.0 --index-url https://download.pytorch.org/whl/cu128
```
```bash
basal/.venv/Scripts/python -m pip install "basal @ https://github.com/rkinas/basal/archive/refs/tags/v2.4.0.tar.gz"
```
`npm run play` then starts `basal-serve` too (the model downloads into `basal/models/` on first start). In game, what the voice service heard is followed by who decided: `[basal 0.91]` or `[reguły]`.

Settings in `config.json` → `decision`: `engine` (`"basal"` or `"rules"`), `basalUrl`, `basalModel`, `threshold` (0.6), `startBasal`.

### LLM

What neither Basal nor the rules understood goes to a local LLM in [Ollama](https://ollama.com) (by default Bielik 11B Q4, ~7 GB VRAM). It answers in words ("Nie umiem jeszcze budować.", a joke, health from the game state) or picks one command, which the rules must read the same way before it runs; room talk stays quiet. It never leaves the LAN. Give it a PC with `roles.llm`: `npm run setup` installs Ollama there and `npm run play` starts it and pulls `llm.model`. Without `roles`, set `llm.url` (e.g. `"http://127.0.0.1:11434"`). In game the decision shows as `[llm]`.

Settings in `config.json` → `llm`: `model` (an Ollama name or `hf.co/…` GGUF), `numCtx` (4096), `port`, `url`.

### Commands (chat or voice)

Only the player named `owner` in `config.json` can give commands. The bot ignores everything that isn't a command — in push-to-talk mode it answers "Nie rozumiem." instead.

A command cut in two by a pause still works: "Zbierz szesnaście" … "żelaza". When it's unclear what to collect or give ("zbierz szesnaście", "daj mi"), the bot asks and waits 20 s for the rest; pieces that aren't a command on their own are joined with the next one said within 3 s (up to three). A full command said on its own always wins. "Nie," with a pause after it takes back what you said before ("Nie, przyjdź do mnie." comes); "nie" straight before a command still forbids it ("nie atakuj").

| Say | Bot |
|---|---|
| `chodź`, `za mną` | follows you |
| `chodź tu`, `do mnie`, `wróć` | comes to where you stand |
| `idź tam`, `chodź tam`, `stań tam` | walks onto the block you look at (up to 64 blocks, while it sees you) and waits there; `chodź` makes it follow again |
| `zostań`, `czekaj` | waits in place |
| `stój`, `stop`, `przestań` | stops everything at once, waits, doesn't pick fights for 10 s |
| `broń mnie` | follows and defends you |
| `atakuj`, `zabij` | attacks the nearest hostile mob |
| `zabij świnkę`, `upoluj krowę`, `atakuj szkieleta` | goes for the nearest mob of that kind (32 blocks); after an animal it walks onto where it fell, for the meat. Only animals kept for food (pig, cow, sheep, chicken, rabbit) and hostile mobs can be named — never wolves, cats, horses, villagers or golems, and never a mob with a name tag |
| `szukaj jedzenia`, `zdobądź mięso` | hunts the nearest animal kept for food and picks up the meat |
| `strzelaj z łuku`, `strzel do szkieleta` | shoots arrows at the named mob or the nearest hostile one (40 blocks), raising the bow for distance, until it is dead, out of range, or the arrows run out; needs a bow and arrows |
| `uciekaj` | runs away from the nearest hostile mob |
| `weź to`, `podnieś`, `łap` | picks up the nearest item lying on the ground (8 blocks) |
| `zbierz 16 drewna`, `wykop węgiel`, `zetnij drzewo`, `nakop 10 kamienia`, `znajdź żelazo`, `szukaj diamentów`, `szukaj wszystkich rud`, `wykop cenne rudy` | mines a resource until it has that many more (default 4–16); see below |
| `zbierz plony`, `pozbieraj jedzenie z grządek`, `zbierz zboże i posiej`, `obrób grządki` | harvests the ripe crops on farmland, looking 10 blocks around itself after every crop, so it works its way along the field until nothing ripe is left near it (never more than 32 blocks from where you asked) — wheat, carrots, potatoes, beetroots, only at their last growth stage — picks up what they drop and plants each one back from its inventory: "Zebrałem 23 pszenicy, posiałem 20." (or "Nic jeszcze nie dojrzało."). Young crops, farmland and everything else it leaves alone; it never jumps or drops onto farmland (that tramples it) and never bridges the water channels. Fights interrupt it and it carries on afterwards |
| `daj mi rudy` | gives you the ores and valuables `jakie masz rudy?` lists (raw iron and gold, diamonds…); in the middle of a task it comes, hands them over and goes back to the task — so do `daj mi …` and `załóż zbroję`, while questions (`co masz?`, `ile masz…?`, `co robisz?`) are answered without stopping it at all |
| `przynieś 16 skóry`, `przynieś skórę` | goes looking for cows and wild horses in widening rings (up to 200 blocks, 10 minutes), kills them, and brings you the leather; never a named animal, a calf or a tamed horse |
| `daj mi drewno`, `daj mi pochodnie`, `daj mi wszystko` | comes to you and throws you that resource or item — or everything except what it wears, armor, shield, weapons, tools and 16 pieces of food |
| `co masz?`, `pokaż ekwipunek` | says how many kinds of items it carries and lists them — only to you, coloured by kind (blue gear, gold valuables, green food, gray common blocks) with a legend — leaving out junk (flowers, seeds, cobwebs…) and what it wears |
| `co robisz?`, `czym się zajmujesz?` | says what it is busy with — "Szukam żelaza, mam już 5 z 16.", "Walczę z potworem: szkielet. Potem dalej: szukam żelaza…", "Idę za tobą." — without stopping it |
| `masz chleb?`, `ile masz kilofów?` | what it has of any item, by its name in the Polish game: "Mam: chleb (3)." / "Nie mam: chleb." |
| `ile masz żelaza?` | how much of one resource it has — raw, ore and ingots together: "Mam 9 sztuk żelaza." |
| `jakie masz rudy?`, `masz jedzenie?`, `jakie masz inne przedmioty?` | the same for ores and valuables, food, or everything else; "Nie mam jedzenia." when there is none |
| `zrób pochodnie`, `zrób 16 pochodni`, `zrób kilof`, `zrób skrzynię` | crafts the item and everything on the way from what it carries — logs → planks → sticks → pickaxe; "zrób kilof" makes the best pickaxe it can. Bigger recipes use the nearest crafting table within 32 blocks, or it makes one and puts it down next to itself. What it lacks it names instead of starting: "Do zrobienia: żelazny kilof brakuje mi: sztabka żelaza (3)." It doesn't smelt yet |
| `przetop żelazo`, `zrób sztabki złota`, `upiecz mięso`, `zrób węgiel drzewny`, `przetop piasek` | smelts it in the nearest furnace (32 blocks) — or makes one from 8 cobblestone and puts it down — burning coal, charcoal, planks or logs (never anything valuable); waits by it, 10 s an item, and takes out what is done. One kind at a time, up to a stack |
| `tu jest twoja skrzynia`, `to jest twoja skrzynia` | the chest (or barrel) next to you becomes its own (`data/places.json`); `zapomnij skrzynię` forgets it |
| `odłóż rzeczy do skrzyni`, `schowaj wszystko`, `włóż kamień do skrzyni` | walks to its chest and puts in what it gathered — not its gear, tools, food or torches, and plain blocks (cobblestone, dirt…) only with `wszystko`; a named item goes in alone. A full chest it reports |
| `załóż zbroję`, `ubierz się` | puts on the best armor and shield it has and takes its best sword (or axe) in hand |
| `wróć po rzeczy`, `idź po swoje rzeczy` | goes back to where it died (the last 3 spots, newest first) and picks up the items lying there, following ones that drift in water — in the Nether or back in the overworld through a portal it went through before (or one in sight); after a death it tells you where it died (not after dying in lava or the void, where items are gone) |
| `poszukaj skrzyń`, `idź szukać skarbów`, `przeszukaj skrzynie w okolicy` | a trip for the chests of the world (dungeons, mineshaft minecarts, villages, buried treasure…): it looks through every chest and barrel within 96 blocks, takes what is valuable (diamonds, ingots, ores, enchanted books and gear, golden apples, name tags, saddles, music discs…), then walks on 96 blocks at a time the way you look (out of your sight: the way it searched least) — 4 legs, 10 minutes, until dusk or a full pack — and comes back the way it went and hands you the loot. Armor and weapons better than its own, a bow it lacks and arrows for it, it keeps and puts on. It never takes from a chest within 64 blocks of a home or its own chest, digs a buried chest free, leaves a chest by a spawner alone unless armed to fight, steps round pressure plates and tripwires, and remembers the chests it opened (`data/loot.json`), so the next trip finds new ones. Not at dusk |
| `tu jest kopalnia`, `ustaw wejście do kopalni tutaj` | remembers where you stand as the mine entrance (kept in `data/places.json`, so also after a restart); ores and stone are then mined from there — the bot walks to it first — instead of a new hole wherever it is. `zapomnij kopalnię` forgets it |
| `tu jest dom`, `ustaw dom tutaj` | remembers where you stand as home (`data/places.json`, survives restarts); `zapomnij dom` forgets it |
| `tu jest dom 2`, `tu jest drugi dom`, `wróć do domu 2`, `prowadź do drugiego domu`, `zapomnij dom 2` | more homes, by number (a digit, `dwa`, `drugi`…); a home without a number is home 1. Home commands below work with any of them; it empties its pockets only into a chest by the home it came to |
| `wróć do domu`, `idź do domu` | walks home on its own and waits there (the base mode becomes "stay" — `chodź` makes it follow you again). With its chest within 32 blocks of home, it then puts everything into it except armor, shield, weapons, tools, food, torches, bow and arrows — blocks too |
| `prowadź do domu`, `zaprowadź mnie do domu` | leads you home: if you fall more than 10 blocks behind it stops and waits ("Czekam na ciebie."), if you are more than 24 blocks away or out of sight it walks back to you, and goes on once you are within 6 blocks; at home it empties its pockets into the chest the same way, then keeps following you |
| `zasyp dziury pod domem`, `zakop tunele przy domu`, `załataj dziury` | fills the holes under and round a home (12 blocks sideways, 16 down below its floor; a deeper hole is plugged that deep) with cobblestone, dirt and the like from its pack, bottom first: staircases it dug to ore, shafts, small caves open to them — so mobs don't spawn under the house. It leaves caves over 600 blocks, sealed caves, and anything with planks, a ladder or a rail in it (a cellar, a mineshaft), keeps 4 blocks for pillaring and says how many it filled and how many it lacked. It digs no holes there in the first place: within 24 blocks of a home it breaks no terrain on its walks and mines nothing but a tree's logs (the ground round a mine you showed stays open) |
| `ustaw spawn tutaj`, `ustaw spawn tu` | sets its respawn point where you stand (`/spawnpoint`, no bed needed) |
| `ustaw spawn` | walks to the nearest free bed (32 blocks) and sets its respawn point there; without a usable bed, where you stand |
| `idź spać`, `śpij` | sleeps in the nearest free bed (at night) |
| `zrób sobie żelazną zbroję`, `przygotuj się na noc`, `zaplanuj łuk` — or `zrób żelazny kilof` with no iron | a plan the local LLM writes from what the bot carries ("Muszę się zastanowić…"), e.g. stone → stone pickaxe → iron → coal → smelting → iron pickaxe; each step is a command the rules check, and after a failed step the LLM rewrites the rest. Needs the LLM (`roles.llm`) |
| `kontynuuj plan`, `kontynuuj plan 2`, `wróć do planu zbroja` | resumes a plan put aside — any other command, `stój` or dying puts the running plan aside (answers, `daj mi …` and fights don't) |
| `jakie masz plany?`, `porzuć plan 2` | lists the plans with their progress / drops one (plans are kept in `data/plans/` across restarts) |

**Item names.** Besides the resources below, the bot knows every item by its name in the Polish game ("Dębowe deski", "Złoże złota", "Pochodnia"), in any word order and ending: `daj mi desek dębowych`, `masz pochodnie?`, `nakop andezytu`. A word several names share means all of them (`daj mi deski` — planks of every wood). The names come from the game's language file, downloaded from Mojang on the first start into `data/lang/` (git-ignored); without it the bot knows only the resources below. In the chat, its lists use the Polish names too.

**Mining.** With a mine shown (`tu jest kopalnia`), ores and stone come from around its entrance — except ore within 8 blocks of the bot, which it mines where it is first, going to the mine only for the rest; wood, sand, dirt, gravel and clay from wherever the bot is. Resources: drewno, kamień, węgiel, żelazo, miedź, złoto, diamenty, redstone, lapis, szmaragdy, ziemia, piasek, żwir, glina; `rudy` is any ore and `cenne rudy` any but coal and copper — and any other natural block by its game name (`wykop andezyt`, `nakop diorytu`); it won't mine what players build with ("Tego nie wykopię…"); ancient debris and the Nether's quartz and gold ore are found only in the Nether — asked for elsewhere, the bot goes there through the nearest portal it has crossed before (or one in sight) and mines them there; the count can be a number or words (`pięć`, `sześćdziesiąt cztery`, `stack` = 64). The bot looks within 32 blocks and digs only through natural terrain (stone, dirt, sand, ores…) — never planks, cobblestone, bricks or other building blocks — and takes logs only from trees (natural leaves around them), not from log walls. Stone and ores need a pickaxe: throw it one (Q). Going down it digs a staircase, never a vertical shaft, so you can both walk back up. When its inventory is nearly full it drops what is worth least — junk (cobwebs, flowers, seeds, rotten flesh…), then common blocks (dirt, gravel, cobblestone…, keeping one stack to climb out of holes with), then gear worse than what it has — never what it is collecting, food, its best gear or anything valuable, and never something worth more to make room for something worth less (room for stone costs only junk). What it drops is listed to you, coloured the same way. Underground, wherever it is dark it puts a torch down (mobs spawn only in darkness), and when it has none it makes them from coal or charcoal and a stick — or planks, or a log. Setting off to mine with neither torches nor what they are made of, it first cuts three logs from a tree within 24 blocks and mines two coal within 32 (or, with no coal near, smelts a log into charcoal) — with no tree near it says so and goes without. Ore comes in veins: with enough of it, the bot still mines the rest of the vein it is in (blocks touching or one block from what it mined, at most 12 more) — never ore elsewhere. It stops when it has enough, finds no more, or its inventory is still full; fights and other commands interrupt it and it continues afterwards.

On its own the bot also fights hostile mobs near you or itself — but only with a sword or axe and some armor (an iron chestplate or about a full leather set); with a weapon and no armor it fights only a mob already on it and runs from skeletons, with no weapon it runs from mobs near it and leaves the ones near you to you. It never attacks a creeper (`atakuj creepera` is refused, `strzel do creepera` works) and runs from one that comes within 8 blocks — unless it has a shield: then it stops, faces the creeper and blocks the blast (the blast still breaks blocks around it). It eats when hungry or when hurt with too little food to heal, and at 5 hearts or less runs from a mob — but a zombie or spider already on it is fought, since it would catch up anyway; running away it never digs, takes no drop that would hurt and swims only when there is no way round. It always flees from a warden, and from a creeper when it has no shield. When you are too far away to see, it asks the server for your position (`/data get entity` — the bot must be op) and walks there, however far; if it gets no closer for 30 s it says it can't reach you and writes the spot to `logs/stuck.log`. When you go through a nether portal while it follows you, it walks into the same portal after you (it can't follow you into the End). It remembers every portal it has gone through, both ends, so once led through it later finds its way: with no portal nearby it walks to the nearest one it knows, and if it can't get to the portal (no closer for a minute) it asks you to come for it; otherwise it never steps into a portal. An item you throw (Q) is taken as a gift — the bot goes and picks it up; armor and a shield it gets go on at once if they beat what it wears, and before every fight it takes its best sword or axe in hand. It opens wooden doors and gates on its way and closes them behind itself (iron doors stay closed), and swims to the nearest bank when it gets stuck in water — or, in a flooded shaft with the ground out of reach, puts a block it carries under itself to climb out. When it runs low on air under water it drops whatever it is doing and swims up (or to the bank, under ice or a cave ceiling), and it gets out of lava straight away. While mining it leaves blocks under deep water alone, and gives up a block (or, going back for its things, an item) that took it out of air. It walks round sweet berry bushes. Damage it takes with no mob around, and every death with the server's death message and the weapon and armor it had, go to `logs/hazards.jsonl`. With Basal on, every game event (a mob shows up, the bot or you get hurt, it starts or stops fighting) also asks Basal what it would do; its answer goes to `logs/situations.jsonl` next to what the rules did, but doesn't steer the bot yet. Across a gap, lava or water it can put down a bridge of dirt, cobblestone, cobbled deepslate or netherrack it carries — over water only when that beats swimming, which walking almost always prefers; it keeps a stack of them for that. It never breaks building blocks (planks, cobblestone, bricks…); natural terrain it digs only as a last resort — e.g. to get out of a hole — or when mining. Note: a build made of dirt or natural stone looks like terrain to it. When you lie down in a bed, it goes to sleep too — otherwise the night couldn't be skipped while the bot is online.

## License

MIT — see [LICENSE](LICENSE).
