"""Voice service: microphone → speech recognition → bot, and bot replies → speakers. See doc/voice.md.

Runs on the PC with the player's microphone and speakers. Two listening modes (voice.mode):
  "always"        listens all the time and cuts speech into utterances by loudness (default)
  "push-to-talk"  records only while voice.pushToTalkKey is held: a side mouse button by default
                  ("mouse" either, "mouse4" back, "mouse5" forward) or a keyboard key (push_to_talk.py)
Recognition (voice.recognizeOn):
  "here"  Whisper runs in this process
  "bot"   the audio goes to the bot's PC, where recognizer_service.py runs Whisper on the GPU
Talks to the bot over ws://<voice.botHost>:<voice.port>/?token=<voice.token> (src/voiceLink.js):
    → {"type": "utterance", "text", "mode"} or {"type": "audio", "pcm", "mode"}
    → {"type": "speechStarted"}, then the audio or {"type": "speechDropped"}: the recognizer keeps
      the GPU warm meanwhile (speech.py, Recognizer.start_warming)
    ← {"type": "say", "key", "text"}

    voice\\.venv\\Scripts\\python voice\\voice_service.py
"""
import asyncio
import base64
import json
import queue
import sys
import threading
import time
from urllib.parse import quote

import numpy as np
import sounddevice as sd
import soundfile as sf
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, InvalidStatus

import push_to_talk
from common import load_piper, load_voice_config, render_clip
from segmenter import SpeechSegmenter
from speech import MIN_SPEECH_S, WHISPER_RATE, to_whisper

RECONNECT_S = 3
BLOCK_S = 0.03
ECHO_TAIL_S = 0.4  # keep ignoring the mic a moment after the bot stops talking


class VoiceService:
    def __init__(self, config):
        self.config = config
        self.mode = config["mode"]
        self.recognizer = None
        if config["recognizeOn"] == "here":
            from speech import Recognizer
            print(f"Loading Whisper '{config['whisperModel']}' (first run downloads it)...")
            self.recognizer = Recognizer(config["whisperModel"], config["whisperDevice"])
            print(f"Whisper runs on the {self.recognizer.device.upper()}")
        else:
            print("Speech is recognized on the bot's PC")
        print(f"Loading Piper voice '{config['piperVoice']}'...")
        self.piper = load_piper(config["piperVoice"])

        device = config["inputDevice"]
        info = sd.query_devices(device, "input")
        self.device = device
        self.rate = int(info["default_samplerate"])
        print(f"Microphone: {info['name']}")

        self.segmenter = SpeechSegmenter(self.rate, min_threshold=config["vadThreshold"])
        self.recording = False  # push-to-talk key or button held
        self.chunks = []
        self.mute_until = 0.0
        self.utterances = queue.Queue()
        self.loop = None
        self.socket = None

    # --- microphone (PortAudio callback thread) ---

    def on_audio(self, data, *_):
        chunk = data[:, 0].copy()
        if time.monotonic() < self.mute_until:
            if self.segmenter.speaking:
                self.speech_dropped()
            self.segmenter.reset()  # the bot is talking: don't hear it as a command
            return
        if self.mode == "push-to-talk":
            if self.recording:
                self.chunks.append(chunk)
            return
        was_speaking = self.segmenter.speaking
        utterance = self.segmenter.feed(chunk)
        if utterance is not None:
            self.utterances.put(utterance)
        elif self.segmenter.speaking and not was_speaking:
            self.speech_started()

    # --- push-to-talk (keyboard or mouse hook thread) ---

    def on_key_down(self):
        if self.recording:
            return  # key auto-repeat
        sd.stop()  # talking over the bot cuts it off
        self.mute_until = 0.0
        self.chunks = []
        self.recording = True
        self.speech_started()

    def on_key_up(self):
        if not self.recording:
            return
        self.recording = False
        if self.chunks:
            self.utterances.put(np.concatenate(self.chunks))
        else:
            self.speech_dropped()

    # --- warm the GPU while the player speaks: an idle one recognizes twice as slowly (speech.py) ---

    def speech_started(self):
        if self.recognizer is not None:
            self.recognizer.start_warming()
        else:
            self.send_soon({"type": "speechStarted"}, quiet=True)

    def speech_dropped(self):
        if self.recognizer is not None:
            self.recognizer.stop_warming()
        else:
            self.send_soon({"type": "speechDropped"}, quiet=True)

    # --- each utterance: recognize here, or ship the audio to the bot (worker thread) ---

    def process_forever(self):
        while True:
            utterance = self.utterances.get()
            try:
                self.process(utterance)
            except Exception as error:  # an exception here would end the thread and leave the service deaf
                print(f"Could not handle speech: {error!r}")

    def process(self, utterance):
        audio = to_whisper(utterance, self.rate)
        if len(audio) < MIN_SPEECH_S * WHISPER_RATE:
            self.speech_dropped()
            return
        if self.recognizer is None:
            pcm = (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()
            self.send_soon({"type": "audio", "pcm": base64.b64encode(pcm).decode("ascii"), "mode": self.mode})
            print(f"Sent {len(audio) / WHISPER_RATE:.1f} s of speech to the bot")
            return
        started = time.perf_counter()
        text = self.recognizer.transcribe(audio)
        print(f"Heard ({len(audio) / WHISPER_RATE:.1f} s audio, {time.perf_counter() - started:.2f} s): {text!r}")
        if text:
            self.send_soon({"type": "utterance", "text": text, "mode": self.mode})

    def send_soon(self, message, quiet=False):
        if self.loop is not None:
            asyncio.run_coroutine_threadsafe(self.send(message, quiet), self.loop)

    # --- bot link (asyncio thread) ---

    async def send(self, message, quiet=False):
        if self.socket is None:
            if not quiet:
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
                async with connect(url, max_size=None) as socket:
                    self.socket = socket
                    print(f"Connected to the bot at {address}")
                    async for raw in socket:
                        try:
                            message = json.loads(raw)
                            if message.get("type") == "say":
                                await asyncio.to_thread(self.speak, message["key"], message["text"])
                        except Exception as error:  # a reply that fails to play must not end the service
                            print(f"Could not play a reply: {error!r}")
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
        if not self.config["headphones"]:  # from speakers the mic would hear the bot as a command
            self.mute_until = time.monotonic() + len(data) / rate + ECHO_TAIL_S
        sd.play(data, rate)


def main():
    sys.stdout.reconfigure(encoding="utf-8")  # Polish text in a Windows console
    config = load_voice_config()
    where = "on the bot's PC" if config["recognizeOn"] == "bot" else "here"
    print(f"Bot at {config['botHost']}:{config['port']}, mode {config['mode']}, speech recognized {where}")
    service = VoiceService(config)
    stream = sd.InputStream(samplerate=service.rate, channels=1, dtype="float32", device=service.device,
                            blocksize=int(service.rate * BLOCK_S), callback=service.on_audio)
    stream.start()
    threading.Thread(target=service.process_forever, daemon=True).start()
    if service.mode == "push-to-talk":
        key = config["pushToTalkKey"]
        push_to_talk.start(key, service.on_key_down, service.on_key_up)
        print(f"Ready. Hold {push_to_talk.describe(key)} and speak.")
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
