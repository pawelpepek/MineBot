# CLAUDE.md

Guidance for Claude Code when working in this repository. Project overview: [README.md](README.md) — keep it short; details belong in `doc/`.

## Design docs

Read the relevant document before working on that part, and update it when a design decision changes:

- [doc/setup.md](doc/setup.md) — installing and running: one or two PCs, the panel, voice, Basal, the LLM, the settings in `config.json`.
- [doc/commands.md](doc/commands.md) — every command the bot understands, with examples; update it when a command is added or changes.
- [doc/behavior.md](doc/behavior.md) — what the bot does on its own (fighting, fleeing, water, portals); update it when a reaction changes.
- [doc/plan.md](doc/plan.md) — work plan: tasks per stage, done criteria; tick tasks off when they land.
- [doc/architecture.md](doc/architecture.md) — processes, layers, priorities, task queue, resource budget.
- [doc/command-tree.md](doc/command-tree.md) — command classification with Basal, action vocabulary, LLM fallback.
- [doc/voice.md](doc/voice.md) — speech input/output, jokes.
- [doc/server.md](doc/server.md) — server requirements, pinned Minecraft version, test server.
- [doc/research.md](doc/research.md) — external findings with sources.
- [doc/agent.md](doc/agent.md) — the planned agent: recursive plans in files, a command queue with statuses, putting plans aside and resuming them, commands reached only through the LLM.
- [doc/basal-experiments.md](doc/basal-experiments.md) — how Basal was measured, every experiment with its tables, and what was kept; check it before trying a new way of asking Basal.

For Mineflayer API questions use the `mineflayer` skill (`.claude/skills/mineflayer`).

## Context

- A public hobby project: a voice-controlled companion bot for Minecraft Java with local AI models.
- Languages: code, identifiers, comments, docs and commit messages in English. Bot messages in game chat and voice commands are in Polish. The maintainer usually talks to Claude in Polish — reply in the language they use.
- `.work/` holds notes from earlier research (git-ignored). Some of it was inaccurate — the decisions in README and `doc/` are authoritative.

## Stack and environment

- Node.js 24, CommonJS (`"type": "commonjs"`), entry point `index.js`; code in `src/` (layout in [doc/plan.md](doc/plan.md#stage-0--groundwork)). `npm start` runs the bot, `npm run lint` checks [standard](https://standardjs.com/) style — keep it passing.
- Local settings in git-ignored `config.json` (template `config.example.json`, also read by `scripts/setup-server.ps1`). Never commit real addresses or player names. Check whether a file exists before writing it.
- Dependencies: `mineflayer` ^4.39 (tested up to MC 1.21.11 / 26.1), `mineflayer-pathfinder`, `mineflayer-pvp`, `mineflayer-collectblock` (brings `mineflayer-tool`).
- Pathfinder movements: both `CompanionMovements` (default) and `MiningMovements` (Collect only) break **only natural terrain** (and a collect target) — never building blocks, and no terrain within 24 blocks of a home (`src/movement/homeGround.js`; Collect takes only a tree's logs there) — except while escaping a pocket (`escaping`, set by `src/behaviors/escape.js`). No parkour jumps (pathfinder mis-trims paths around them). Moves onto magma cost extra (pathfinder only avoids blocks the bot stands in, not the floor); standing still on magma the bot sneaks (`src/movement/hotFloor.js`). Under water a path never goes more than 5 blocks (swum) from where the head is in the air (`MAX_AIR_DISTANCE`, checked per cell in `getNeighbors`): pathfinder itself knows nothing of breath and swam long flooded tunnels. Walking digs and pillars only as a last resort (`digCost` 2, `placeCost` 10; pathfinder drops moves costing over 100, so don't raise `digCost` much); mining digs freely. Plugins that set their own movements (pvp, collectblock) must be pointed at ours — otherwise the bot digs through builds. Pathfinder may think for 20 s (`thinkTimeout`, default 5 s): out of time it heads for the node nearest the goal as the crow flies, which in the Nether left the bot under a portal behind a lava lake. Long walks to a portal go through `src/movement/longWalk.js` (`walkFar`): the whole way is found first, standing still, then walked in short legs — pathfinder alone restarts its search whenever the bot is "stuck" for 3.5 s, so a way that takes longer to find is never found. A way up from deep in a mine is found in legs too (`climbFirst`, used by Follow and ComeHere): with height weighed by the distance alone, A* spreads sideways through the rock (a step dug up costs ~21) and 88 blocks up never ended, so `GoalAbove` weighs each block up `CLIMB_PULL` (30).
- Voice service: `voice/` (Python 3.12 in `voice/.venv` — not the system 3.15, which lacks wheels for faster-whisper/Piper). Run Python there with `voice/.venv/Scripts/python`. In the real setup the voice service runs on the player's PC (the server PC, with the mic) and connects to the bot over the LAN.
- Launching: `npm run play` starts every part on every PC. `config.json` `machines` + `roles` say which PC runs the server, bot, microphone, Whisper, Basal and LLM; `src/net/topology.js` derives the low-level addresses (`voice.remote`/`botHost`/`recognizeOn`, `decision.basalUrl`, `server.host`) and the launcher passes the result to each process in `MINEBOT_CONFIG`. The other PC's part runs through its agent (`scripts/agent.js`). Without `roles` it starts everything on this PC as before. See [doc/architecture.md](doc/architecture.md#machines).
- Basal (model `Remek/basal-omni-pico`, package `basal` 2.4.0 in `basal/.venv`, Python 3.12, PyTorch CUDA) is a Python service (`basal-serve --mode eager`, HTTP `/v1/systemone`, port 8000); the bot talks to it over HTTP. Whisper and the optional LLM (Ollama) are separate processes too.
- The bot runs on a PC with an RTX 3060 12 GB / 16 GB RAM, together with Basal, Whisper and the LLM. The Minecraft server runs on another PC on the LAN (vanilla Java Edition 1.21.11, `online-mode=false`), and the player plays there too (Minecraft client, mic, speakers, GTX 1060 6 GB). During development a throwaway test server may run locally in `server/` (git-ignored).

## Site

- `site/` is the project's GitHub Pages site for people (plain HTML, CSS and JS, no build): Polish at `site/index.html` (the default), English at `site/en/index.html`; the skills page is `site/skills.html` and `site/en/skills.html`. Each page has the same file name and section ids in both languages, so the language switch keeps the section. `.github/workflows/pages.yml` publishes it on pushes to `main` that touch `site/`. Change both languages together, and keep it short: the full command list and details stay in `doc/`.
- Screenshots go in `site/img/` as WebP. Never show real LAN addresses or player names: the panel shows each PC's address, so swap in `config.example.json`'s example ones (`192.168.1.20`/`.21`) before capturing.
- The smelter drawing `site/img/smelter.svg` is drawn by `node scripts/drawSmelter.js` (an isometric drawing of the build in [command-tree.md](doc/command-tree.md#metal-smelter)); if the build changes, redraw it and keep the numbered legend on both skills pages in step.

## Design rules

- **The model decides, the code executes.** Models choose from a closed list of behaviors (the command tree leaves); never execute arbitrary model output. Validate LLM responses against a JSON schema. LLM free text goes only to speech and chat.
- The movement loop, combat and critical reactions (`stop`, low health, enemy close by) must never wait for a model. Query models only on a new command or a meaningful state change.
- Priorities: bot safety → defending the player → current task → following.
- Every behavior must be interruptible and, where it makes sense, resumable.
- Keep the decision layer behind an interface so rules and Basal are interchangeable and can be compared.
- Prefer existing Mineflayer plugins (pathfinder, pvp, collectblock); write custom code only for edge cases.
- Resource budget: Basal (~1.9 GB) and Whisper (large-v3-turbo, ~1.1 GB) on the bot PC's GPU — Whisper on the CPU was too slow (~1.3 s per command); LLM up to 11B Q4 (Bielik 11B Q4_K_M measured next to them: 1.0–1.4 GB free; the game client is on the other PC) ([doc/architecture.md](doc/architecture.md#llm)). Don't propose larger models without checking VRAM/RAM.
- The LLM runs locally only, never a cloud API: listening is always on, so private conversation in the room would reach it.

## Order of work

Follow the stages in [doc/plan.md](doc/plan.md) (groundwork → rules → voice → Basal → skills/LLM). Each stage must end with something testable in game.

## Testing

- `npm test` runs unit tests (`node:test`, `test/`) for logic that doesn't need a server: command parsing, deciders, behavior selection. Keep selection logic pure so it stays testable.
- CI (`.github/workflows/test.yml`, Windows) runs `npm run lint`, `npm test` and the voice unittests (through pytest) on pushes to `main` and pull requests, and lists the tests on the run's summary page via dorny/test-reporter (JUnit XML; Node's from `scripts/junitReporter.js`, one suite per test file — Node's own junit reporter shows up as an empty report there). Voice tests there get only numpy and websockets, so keep Whisper/Piper/audio mocked in them.
- `npm run test:game` runs in-game scenarios (`gametest/`) against the local test server in `server/`: slow, not in CI, see [doc/server.md](doc/server.md#in-game-tests). Add a scenario when a behavior changes in a way the unit tests can only fake.
- Verifying behaviors requires a running Minecraft server — if there isn't one, say so plainly instead of claiming it works. The main server is shared with other players: don't run in-game tests there (bot chat, `/summon`) without asking.
- Measure real VRAM usage with `nvidia-smi`, not estimates.
