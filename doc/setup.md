# Setup

Installing and running MineBot: one PC or two, the panel, voice, Basal and the LLM. What MineBot is: [README](../README.md). The Minecraft server itself: [server.md](server.md). How the parts fit together: [architecture.md](architecture.md).

## Requirements

- Minecraft Java Edition. A vanilla server on the LAN with `online-mode=false`, pinned to version 1.21.11 — see [server.md](server.md).
- Bot PC: Windows, Node.js 24, Git, Python 3.12 (for Basal and Whisper), an NVIDIA GPU. Developed on an RTX 3060 12 GB / 16 GB RAM; Basal also runs on a GTX 1060, slower ([basal-experiments.md](basal-experiments.md#9-on-a-gtx-1060-6-gb)).

## The bot alone

The smallest start: the bot on the rules, with commands typed in game chat — no voice, Basal or LLM.

1. Set up the server — see [server.md](server.md).
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy `config.example.json` to `config.json` and fill in the server address and player names.
4. Start the bot (Ctrl+C disconnects it):
   ```bash
   npm start
   ```

## One start for every PC

MineBot's parts can run on different PCs: the Minecraft server, the bot, the microphone (voice service), Whisper, Basal and the LLM. Say in `config.json` which PC runs which, and `npm run play` on either PC installs what's missing and starts everything, everywhere, with all output in one window (and in `logs/play.log`, the previous run in `play.1.log`); Ctrl+C stops it on all PCs (the Minecraft server keeps running in its own window).

```json
"machines": {
  "pc1": { "name": "Komputer 1", "host": "192.168.1.20" },
  "pc2": { "name": "Komputer 2", "host": "192.168.1.21" }
},
"roles": { "server": "pc1", "microphone": "pc1", "whisper": "pc2", "bot": "pc2", "basal": "pc2", "llm": null },
"agent": { "port": 8766, "token": "<a long random password>" }
```

Moving a part is a one-word change, e.g. `"whisper": "pc1", "basal": "pc1"`. `null` turns a part off (`basal: null` → the rules decide, `microphone: null` → no voice, `llm: null` → no Ollama). The addresses between the parts (`voice.remote`, `voice.botHost`, `voice.recognizeOn`, `decision.basalUrl`, `server.host`) follow from the roles — don't set them. Details: [architecture.md](architecture.md#machines).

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

## Panel

Instead of `npm run play`, a window to start and stop each part on its own:
```bash
npm run panel
```
`npm run panel:install`, once on each PC, adds a "MineBot" shortcut (a grass-block icon) to the desktop and the Start menu that opens it without a console. The panel shows every service (Minecraft server, Basal, LLM, bot, Whisper, microphone) with its state and the PC that runs it. You can change that PC there (`roles`), start and stop the services one by one or all at once, pick the microphone from the list of the microphone PC's devices (with a 4-second level test), and set the listening mode, the push-to-talk button, the threshold, headphones and the models. A chart shows each PC's GPU load and VRAM over the last 5 minutes (`nvidia-smi`). Changes go to `config.json`. A running microphone restarts at once with the new settings; other services show "zmiany po restarcie". Closing the window stops MineBot on every PC, like Ctrl+C in `npm run play`; the Minecraft server keeps running. The server stops only with its own Stop button, which asks first and types `stop` into its window, so the world is saved. That works for a server started by the panel or `npm run play`. The other PC is reached through its agent, as with `npm run play`, and only one of the two can use it at a time. Output also goes to `logs/panel.log`. The window is Edge in app mode with its own profile; `npm run panel -- --no-window` only prints the address. `"panel": { "port": 8767 }` in `config.json` changes the port (127.0.0.1 only).

## Voice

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
| `tts` | `"piper"` | the bot's voice: `"piper"` or `"wilga"` (seven Polish voices; non-commercial license — see [voice.md](voice.md#output-text-to-speech)). Also in the panel, under Modele |
| `piperVoice`, `wilgaVoice` | `"pl_PL-gosia-medium"`, `"dorota"` | the voice of each: a Piper voice name, or one of Wilga's `dorota`, `marta`, `zosia`, `nela`, `tomasz`, `kuba`, `jerzy`. Downloaded on first use |
| `port`, `enabled` | | link port, voice on/off |

What the voice service heard is shown in your game chat, in gray, only to you (`[głos] chodź za mną`; `(?)` when it wasn't a command).

**GPU:** on an NVIDIA card recognition takes ~0.1 s instead of ~1.3 s on the CPU (RTX 3060 vs i5-11400F, Whisper small; `large-v3-turbo` ~0.26 s on the GPU). Install the CUDA libraries (~2 GB) into the venv on the PC that recognizes speech:
```bash
voice/.venv/Scripts/python -m pip install -r voice/requirements-gpu.txt
```

### Bot and player on different PCs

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

## Basal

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

## LLM

What neither Basal nor the rules understood goes to a local LLM in [Ollama](https://ollama.com) (by default Bielik 11B Q4, ~7 GB VRAM). It answers in words ("Nie umiem jeszcze budować.", a joke, health from the game state) or picks one command, which the rules must read the same way before it runs; room talk stays quiet. It never leaves the LAN. Give it a PC with `roles.llm`: `npm run setup` installs Ollama there and `npm run play` starts it and pulls `llm.model`. Without `roles`, set `llm.url` (e.g. `"http://127.0.0.1:11434"`). In game the decision shows as `[llm]`.

Settings in `config.json` → `llm`: `model` (an Ollama name or `hf.co/…` GGUF), `numCtx` (4096), `port`, `url`.
