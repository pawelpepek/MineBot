# MineBot

A local, voice-controlled companion bot for Minecraft Java Edition, taking commands in Polish. The bot joins a server as a separate player, follows the player, defends them, carries out simple tasks (e.g. collecting wood) and answers by voice. All AI models run locally — no cloud, no API costs.

> Status: early stage. The bot connects to the server and greets in chat; behaviors come next (stage 1).

## Architecture

```
Microphone ──(push-to-talk)──▶ Whisper (STT) ──▶ command text
                                                     │
                                                     ▼
                                   command tree (basal-1.5-mini)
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
| Decisions | command classification, reacting to the situation | [basal-1.5-mini](https://huggingface.co/Remek/basal-1.5-mini) (1.5B, PL/EN) via `basal-serve` |
| Speech in | voice → text | Whisper (`faster-whisper`, `small`, CPU) |
| Speech out | bot replies | pre-recorded clips, Piper TTS |
| LLM (later) | unclear and compound commands, jokes | ~4B model (e.g. Bielik 4.5B / Qwen 4B) via Ollama |

## Documentation

- [Work plan](doc/plan.md) — tasks per stage with done criteria and progress.
- [Architecture](doc/architecture.md) — processes, layers, priorities, task queue, environment, resource budget.
- [Command tree](doc/command-tree.md) — how Basal classifies commands, action vocabulary, LLM fallback, parameters, evaluation.
- [Voice](doc/voice.md) — push-to-talk and Whisper, voice replies, jokes.
- [Server](doc/server.md) — server requirements, Windows setup, test server for development.
- [Research notes](doc/research.md) — Basal 1.5, prior art, Mineflayer findings, hardware checks.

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

Lint with `npm run lint` ([standard](https://standardjs.com/) style).

## License

MIT — see [LICENSE](LICENSE).
