# MineBot

A local, voice-controlled companion bot for Minecraft Java Edition, taking commands in Polish. The bot joins a server as a separate player, follows the player, defends them and carries out simple tasks (e.g. collecting wood). All AI models run locally — no cloud, no API costs.

> Status: early stage. Node.js dependencies are installed; there is no bot code yet.

## Architecture

```
Microphone ──(push-to-talk)──▶ Whisper (STT) ──▶ command text
                                                     │
                       ┌─────────────────────────────┤
                       ▼                             ▼
            basal-1.5-mini (decisions)      small LLM (optional,
            command / behavior choice       complex commands → JSON)
                       │                             │
                       └──────────────┬──────────────┘
                                      ▼
                Node.js bot: priorities, tasks, safety rules
                                      ▼
               Mineflayer + pathfinder / pvp / collectblock
                                      ▼
                        Minecraft Java server (LAN)
```

Principle: **the model decides, the code executes.** Models pick from a closed list of behaviors (`FOLLOW`, `STOP`, `ATTACK`, `COME_BACK`, `FLEE`, `COLLECT`…). Movement, combat and navigation are handled by Mineflayer. Critical reactions (e.g. `stop`, low health) are handled by deterministic code without waiting for a model.

| Component | Role | Technology |
|---|---|---|
| Bot | game connection, action execution, priorities | Node.js, [Mineflayer](https://github.com/PrismarineJS/mineflayer), `mineflayer-pathfinder`, `mineflayer-pvp`, (planned) [`mineflayer-collectblock`](https://github.com/PrismarineJS/mineflayer-collectblock) |
| Decisions | choosing a behavior from game state; mapping text to a command | [basal-1.5-mini](https://huggingface.co/Remek/basal-1.5-mini) (1.5B, PL/EN) via `basal-serve`, endpoint `/v1/systemone` |
| Speech | voice → text | Whisper (`faster-whisper`, `small` model, on CPU) |
| LLM (later) | breaking complex commands into JSON tasks | small ~4B model (e.g. Bielik 4.5B / Qwen 4B) via Ollama |

Basal does not generate text — it receives a state and a list of options (up to 10) and returns a probability for each. That makes it suitable both for choosing an in-game behavior and for mapping a transcribed utterance to a command (it tolerates Whisper's mistakes).

## Environment

- **Minecraft Java server** — a separate PC on the LAN. `online-mode=false` (the bot has no Microsoft account; the server is not exposed to the internet), port 25565/TCP open in the firewall for the private network. A version supported by Mineflayer (e.g. 1.21.x, requires Java 21).
- **Bot + models** — a second PC: RTX 3060 12 GB, i5-11400F, 16 GB RAM, Node 24. The bot does not need a Minecraft client installed.

### Resource budget (with the game client running on the same PC)

| Where | What | Estimate |
|---|---|---|
| GPU (12 GB) | Minecraft | ~2 GB |
| | basal-1.5-mini | ~3 GB |
| | ~4B LLM, Q4 (later) | ~3–4 GB |
| CPU / RAM (16 GB) | Whisper small | ~1 GB, ~1 s per command |
| | Node.js bot | ~0.2 GB |

Conclusions:
- Basal has to run on the GPU — on CPU a decision takes ~0.5–2 s, too slow for combat. `fast` mode requires an sm80+ GPU (RTX 3060 = 8.6). If `fast` doesn't work on Windows: WSL2 or `llamacpp` mode.
- Whisper runs on CPU to keep VRAM free.
- LLM: stay at ~4B. 7–8B barely fits, 11B+ does not.
- RAM (16 GB) is tighter than VRAM — don't run the Minecraft server on the same PC.

## Roadmap

1. **Rule-based bot** — in-game chat commands: follow me, stop, come back, fight mobs. No AI.
2. **Voice** — push-to-talk → Whisper → command (vocabulary hinted via `initial_prompt`).
3. **Basal** — takes over behavior selection and command matching; compared against the rules from stage 1.
4. **Skills and LLM** — resource gathering (collectblock), a small LLM for complex commands, more skills.

Every stage ends with something playable.

## Limitations and risks

- Most of the work is in **skills**, not AI. Following, combat and gathering have ready-made plugins; edge cases still need code (wood types, tall trees, full inventory, interrupting and resuming tasks). Crafting and building need a lot of custom code.
- Voice → reaction latency is ~1–1.5 s; the bot handles sudden threats on its own.
- The microphone picks up game audio and other people — push-to-talk is required.
- `mineflayer-pvp` is not actively maintained.
- Three processes (Node.js bot, `basal-serve` in Python, Whisper) — eventually a single start script.

## Inspiration

- [rmalde/minecraft-agent](https://github.com/rmalde/minecraft-agent) — planner + small decision model (Jev) + Mineflayer; defeated the Ender Dragon (1.16.5, fixed seed, Peaceful). Same layered pattern.
- MCAI, Minecraft AI Companion, Embark-Ai — Mineflayer bots with a local LLM (Ollama).

## Getting started

```bash
npm install
```

The bot code (`index.js`) doesn't exist yet.
