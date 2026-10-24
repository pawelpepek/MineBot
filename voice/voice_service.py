"""Voice service: microphone → Whisper → bot, and bot replies → speakers. See doc/voice.md.

Two modes (voice.mode in config.json):
  "always"        listens all the time and cuts speech into utterances by loudness (default)
  "push-to-talk"  records only while voice.pushToTalkKey (default V) is held
Runs on the PC with the player's microphone and speakers. Talks to the bot over
ws://<voice.botHost>:<voice.port>/?token=<voice.token> (src/voiceLink.js):
    → {"type": "utterance", "text": ..., "mode": ...}    ← {"type": "say", "key": ..., "text": ...}

    voice\\.venv\\Scripts\\python voice\\voice_service.py
"""
import asyncio
import json
import queue
import sys
import threading
import time
from urllib.parse import quote

import numpy as np
import sounddevice as sd
import soundfile as sf
from faster_whisper import WhisperModel
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, InvalidStatus

from common import MODELS_DIR, load_piper, load_voice_config, render_clip
from segmenter import SpeechSegmenter

WHISPER_RATE = 16000
MIN_SPEECH_S = 0.3
RECONNECT_S = 3
BLOCK_S = 0.03
ECHO_TAIL_S = 0.4  # keep ignoring the mic a moment after the bot stops talking
MAX_GAIN = 30  # quiet mics get boosted before Whisper, but not noise into nonsense

# Expected words, passed to Whisper as a prompt: small models misrecognize far less with it.
VOCABULARY = (
    "Polecenia dla bota: chodź, za mną, chodź tu, do mnie, wróć, stój, stop, przestań, zostań, czekaj, "
    "broń mnie, atakuj, zabij, uciekaj, weź to, podnieś, łap, ustaw spawn, idź spać, śpij. "
    "Zombie, szkielet, creeper, pająk, drewno, kamień."
)


def to_whisper(audio, rate):
    """Mono float32 at the mic's rate → 16 kHz, peak-normalized."""
    if rate != WHISPER_RATE:
        positions = np.linspace(0, len(audio) - 1, int(len(audio) * WHISPER_RATE / rate))
        audio = np.interp(positions, np.arange(len(audio)), audio)
    peak = float(np.abs(audio).max()) if len(audio) else 0.0
    if peak > 0:
        audio = audio * min(MAX_GAIN, 0.9 / peak)
    return audio.astype(np.float32)


class VoiceService:
    def __init__(self, config):
        self.config = config
        self.mode = config["mode"]
        print(f"Loading Whisper '{config['whisperModel']}' (first run downloads it)...")
        self.whisper = WhisperModel(config["whisperModel"], device="cpu", compute_type="int8",
                                    download_root=str(MODELS_DIR / "whisper"))
        print(f"Loading Piper voice '{config['piperVoice']}'...")
        self.piper = load_piper(config["piperVoice"])

        device = config["inputDevice"]
        info = sd.query_devices(device, "input")
        self.device = device
        self.rate = int(info["default_samplerate"])
        print(f"Microphone: {info['name']}")

        self.segmenter = SpeechSegmenter(self.rate, min_threshold=config["vadThreshold"])
        self.recording = False  # push-to-talk key held
        self.chunks = []
        self.mute_until = 0.0
        self.utterances = queue.Queue()
        self.loop = None
        self.socket = None

    # --- microphone (PortAudio callback thread) ---

    def on_audio(self, data, *_):
        chunk = data[:, 0].copy()
        if time.monotonic() < self.mute_until:
            self.segmenter.reset()  # the bot is talking: don't hear it as a command
            return
        if self.mode == "push-to-talk":
            if self.recording:
                self.chunks.append(chunk)
            return
        utterance = self.segmenter.feed(chunk)
        if utterance is not None:
            self.utterances.put(utterance)

    # --- push-to-talk (keyboard hook thread) ---

    def on_key_down(self, _event):
        if self.recording:
            return  # key auto-repeat
        sd.stop()  # talking over the bot cuts it off
        self.mute_until = 0.0
        self.chunks = []
        self.recording = True

    def on_key_up(self, _event):
        if not self.recording:
            return
        self.recording = False
        if self.chunks:
            self.utterances.put(np.concatenate(self.chunks))

    # --- recognition (worker thread, one utterance at a time) ---

    def recognize_forever(self):
        while True:
            audio = to_whisper(self.utterances.get(), self.rate)
            if len(audio) < MIN_SPEECH_S * WHISPER_RATE:
                continue
            started = time.perf_counter()
            segments, _ = self.whisper.transcribe(audio, language="pl", initial_prompt=VOCABULARY, beam_size=5,
                                                  vad_filter=True, condition_on_previous_text=False,
                                                  without_timestamps=True)
            text = "".join(segment.text for segment in segments).strip()
            print(f"Heard ({len(audio) / WHISPER_RATE:.1f} s audio, {time.perf_counter() - started:.1f} s): {text!r}")
            if text:
                message = {"type": "utterance", "text": text, "mode": self.mode}
                asyncio.run_coroutine_threadsafe(self.send(message), self.loop)

    # --- bot link (asyncio thread) ---

    async def send(self, message):
        if self.socket is None:
            print("Not connected to the bot - is it running?")
            return
        await self.socket.send(json.dumps(message, ensure_ascii=False))

    async def run(self):
        self.loop = asyncio.get_running_loop()
        address = f"ws://{self.config['botHost']}:{self.config['port']}"
        token = self.config["token"]
        url = f"{address}/?token={quote(token)}" if token else address
        print(f"Connecting to the bot at {address}...")
        while True:
            try:
                async with connect(url) as socket:
                    self.socket = socket
                    print(f"Connected to the bot at {address}")
                    async for raw in socket:
                        message = json.loads(raw)
                        if message.get("type") == "say":
                            await asyncio.to_thread(self.speak, message["key"], message["text"])
            except InvalidStatus as error:
                print(f"The bot refused the connection ({error.response.status_code}) - "
                      "voice.token must be the same in both config.json files.")
            except (OSError, ConnectionClosed):
                pass  # bot not running (yet), or restarted
            finally:
                self.socket = None
            await asyncio.sleep(RECONNECT_S)

    def speak(self, key, text):
        if self.recording:
            return  # never talk into the microphone
        data, rate = sf.read(render_clip(self.piper, key, text), dtype="float32")
        self.mute_until = time.monotonic() + len(data) / rate + ECHO_TAIL_S
        sd.play(data, rate)


def main():
    sys.stdout.reconfigure(encoding="utf-8")  # Polish text in a Windows console
    config = load_voice_config()
    service = VoiceService(config)
    stream = sd.InputStream(samplerate=service.rate, channels=1, dtype="float32", device=service.device,
                            blocksize=int(service.rate * BLOCK_S), callback=service.on_audio)
    stream.start()
    threading.Thread(target=service.recognize_forever, daemon=True).start()
    if service.mode == "push-to-talk":
        import keyboard
        key = config["pushToTalkKey"]
        keyboard.on_press_key(key, service.on_key_down)
        keyboard.on_release_key(key, service.on_key_up)
        print(f"Ready. Hold '{key.upper()}' and speak.")
    else:
        print("Ready. Listening - just speak a command.")
    try:
        asyncio.run(service.run())
    except KeyboardInterrupt:
        pass
    finally:
        stream.stop()


if __name__ == "__main__":
    main()
