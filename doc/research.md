# Research notes

Findings that shaped the design, with sources. Checked in October 2026; verify before relying on version-specific details.

## Basal

- **basal-omni-pico** ([Remek/basal-omni-pico](https://huggingface.co/Remek/basal-omni-pico)) — what we use: 0.8B, built on Qwen3.5-0.8B-Base, Polish and English, Apache-2.0, text only despite the name. Up to 255 options per question, prompts up to 6,144 tokens. Needs the `basal` package 2.4.0; `fast` mode needs flash-linear-attention (H100), elsewhere `eager`. Measured on the RTX 3060: ~100 ms per question, ~1.6 GB VRAM (see [plan.md](plan.md#stage-3--basal)).

### Basal 1.5 (first tried)

- Family of typed-decision models on Hugging Face: [basal-1.5-mini](https://huggingface.co/Remek/basal-1.5-mini) (1.5B), [basal-1.5](https://huggingface.co/Remek/basal-1.5-4.5B) (4.5B), [basal-1.5-max](https://huggingface.co/Remek/basal-1.5-max) (11B). Polish and English, Apache-2.0, fine-tuned from Bielik.
- Inspired by System-1 decision models such as Jev. Does not generate text: given a state and typed questions (`choice` with up to 10 labelled options, yes/no, `score`), it returns a calibrated probability for each option in one forward pass. Options are described per request — no retraining for new tasks.
- Served by `basal-serve` (modes `fast`, `eager`, `llamacpp`, `ollama`, `vllm`, …), endpoint `/v1/systemone` accepting several questions about one shared state. Plain `ollama run` on the GGUF returns free text only — typed answers need `basal-serve` in front.
- mini: ~3 GB VRAM in bf16; `fast` mode needs an NVIDIA GPU sm80+; `eager` runs on CPU. Reported ~14 ms per decision on an H100, ~196 ms on an M4 Pro.
- Model card advice: supply the relevant facts in the state, compute exact values (numbers) in code, validate on your own data.

## Prior art

- [rmalde/minecraft-agent](https://github.com/rmalde/minecraft-agent) — Astra planner (GPT-6 Astra) + JEV controller (`typesafe/jev-1.13`) + Mineflayer. Reports defeating the Ender Dragon in 8:43 with no deaths. Conditions: Java 1.16.5, fixed seed, Peaceful; the recordings are not published. Same layering as MineBot: a large planner picks objectives, a small model picks one allowed action per decision, Mineflayer executes. Worth reading for how game state and action lists are serialized.
- MCAI, Minecraft AI Companion, Embark-Ai, Java AI Companion — Mineflayer bots with a local LLM (Ollama): following, combat, mining, crafting, some with fast non-LLM reflexes. Possible sources of skill code. (Found in early research; links not re-verified.)
- Ardor — a client mod with push-to-talk → Whisper → LLM → actions, A* navigation and Baritone. Different approach (client mod, not a separate bot).
- A separate research run (Gemini agents, Oct 2026) defeated the dragon with Mineflayer in ~27 h by having LLMs write JavaScript — the opposite of MineBot's closed-vocabulary approach.

## Mineflayer

- `mineflayer` 4.39.0 is tested up to MC 1.21.11 and 26.1. Java Edition only (Bedrock players would need Geyser on the server) — not an issue, everyone plays Java Edition.
- It is a protocol client: the bot doesn't need a Minecraft installation.
- Without a Microsoft account the bot can join only servers with `online-mode=false`.
- Ready-made plugins cover most basic skills: `mineflayer-pathfinder` (navigation, `GoalFollow`), `mineflayer-pvp` (melee combat, not actively maintained), `mineflayer-collectblock` (find, dig and pick up blocks), `mineflayer-auto-eat`, `mineflayer-tool`, `mineflayer-armor-manager`. Crafting chains and building need custom code.
- In current minecraft-data hostile mobs have `entity.type === 'hostile'`; older examples (including the official `guard.js`) test `'mob'` and silently miss them.
- Project reference: the [`mineflayer` skill](../.claude/skills/mineflayer/SKILL.md).
- A shield in the off-hand is raised with `bot.activateItem(true)` (a `use_item` packet with hand 1) and lowered with `bot.deactivateItem()`. Changing the held hotbar item sets `bot.usingHeldItem` back to false, and the server stops the use too (read in mineflayer 4.39 `lib/plugins/inventory.js`).

## Shields

- In Java Edition a raised shield blocks all explosions, creepers included, when the blast is in front of the player ([Minecraft Wiki, Blocking](https://minecraft.wiki/w/Blocking); Mojang bug report [MC-274463](https://bugs-legacy.mojang.com/browse/MC-274463)). Blocking starts 0.25 s after raising, so the shield has to go up before the creeper's 1.5 s fuse runs out. In MC-274463 a player raised it only once the creeper was flashing and still died.
- Not confirmed: whether a blocked blast still knocks the player back, and how much durability it costs (one 1.21 report says none). Check this in game before relying on it near cliffs or lava.

## Hardware checks

- Bot PC: RTX 3060 12 GB, compute capability 8.6 (meets Basal `fast` mode's sm80+), i5-11400F, 16 GB RAM — measured with `nvidia-smi` and WMI.
- Budget conclusions are in [architecture.md](architecture.md#resource-budget).
