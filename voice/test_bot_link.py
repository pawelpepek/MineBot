"""voice\\.venv\\Scripts\\python -m unittest discover voice"""
import asyncio
import json
import unittest
from urllib.parse import parse_qs, urlparse

from websockets.asyncio.server import serve as serve_websocket
from websockets.exceptions import ConnectionClosed

from bot_link import Refused, bot_link, bot_url, proof, refusal
from common import clip_path

TOKEN = "a-long-enough-random-password"
BOT_NONCE = "f" * 32


def fake_bot(received, honest=True, close_after_auth=None):
    """The bot's side of the handshake (src/net/handshake.js); records what the client sends."""
    async def handler(socket):
        nonce = parse_qs(urlparse(socket.request.path).query)["nonce"][0]
        shown = proof(TOKEN if honest else "a-guess-at-the-password", "bot", nonce, BOT_NONCE)
        await socket.send(json.dumps({"type": "challenge", "nonce": BOT_NONCE, "proof": shown}))
        try:
            async for raw in socket:
                received.append((nonce, json.loads(raw)))
                if close_after_auth:
                    await socket.close(*close_after_auth)
        except ConnectionClosed:
            pass
    return handler


async def talk_to(handler, send=None):
    async with serve_websocket(handler, "127.0.0.1", 0) as server:
        config = {"botHost": "127.0.0.1", "port": server.sockets[0].getsockname()[1], "token": TOKEN}
        async with bot_link(config) as socket:
            if send:
                await socket.send(json.dumps(send))
            await asyncio.sleep(0.05)
            if send is None:
                await socket.recv()  # the bot closes it


class BotLinkTest(unittest.TestCase):
    def test_the_proof_is_the_same_hmac_as_src_handshake_js(self):
        # test/voiceLink.test.js checks the same value
        self.assertEqual(proof(TOKEN, "bot", "0" * 32, "f" * 32),
                         "cde560f934f0b517836025f77106ae2a7800aea52dbbec0872028cd69a79f843")

    def test_the_client_proves_the_token_without_sending_it(self):
        received = []
        asyncio.run(talk_to(fake_bot(received), send={"type": "utterance", "text": "stój"}))
        (nonce, auth), (_, utterance) = received
        self.assertEqual(auth, {"type": "auth", "proof": proof(TOKEN, "voice", nonce, BOT_NONCE)})
        self.assertEqual(utterance["text"], "stój")
        self.assertNotIn(TOKEN, json.dumps(received))

    def test_nothing_is_sent_to_a_bot_that_does_not_know_the_token(self):
        received = []
        with self.assertRaises(Refused):
            asyncio.run(talk_to(fake_bot(received, honest=False), send={"type": "utterance", "text": "stój"}))
        self.assertEqual(received, [])

    def test_a_refusal_after_the_proof_is_explained(self):
        with self.assertRaises(ConnectionClosed) as caught:
            asyncio.run(talk_to(fake_bot([], close_after_auth=(4001, "wrong token"))))
        self.assertEqual(refusal(caught.exception), "wrong token - voice.token must be the same on both PCs")

    def test_without_a_token_the_url_carries_no_secret(self):
        config = {"botHost": "10.0.0.5", "port": 8765, "token": None}
        self.assertEqual(bot_url(config, "n" * 32), "ws://10.0.0.5:8765/")
        self.assertEqual(bot_url(config, "n" * 32, role="recognizer"), "ws://10.0.0.5:8765/?role=recognizer")
        url = bot_url({**config, "token": TOKEN}, "0" * 32, role="recognizer")
        self.assertEqual(url, "ws://10.0.0.5:8765/?role=recognizer&nonce=" + "0" * 32)


class ClipPathTest(unittest.TestCase):
    def test_a_reply_key_cannot_leave_the_clips_folder(self):
        self.assertEqual(clip_path("following", "Idę za tobą.").parent.name, "following")
        for key in ("../../evil", "a/b", "C:\\x", "", "..", None):
            with self.assertRaises(ValueError):
                clip_path(key, "text")

    def test_each_voice_has_its_own_clips(self):
        piper = clip_path("following", "Idę za tobą.")
        wilga = clip_path("following", "Idę za tobą.", "wilga", "marta")
        self.assertEqual(piper.parts[-4:-1], ("piper", "pl_PL-gosia-medium", "following"))
        self.assertEqual(wilga.parts[-4:-1], ("wilga", "marta", "following"))
        self.assertEqual(piper.name, wilga.name)
        for engine, voice in (("espeak", "marta"), ("wilga", ".."), ("wilga", "a/b"), ("wilga", "")):
            with self.assertRaises(ValueError):
                clip_path("following", "text", engine, voice)


if __name__ == "__main__":
    unittest.main()
