"""Recognizer for a voice service on another PC: runs Whisper on a PC with a GPU, usually the bot's.

The player's PC only records and plays (voice.recognizeOn: "bot" there); it sends each utterance's
audio to the bot, which hands it to this process and handles the text that comes back. Connects to
the bot at voice.botHost (127.0.0.1 when Whisper runs next to the bot).
Started by `npm run play` on the PC that has roles.whisper (or on the bot's PC when voice.remote is
true, without "roles"). See doc/voice.md.

    voice\\.venv\\Scripts\\python voice\\recognizer_service.py
"""
import asyncio
import base64
import json
import sys
import time
from urllib.parse import quote

import numpy as np
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, InvalidStatus

from common import load_voice_config
from speech import WHISPER_RATE, Recognizer

RECONNECT_S = 3


async def serve(config, recognizer):
    query = f"role=recognizer&token={quote(config['token'])}" if config["token"] else "role=recognizer"
    url = f"ws://{config['botHost']}:{config['port']}/?{query}"
    while True:
        try:
            async with connect(url, max_size=None) as socket:
                print("Connected to the bot, waiting for speech")
                async for raw in socket:
                    try:
                        await recognize(socket, recognizer, json.loads(raw))
                    except ConnectionClosed:
                        raise
                    except Exception as error:  # e.g. out of GPU memory: skip this utterance, keep serving
                        print(f"Could not recognize speech: {error!r}")
        except InvalidStatus as error:
            print(f"The bot refused the connection ({error.response.status_code})")
        except (OSError, ConnectionClosed):
            pass  # bot not running (yet), or restarted
        await asyncio.sleep(RECONNECT_S)


async def recognize(socket, recognizer, message):
    kind = message.get("type")
    if kind == "speechStarted":  # the player is speaking: warm the GPU until the audio comes
        recognizer.start_warming()
    elif kind == "speechDropped":
        await asyncio.to_thread(recognizer.stop_warming)
    if kind != "audio":
        return
    audio = np.frombuffer(base64.b64decode(message["pcm"]), dtype=np.int16).astype(np.float32) / 32768
    started = time.perf_counter()
    text = await asyncio.to_thread(recognizer.transcribe, audio)
    took = time.perf_counter() - started
    print(f"Heard ({len(audio) / WHISPER_RATE:.1f} s audio, {took:.2f} s): {text!r}")
    if text:
        await socket.send(json.dumps({"type": "utterance", "text": text, "mode": message.get("mode"),
                                      "recognizeSeconds": round(took, 2)}, ensure_ascii=False))


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    config = load_voice_config()
    print(f"Loading Whisper '{config['whisperModel']}'...")
    recognizer = Recognizer(config["whisperModel"], config["whisperDevice"])
    print(f"Whisper runs on the {recognizer.device.upper()}")
    try:
        asyncio.run(serve(config, recognizer))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
