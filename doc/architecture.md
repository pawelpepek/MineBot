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
| Ollama (later) | — | local LLM (~4B, 8B Q4 if it fits — see [LLM](#llm)) | HTTP API |

`npm run play` (`scripts/play.js`) launches and supervises all of them, on every PC at once — see [Machines](#machines). The bot must keep working (rule-based, chat commands) when any model service is down.

## Machines

The parts run on two PCs, and which part runs where changes with the hardware (e.g. Whisper and Basal moving to the server PC once it has a new GPU, so the bot PC's whole GPU goes to the LLM). So `config.json` names the PCs and assigns roles, and everything else follows:

```json
"machines": { "pc1": { "name": "Komputer 1", "host": "192.168.1.20" }, "pc2": { "name": "Komputer 2", "host": "192.168.1.21" } },
"roles": { "server": "pc1", "microphone": "pc1", "whisper": "pc2", "bot": "pc2", "basal": "pc2", "llm": null }
```

| Role | Runs | Notes |
|---|---|---|
| `server` | the Minecraft server, in its own console window (`server.path`, set up by `scripts/setup-server.ps1`) | not stopped with MineBot; `null` = a server MineBot doesn't manage (`server.host`) |
| `bot` | the bot (`index.js`) | required; when it exits, everything stops |
| `microphone` | the voice service: mic and speakers | the PC where the player sits; `null` = no voice |
| `whisper` | speech recognition: in the voice service when on the mic's PC, else `voice/recognizer_service.py` | |
| `basal` | `basal-serve` | `null` = the rules decide |
| `llm` | Ollama (`llm.model` is pulled on start) | not used by the bot yet (stage 4) |

- **Derived settings** (`src/topology.js`, unit-tested): `server.host`, `voice.remote` / `voice.botHost` / `voice.recognizeOn`, `decision.basalUrl`, `llm.url`. A service another PC talks to listens on the LAN (`basal-serve --host 0.0.0.0`, `OLLAMA_HOST`), otherwise on localhost only. Without `voice.token` the launcher makes a random one per run. The launcher passes the resulting config to each process in `MINEBOT_CONFIG` (read by `src/config.js` and `voice/common.py`), so the roles are read from the launching PC's `config.json` only.
- **Which PC am I:** the machine whose `host` is one of this PC's addresses or its name; `MINEBOT_MACHINE` overrides.
- **Starting the other PC:** `npm run play` connects to the MineBot agent there (`scripts/agent.js`, WebSocket, port `agent.port` 8766, `agent.token` required) and streams its output back, prefixed `[Komputer 2/bot]`. The agent runs only MineBot's own setup steps and services — a closed list, as with the models — never commands from the network. It starts hidden at logon from the Startup folder (`npm run agent:install`), so it runs in the user's session: microphone, speakers and GPU work as in a console (an SSH session or a Windows service would not have the user's audio devices). Each connection runs in a fresh process (`scripts/agentSession.js`), so a `git pull` takes effect without restarting the agent. When the connection drops (Ctrl+C at the launcher, network), the agent stops its services. The launcher warns when the two PCs are on different commits.
- **Installing:** before starting, each PC installs what its roles need (`scripts/setup.js`): Node packages, `voice/.venv` (+ CUDA libraries where Whisper runs on an NVIDIA GPU), `basal/.venv`, Ollama (winget), the Minecraft server (only at that PC's own console, since the setup asks to accept the EULA). Each step records what it installed (hash of `package-lock.json` / requirement files), so a repeated start costs seconds; a changed requirement installs again.
- **Firewall:** `npm run agent:install` as administrator opens MineBot's ports (agent 8766, voice link 8765, Basal 8000, Ollama 11434) only to the other PCs' addresses, on every PC — the roles may move. basal-serve and Ollama have no authentication; the address scope is what keeps them private.
- **Start order:** the server's PC first (the launcher waits until the server's port is open), then the others. Everything else tolerates order: the voice service and recognizer retry, the bot reconnects, the rules decide until Basal answers.
- **Without `machines`/`roles`** `npm run play` works as before: everything on this PC, helpers started only when their venv exists, nothing installed.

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

## LLM

Decided in Oct 2026; nothing is implemented yet (stage 4).

**Local only.** The LLM runs in Ollama on the bot PC. A cloud API (Claude) was considered — much better planning and Polish than a local 8B, and cheap — but rejected for privacy: listening is always on, so ordinary conversation in the room gets transcribed, Basal doesn't match it to a command, and exactly that text would be the LLM's input. Today nothing leaves the LAN, and it stays that way. Running Claude Code through a shell was rejected as well: seconds of start-up per call, and it is an agent with shell access while its prompt would carry game chat that other players write. The LLM sits behind one interface, so the backend stays swappable and local models can be compared on the same test set.

**Model.** Ollama on the RTX 3060, Q4_K_M, `num_ctx` 2048–4096. Free VRAM with the Minecraft client running is ~6–7 GB (12 GB − desktop ~0.75 − Basal 1.6 − Whisper 1 − Minecraft ~2–3 − Ollama overhead); an 8B Q4 model takes ~5 GB plus ~0.5 GB of KV cache, which leaves ~0.5–1.5 GB. On overflow Windows spills into system RAM rather than failing, and both the LLM and the game slow down. So: **~4B by default, 8B if a measurement holds** — play a few minutes with Minecraft, Basal, Whisper and Ollama running and check `nvidia-smi` at the worst moment; at least ~0.5 GB must stay free. Candidates to compare: Qwen3 (4B/8B) for planning, Bielik for Polish speech. If it's tight: a lower render distance, Q4_K_S or a 7B model.

**Hardware.** No second GPU is needed: the 3060 holds everything. A Pascal card (GTX 10xx) can't take Basal — the PyTorch build in `basal/.venv` (cu128) has no sm_61 kernels and Pascal has no bf16 — and NVIDIA's 580 driver branch is the last for Pascal, which would hold back the 3060 sharing a PC with it. A Pascal card could run the LLM (Ollama supports it) and keep it off the game's GPU; reconsider only if measurements show the LLM hurting the game. Whisper runs on GTX 10xx with `int8` (`voice/speech.py` falls back to it).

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
- **Bot PC** — RTX 3060 12 GB (compute capability 8.6), i5-11400F 6C/12T, 16 GB RAM. It also runs the Minecraft client the player uses, so the microphone and speakers are here.

## Resource budget

Estimates; verify with `nvidia-smi` and Task Manager once things run together.

| Where | Component | Estimate |
|---|---|---|
| GPU (12 GB) | Minecraft client | ~2 GB (spikes +0.5–1 GB with high render distance) |
| | basal-omni-pico (eager) | ~1.6 GB (basal-1.5-mini in `fast-nocompile` took ~8 GB) |
| | LLM ~4B, Q4 (later) | ~3–4 GB (8B Q4: ~5.5–6 GB with KV cache) |
| CPU / RAM (16 GB) | Windows + browser | ~4 GB |
| | Minecraft client | ~4 GB |
| | Whisper small (int8_float16, GPU) | ~1 GB VRAM, ~0.12 s per short command |
| | `basal-serve` process | ~1–2 GB |
| | Bot (Node.js) | ~0.2 GB |

Decisions:

- **Basal on GPU.** On CPU a decision takes ~0.5–2 s — too slow for combat. `fast` mode needs sm80+; if it doesn't run on Windows, use WSL2 or `llamacpp` mode.
- **Whisper on the GPU** (changed from CPU after the first in-game test: ~1.3 s per command on the CPU felt too slow, the GPU takes ~0.12 s). The Minecraft client runs on the player's PC in our setup, so the bot PC's 12 GB VRAM has room. `large-v3-turbo` (~0.28 s) remains an option if accuracy is too poor.
- **LLM ~4B, 8B Q4 if measured headroom allows; 11B+ does not fit.** Local only — see [LLM](#llm).
- **RAM is the tighter limit.** Don't run the Minecraft server on the bot PC.
