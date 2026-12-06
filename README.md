# MineBot

A local, voice-controlled companion bot for Minecraft Java Edition, taking commands in Polish. The bot joins a server as a separate player: it follows and defends the player, mines, crafts, smelts and farms, goes on chest-hunting trips and answers by voice. All AI models run locally — no cloud, no API costs.

**Website (Polish and English): [pawelpepek.github.io/MineBot](https://pawelpepek.github.io/MineBot/)** · one-minute video of a game: [youtu.be/_YBvlCPRDdg](https://youtu.be/_YBvlCPRDdg)

> Status: stages 1–2 done (a rule-based companion controlled by chat or voice, answering by voice); stages 3–4 in progress — Basal understands commands, a local LLM answers what they miss and writes simple plans, and Basal's decisions in fights are only logged so far. Progress: [doc/plan.md](doc/plan.md).

## What it does

- Follows you, comes when called, walks where you look, waits — also through Nether portals.
- Defends you and itself when armed; shoots with a bow, blocks creepers with a shield, runs at low health.
- Mines what you name, digging stairs and lighting the way; harvests and replants crops; crafts and smelts.
- Keeps homes, a chest and a mine entrance; leads you home, stores loot, searches the world's chests.
- Answers what it has and what it is doing; the LLM answers the rest and plans longer jobs.

Every command with examples: [doc/commands.md](doc/commands.md). What it does on its own: [doc/behavior.md](doc/behavior.md).

## How it works

```
Microphone ──▶ Whisper (STT) ──▶ command text
                                     │
                                     ▼
                    rules ("stój") · Basal: one of the commands, or UNKNOWN
                                     │                  │
                                     │                  ▼
                                     │      local LLM: a spoken reply or one command
                                     ▼                  │
                     Node.js bot: task queue, priorities, safety rules
                                     ▼
                  Mineflayer + pathfinder / pvp / collectblock
                                     ▼
                           Minecraft Java server (LAN)

                  Replies: Piper or Wilga TTS (cached clips) + game chat
```

**The model decides, the code executes.** Models only pick from a closed list of actions; Mineflayer carries them out. Critical reactions (`stop`, low health) never wait for a model. The parts usually run on two PCs on the home network — the player's (game, server, microphone) and the bot's (bot and models on the GPU) — or all on one.

| Component | Role | Technology |
|---|---|---|
| Bot | game connection, task queue, behaviors | Node.js, [Mineflayer](https://github.com/PrismarineJS/mineflayer), `mineflayer-pathfinder`, `mineflayer-pvp`, `mineflayer-collectblock` |
| Decisions | command classification | [basal-omni-pico](https://huggingface.co/Remek/basal-omni-pico) (0.8B, PL/EN) via `basal-serve` |
| Speech in | voice → text | Whisper (`faster-whisper`, `large-v3-turbo`, GPU) |
| Speech out | bot replies | Piper TTS, or [Wilga](https://huggingface.co/lion-ai/wilga) (switched in the panel) |
| LLM | what Basal and the rules missed, answers, jokes, plans | Bielik 11B Q4 in [Ollama](https://ollama.com), local only |

## Getting started

You need Windows, Minecraft Java Edition with a 1.21.11 server on the LAN (`online-mode=false`, see [doc/server.md](doc/server.md)), Node.js 24, Git and an NVIDIA GPU (developed on an RTX 3060 12 GB).

```bash
git clone https://github.com/pawelpepek/MineBot.git
cd MineBot
npm install
```

Copy `config.example.json` to `config.json` and fill in the server, the player names and which PC runs what. Then either open the panel (`npm run panel:install` once adds a desktop shortcut) or start everything in a console with `npm run play`. The first start installs the Python environments and models (several GB).

Two PCs, the panel, voice, Basal, the LLM and every setting: [doc/setup.md](doc/setup.md).

## Documentation

- [Setup](doc/setup.md) — installing and running on one or two PCs, the panel, voice, Basal, the LLM, settings.
- [Commands](doc/commands.md) — everything the bot understands, item names, mining.
- [Behavior](doc/behavior.md) — what the bot does on its own: fighting, fleeing, water, portals.
- [Work plan](doc/plan.md) — tasks per stage with done criteria and progress.
- [Architecture](doc/architecture.md) — processes, machines, layers, priorities, task queue, resource budget.
- [Command tree](doc/command-tree.md) — how Basal classifies commands, action vocabulary, LLM fallback.
- [Agent](doc/agent.md) — plans in files that can be put aside and resumed.
- [Voice](doc/voice.md) — listening, Whisper, voice replies, jokes.
- [Server](doc/server.md) — server requirements, Windows setup, test server for development.
- [Basal experiments](doc/basal-experiments.md) — how Basal was measured and what was kept.
- [Research notes](doc/research.md) — Basal models, prior art, Mineflayer findings, hardware checks.

## Development

Lint with `npm run lint` ([standard](https://standardjs.com/) style), unit tests with `npm test`, the voice service's tests with `voice/.venv/Scripts/python -m unittest discover voice`. GitHub Actions runs all three on every push to `main` and every pull request (`.github/workflows/test.yml`); the list of tests is on the run's summary page. The website is `site/`, published by `.github/workflows/pages.yml`.

## License

The MineBot source code is licensed under the MIT License — see [LICENSE](LICENSE).

The optional [Wilga](https://huggingface.co/lion-ai/wilga) text-to-speech model
is a separate component licensed under CC BY-NC 4.0, so it may only be used for
non-commercial purposes and requires attribution. See [NOTICE.md](NOTICE.md)
for the required notices and upstream components.
