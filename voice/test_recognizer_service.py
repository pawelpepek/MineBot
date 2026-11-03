"""voice\\.venv\\Scripts\\python -m unittest discover voice"""
import asyncio
import base64
import json
import unittest

import numpy as np
from websockets.asyncio.server import serve as serve_websocket

from recognizer_service import serve


def audio_message(samples):
    pcm = np.zeros(samples, dtype="<i2").tobytes()
    return json.dumps({"type": "audio", "pcm": base64.b64encode(pcm).decode("ascii"), "mode": "always"})


class FailsOnShortAudio:
    def transcribe(self, audio):
        if len(audio) == 1:
            raise RuntimeError("CUDA failed with error out of memory")
        return "stój"


class RecognizerServiceTest(unittest.TestCase):
    def test_a_failed_utterance_does_not_end_the_service(self):
        async def scenario():
            replies = asyncio.Queue()

            async def bot(socket):
                await socket.send("not json")
                await socket.send(audio_message(1))  # makes the recognizer raise
                await socket.send(audio_message(2))
                await replies.put(json.loads(await socket.recv()))

            async with serve_websocket(bot, "127.0.0.1", 0) as server:
                port = server.sockets[0].getsockname()[1]
                service = asyncio.create_task(serve({"botHost": "127.0.0.1", "port": port, "token": None},FailsOnShortAudio()))
                try:
                    return await asyncio.wait_for(replies.get(), timeout=5)
                finally:
                    service.cancel()

        reply = asyncio.run(scenario())
        self.assertEqual(reply["type"], "utterance")
        self.assertEqual(reply["text"], "stój")

    def test_the_gpu_is_warmed_while_the_player_speaks(self):
        calls = []

        class Warming:
            def start_warming(self):
                calls.append("start")

            def stop_warming(self):
                calls.append("stop")

            def transcribe(self, audio):
                calls.append("transcribe")
                return "stój"

        async def scenario():
            replies = asyncio.Queue()

            async def bot(socket):
                for kind in ("speechStarted", "speechDropped", "speechStarted"):
                    await socket.send(json.dumps({"type": kind}))
                await socket.send(audio_message(2))
                await replies.put(json.loads(await socket.recv()))

            async with serve_websocket(bot, "127.0.0.1", 0) as server:
                port = server.sockets[0].getsockname()[1]
                service = asyncio.create_task(serve({"botHost": "127.0.0.1", "port": port, "token": None}, Warming()))
                try:
                    return await asyncio.wait_for(replies.get(), timeout=5)
                finally:
                    service.cancel()

        self.assertEqual(asyncio.run(scenario())["text"], "stój")
        self.assertEqual(calls, ["start", "stop", "start", "transcribe"])


if __name__ == "__main__":
    unittest.main()
