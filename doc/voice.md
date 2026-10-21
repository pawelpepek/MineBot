# Voice

Speech input (player → bot) and speech output (bot → player). What happens to the recognized text is in [command-tree.md](command-tree.md).

## Input: speech to text

- **Push-to-talk** (a key held while speaking). The microphone also hears game audio, the bot's own voice and other people in the room — always-on listening would trigger false commands. A wake word is a possible later alternative.
- **Whisper** via `faster-whisper`, model `small`, int8 on CPU: ~1 GB RAM, ~1 s for a 2–3 s command. Switch to `large-v3-turbo` (GPU, ~1.5–2 GB VRAM) only if recognition is too poor.
- **Vocabulary hint** — pass expected words through `initial_prompt` ("chodź, stój, atakuj, wróć, uciekaj, zombie, drewno, …"); small models misrecognize far less with it.
- Basal tolerates small recognition errors: it picks the closest option, not an exact string match.
- Ignore the microphone while the bot is speaking.
- Lighter alternative for commands only: Vosk with a fixed grammar (~50 MB Polish model, CPU). Can't handle free speech, so not the main path.

Latency budget from end of speech to reaction: Whisper ~1 s + Basal tens of ms. Urgent situations are handled by [autonomy](architecture.md#autonomy), not by waiting for a command.

## Output: text to speech

Audio plays from the speakers of the PC where the player sits (the bot PC). Mineflayer can't play custom sounds inside the game, so voice is plain system audio; the same reply is also sent to game chat.

| Option | Use | Cost |
|---|---|---|
| **Pre-recorded clips** | fixed replies ("Idę za tobą", "Zatrzymuję się", "Atakuję!", "Nie widzę cię", "Muszę się zastanowić…") | none, instant |
| **Piper** (local TTS, Polish voices) | dynamic replies ("Zebrałem 12 z 16 drewna"), LLM output | CPU, ~100 MB RAM, faster than real time |
| Windows voice (e.g. Paulina) | fallback | minimal, sounds robotic |

- Clips are generated once with Piper (or recorded by hand) into `voices/<reply-id>/*.wav`; several variants per reply, picked at random.
- Replies are short — "Atakuję!", not "Dobrze, już atakuję tego zombie".
- Piper live is added only when a reply contains variable content.

## Jokes and other free-form replies

Basal can only choose; generating anything new needs the LLM.

1. **Curated list first.** `jokes.json` with a few dozen child-friendly jokes (Minecraft, creepers, zombies), each pre-recorded. On "opowiedz kawał" the bot picks one — instant, no GPU, full control over what a child hears. Basal can pick a joke matching the situation (night → zombies, mining → pickaxe).
2. **LLM later.** Whisper → LLM (~4B) → Piper. The prompt can include the game state ("tell a short joke about running from a creeper right now").
   - Latency ~2–3 s: start Piper on the first sentence while the LLM is still generating, and play a filler clip ("Hmm, znam jeden…") first.
   - Quality: small models' Polish humour is mediocre; Bielik likely beats Qwen in Polish — test both.
   - Safety: system prompt (jokes for children, no violence or swearing, max 3 sentences), a word filter and a length limit before TTS.
3. **Hybrid.** List by default; LLM on "wymyśl nowy kawał" or occasionally. Good generated jokes can be added to the list.

LLM free text only ever goes to speech and chat — never to actions ([architecture.md](architecture.md#principle)).
