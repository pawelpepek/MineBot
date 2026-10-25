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
| `basal-serve` | Python | typed decisions with basal-omni-pico | HTTP `/v1/systemone` |
| Voice service | Python | push-to-talk capture, Whisper STT, audio playback | bot (HTTP or WebSocket) |
| Ollama (later) | — | small LLM (~4B) | HTTP API |

Eventually a single start script launches and supervises all of them. The bot must keep working (rule-based, chat commands) when any model service is down.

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

1. **Bot safety** — flee, eat when starving, avoid lava/drowning.
2. **Defending the player** — hostile mob near the player.
3. **Current task** — the head of the task queue.
4. **Following** — default when the queue is empty.

A higher priority pre-empts a lower one. The interrupted task stays in the queue and resumes once the higher-priority behavior finishes (e.g. collecting wood → zombie → fight → back to collecting).

## Task queue

- Each entry is one action from the vocabulary plus parameters, e.g. `{ action: 'COLLECT', item: 'log', count: 16 }`.
- A single command usually produces one entry; the LLM can produce several (a "scenario").
- Every behavior is **interruptible** (has `stop()`) and, where it makes sense, **resumable** (keeps its progress, e.g. logs collected so far).
- `stop` clears the queue and stops all behaviors immediately.
- On death or respawn the queue is reset and the bot reports what it was doing.

## Autonomy

Besides reacting to commands, the bot watches the game state (nearby entities, health, food, distance to the player) and reacts on its own. This uses a separate set of Basal questions from the command tree — "should the current task be interrupted, and with what?" — sharing the same action vocabulary. See [command-tree.md](command-tree.md#autonomy-is-a-separate-tree).

Models are queried only on a new command or a meaningful state change, never every tick.

## Environment

- **Minecraft server** — a separate PC on the LAN, vanilla Java, `online-mode=false` (the bot has no Microsoft account; the server is never exposed to the internet), port 25565/TCP open for the private network. Pinned to 1.21.11 (requires Java 21). Everyone plays Java Edition. Details and setup: [server.md](server.md).
- **Bot PC** — RTX 3060 12 GB (compute capability 8.6), i5-11400F 6C/12T, 16 GB RAM. It also runs the Minecraft client the player uses, so the microphone and speakers are here.

## Resource budget

Estimates; verify with `nvidia-smi` and Task Manager once things run together.

| Where | Component | Estimate |
|---|---|---|
| GPU (12 GB) | Minecraft client | ~2 GB (spikes +0.5–1 GB with high render distance) |
| | basal-omni-pico (eager) | ~1.6 GB (basal-1.5-mini in `fast-nocompile` took ~8 GB) |
| | LLM ~4B, Q4 (later) | ~3–4 GB |
| CPU / RAM (16 GB) | Windows + browser | ~4 GB |
| | Minecraft client | ~4 GB |
| | Whisper small (int8_float16, GPU) | ~1 GB VRAM, ~0.12 s per short command |
| | `basal-serve` process | ~1–2 GB |
| | Bot (Node.js) | ~0.2 GB |

Decisions:

- **Basal on GPU.** On CPU a decision takes ~0.5–2 s — too slow for combat. `fast` mode needs sm80+; if it doesn't run on Windows, use WSL2 or `llamacpp` mode.
- **Whisper on the GPU** (changed from CPU after the first in-game test: ~1.3 s per command on the CPU felt too slow, the GPU takes ~0.12 s). The Minecraft client runs on the player's PC in our setup, so the bot PC's 12 GB VRAM has room. `large-v3-turbo` (~0.28 s) remains an option if accuracy is too poor.
- **LLM ~4B.** 7–8B Q4 fits only barely; 11B+ does not.
- **RAM is the tighter limit.** Don't run the Minecraft server on the bot PC.
