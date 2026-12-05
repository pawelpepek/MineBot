# Voice

Speech input (player → bot) and speech output (bot → player). What happens to the recognized text is in [command-tree.md](command-tree.md).

## Implementation

```
voice/voice_service.py (Python 3.12)                       bot (Node.js)
  mic → segmenter (or hold a side mouse button) → Whisper turbo (GPU) ── utterance ─▶ src/net/voiceLink.js → decider → tasks
  speakers ◀── Piper clip (cached per text) ◀────────── say ────── say(key) → also game chat
```

- **Modes** (`voice.mode`): `always` (default) listens continuously; `push-to-talk` records only while `voice.pushToTalkKey` is held. Holding V turned out to be impractical while playing (it ties up the left hand that moves), so always-on became the default, and push-to-talk now defaults to the side mouse buttons: `"mouse"` either of them, `"mouse4"` the back one (XButton1), `"mouse5"` the forward one (XButton2); any other value is a keyboard key. The buttons are read with a `pynput` listener (`voice/push_to_talk.py`) that doesn't swallow the clicks; vanilla Minecraft binds nothing to them. Holding both counts as one recording.
- **Always-on segmentation** (`voice/segmenter.py`): 30 ms blocks; the noise floor is the 20th percentile of the last 3 s of level while idle (so steady game audio or a fan counts as noise), after 0.5 s of calibration. Speech starts after 120 ms above max(`vadThreshold`, 4 × noise floor) and ends after 500 ms below that or below 1/5 of the utterance's own peak, max 5 s, with 300 ms of pre-roll. The peak rule came from the first real session: game audio kept the level above the threshold after the player stopped, and commands were cut only at the old 8 s limit (6–8 s utterances for "Zostań tu", "Uciekaj"). Whisper's VAD then drops segments with no speech; the parser ignores everything that isn't a command.
- **In always-on mode** the bot stays quiet about non-commands (no "Nie rozumiem."). It used to log only utterances that were commands, to keep room conversation out of `logs/`; since commands split by pauses are joined back (`src/commands/fragments.js`) every utterance is logged, to see how the joining does. `logs/` is local and git-ignored.
- **No echo:** the mic is ignored while the bot's reply plays and 0.4 s after. In push-to-talk mode pressing the button cuts the bot off instead. In always-on mode this made the bot deaf whenever it talked — and it talks a lot ("Idę za tobą.", "Co mam zebrać?") — so with headphones `voice.headphones: true` keeps the mic open: they don't leak the bot's voice into it. With speakers that would be dangerous, not just noisy: several replies contain commands ("Powiedz „wróć po rzeczy”", "Na przykład: zbierz 16 drewna", "Idę spać."). Speakers with an open mic would need the bot to strip its own recent replies from what it hears (not done).
- **Quiet mics:** each utterance is peak-normalized (max 30× gain) before Whisper. `voice/mic_check.py` records all microphones at once and prints their levels to pick `voice.inputDevice`.
- **Tests:** `voice/test_segmenter.py`, `voice/test_push_to_talk.py` (`voice/.venv/Scripts/python -m unittest discover voice`). Streaming four Piper commands with pauses and noise through the segmenter and Whisper recognized all four, also at 1/20 of the volume.

- **Where it runs:** the voice service belongs on the PC with the player's microphone and speakers. In our setup that is **not** the bot's PC: the player sits at the server PC, the bot runs on the son's PC. So the bot listens on the LAN (`voice.remote: true` → `0.0.0.0:8765`) and the voice service connects to `voice.botHost`. A shared `voice.token` (16+ characters, not an example from [setup.md](setup.md)) is required in that mode — otherwise anyone on the network could give the bot commands, or connect as the recognizer and hear the room. The token never crosses the network: the client connects with a nonce, the bot answers with its own and an HMAC proof, the client checks it (so it sends nothing, not even audio, to an impostor) and proves the token in turn (`src/net/handshake.js`, `voice/bot_link.py`, the same handshake as the MineBot agent). A wrong proof is closed with 4001. Only one recognizer may be connected at a time — a second one is refused (4000) rather than handed the audio — and a ping every 15 s drops a connection that died without closing, so a recognizer reconnecting after a network break gets in again. The rest of the link is not encrypted: what was said and the bot's replies are readable on the LAN. Whisper then runs on the player's PC's CPU.
- **Where recognition runs** (`voice.recognizeOn`): `here` (in the voice service) or `bot` — the voice service sends each utterance's audio (16 kHz int16, base64) to the bot, which passes it to `voice/recognizer_service.py` (connected to `voice.botHost` with `?role=recognizer` — locally, or from another PC when `roles.whisper` puts it there; started by `npm run play`), and the recognized text comes back as an utterance. We use `bot`: the player's PC records and plays, the son's PC recognizes on its RTX 3060.
- **Latency** (Whisper small, synthesized commands): CPU i5-11400F ~1.3 s per command regardless of beam size or threads (Whisper always encodes a 30 s window); GPU RTX 3060 ~0.12 s. Player audio → bot link → GPU recognizer → reply back to the player measured 0.35 s end to end on the LAN. Plus 0.5 s of silence before an utterance counts as finished (was 0.7 s). `large-v3-turbo` on the GPU: ~0.26 s.
- **Idle GPU** (Nov 2026): in game turbo took ~0.50 s per command, not 0.26 s. The RTX 3060 lowers its clocks within seconds of idling: after 3–20 s idle turbo takes 0.47–0.60 s and small 0.34–0.38 s, while back-to-back calls take 0.26 s and 0.12 s. A loaded, idle Bielik changes nothing. A single kernel beforehand doesn't bring the clocks back (0.45–0.56 s), but a steady load does. So the voice service sends `speechStarted` when push-to-talk is pressed or the segmenter hears speech start, then sends the audio, or `speechDropped` if the utterance is too short or cut off by the bot's voice. The bot passes both to the recognizer, which encodes silence in a loop until the audio comes (`Recognizer.start_warming`, ~15 ms per encode, at most 8 s); with a local recognizer the voice service warms it directly. Measured with turbo after 10 s idle and 1 s of speaking: 0.59 → 0.26 s. Basal and the LLM run on the same GPU right after Whisper, so they should gain too; not measured yet. The load-time warm-up never ran: `transcribe()` is lazy, so the first command after a start took 1.9 s; it now reads the segments (0.3 s).
- **GPU setup:** CTranslate2 needs cuBLAS 12 and cuDNN 9; on Windows they come from pip (`voice/requirements-gpu.txt`, ~2 GB) and `voice/common.py` puts their folders on PATH before faster-whisper loads. `whisperDevice: "auto"` falls back to the CPU when they're missing.
- **What was heard** is shown to the owner in game chat via `/tellraw` (gray, private; `(?)` when not a command), so misrecognitions are visible while playing. In always-on mode, sentences Basal confidently classes as not-a-command are left out — the first Basal session showed many `(?)` lines that meant nothing (room talk, game audio).
- **Hallucination filter** (`voice/speech.py`): segments Whisper itself flags as likely non-speech (`no_speech_prob` > 0.6 and `avg_logprob` < −1) are dropped, and so are utterances that are only a known Polish hallucination ("Dziękuję.", "Napisy stworzone przez społeczność Amara.org", …) or only punctuation. Two more from always-on play (Oct 2026), where 81 of 572 utterances were only "Dzień dobry." or "Cześć." heard from noise, and joined to real commands they garbled them ("Wykop szesnaście." + "Dzień dobry, do zobaczenia." matched a daylight detector): an utterance that is nothing but greetings and known hallucinations, any number of times, is dropped; and so is one made only of the nouns at the end of the Whisper prompt, two or more ("Szkielet, miedź, ziemia, piasek." — Whisper reading its prompt back). A single noun stays: "Węgiel." may answer "Co mam zebrać?". `large-v3-turbo` brought its own (first session, Oct 2026): "KONIEC!" in 97 of 280 utterances — never once in 1825 with `small` — and Basal took 90 of them as STOP, stopping the bot about every 50 s; plus "Dziękuje za oglądanie.", "Wszelkie prawa zastrzeżone." and "Zdjęcia". All four are on the list; "koniec" isn't a command word in the rules. Tested in `voice/test_speech.py`.
- **Link:** WebSocket, port 8765. The bot is the server (`src/net/voiceLink.js`) and keeps it open across reconnects to Minecraft; the voice service connects and retries every 3 s. Messages: `{"type": "utterance", "text"}` in, `{"type": "say", "key", "text"}` out.
- **Recognition:** the microphone is recorded at its own rate and resampled to 16 kHz; `beam_size=5`, `language="pl"`, VAD on, vocabulary as `initial_prompt`. An utterance that isn't a command gets "Nie rozumiem."; every utterance is logged with `source: "voice"`.
- **Replies:** `voice/clips/<key>/<sha1 of text>.wav`, rendered by Piper (`pl_PL-gosia-medium`). `voice/generate_clips.py` pre-renders all messages from `src/messages.js`; anything else (e.g. "Uwaga, zombie!" with the mob's name) is rendered on first use and cached. Editing a message changes its hash, so it gets re-rendered.
- **No talking into the mic:** pressing push-to-talk stops the bot's playback, and the bot doesn't start a reply while recording.
- **Python 3.12** because faster-whisper (via `av`, `ctranslate2`) and Piper (`onnxruntime`) have no wheels for 3.15 yet; the venv lives in `voice/.venv` (git-ignored, like `voice/models/` and `voice/clips/`).
- **First measurements** (Piper's voice fed to Whisper small, 11 commands): 8–9 recognized, ~1.3 s each on the i5-11400F; Whisper loads in ~5 s once downloaded. Misses were short single words ("Stój" → "Soj", "Broń mnie" → "Ponie mnie", "Zabij tego" → "Zabitego"); without the vocabulary prompt "Atakuj" became "A tak, kwi". A real voice still has to be measured — then decide about `large-v3-turbo`.

## Input: speech to text

- **Always-on listening by default, push-to-talk as an option.** The microphone also hears game audio, the bot's own voice and other people in the room; that is handled by the adaptive noise floor, muting during the bot's replies, and acting only on recognized commands. Remaining risk: a command word said to someone else in the room ("stój!") is obeyed. A wake word ("Bot, …") is the fix if that becomes a problem.
- **Whisper** via `faster-whisper`, model `large-v3-turbo` on the GPU (int8_float16): ~1 GB VRAM, ~0.26 s per short command. It was `small` (~0.4 GB, ~0.11 s) until Oct 2026; switched at the maintainer's request. Synthetic Piper commands, 10 phrases: turbo 5 exact ("Zabij tego zombie", "Ile masz drewna?" right), small 4 ("Zabitego Zombie", "Ile masz drewno?"); both miss "Wróć" → "Wódz" and "Uciekaj". A real voice in game still has to show the difference. On the CPU only `small` is fast enough.
- **Changing the model:** set `voice.whisperModel` in `config.json`; `npm run play` (its setup step, `voice/download_whisper.py`) downloads it into `voice/models/whisper/` before the recognizer starts, on whichever PC has `roles.whisper` — under a second when it is there already; an unknown name stops the start with the list of valid ones. A change takes effect on the next `npm run play`.
- **Vocabulary hint** — pass expected words through `initial_prompt` ("chodź, stój, atakuj, wróć, uciekaj, zombie, drewno, …"); small models misrecognize far less with it.
- Basal tolerates small recognition errors: it picks the closest option, not an exact string match.
- Ignore the microphone while the bot is speaking.
- Lighter alternative for commands only: Vosk with a fixed grammar (~50 MB Polish model, CPU). Can't handle free speech, so not the main path.

Latency budget from end of speech to reaction: Whisper ~1 s + Basal tens of ms. Urgent situations are handled by [autonomy](architecture.md#autonomy), not by waiting for a command.

## Output: text to speech

Audio plays from the speakers of the PC where the player sits (the server PC, pc1, where the voice service runs). Mineflayer can't play custom sounds inside the game, so voice is plain system audio; the same reply is also sent to game chat.

| Option | Use | Cost |
|---|---|---|
| **Pre-recorded clips** | fixed replies ("Idę za tobą", "Zatrzymuję się", "Atakuję!", "Nie widzę cię", "Muszę się zastanowić…") | none, instant |
| **Piper** (local TTS, Polish voices) | dynamic replies ("Zebrałem 12 z 16 drewna"), LLM output | CPU, ~100 MB RAM, faster than real time |
| Windows voice (e.g. Paulina) | fallback | minimal, sounds robotic |

- Clips are generated with Piper into `voice/clips/<key>/` (see [Implementation](#implementation)); several variants per reply, picked at random, and hand-recorded clips are possible later.
- Replies are short — "Atakuję!", not "Dobrze, już atakuję tego zombie".
- Piper live is added only when a reply contains variable content.

## Jokes and other free-form replies

Basal can only choose; generating anything new needs the LLM.

1. **Curated list first.** `jokes.json` with a few dozen child-friendly jokes (Minecraft, creepers, zombies), each pre-recorded. On "opowiedz kawał" the bot picks one — instant, no GPU, full control over what a child hears. Basal can pick a joke matching the situation (night → zombies, mining → pickaxe).
2. **LLM later.** Whisper → LLM → Piper. The prompt can include the game state ("tell a short joke about running from a creeper right now").
   - Latency ~2–3 s: start Piper on the first sentence while the LLM is still generating, and play a filler clip ("Hmm, znam jeden…") first.
   - Quality: small models' Polish humour is mediocre; Bielik likely beats Qwen in Polish — test both.
   - Safety: system prompt (jokes for children, no violence or swearing, max 3 sentences), a word filter and a length limit before TTS.
3. **Hybrid.** List by default; LLM on "wymyśl nowy kawał" or occasionally. Good generated jokes can be added to the list.

LLM free text only ever goes to speech and chat — never to actions ([architecture.md](architecture.md#principle)).
