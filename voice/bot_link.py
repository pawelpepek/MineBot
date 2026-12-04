"""The connection to the bot (src/net/voiceLink.js) for the voice service and the recognizer.

With voice.token set, both sides prove they know it before anything else, as src/net/handshake.js does;
the token itself never crosses the network:
  1. connect with ?nonce=<ours>
  2. the bot sends {"type": "challenge", "nonce": <its>, "proof": HMAC(token, "bot|<ours>|<its>")}
  3. check that proof (nothing is sent to an impostor), answer {"type": "auth", "proof": HMAC(token, "voice|...")}
Without a token (everything on one PC, the link on localhost) the connection is used as it is.
"""
import asyncio
import hashlib
import hmac
import json
import re
import secrets
from contextlib import asynccontextmanager
from urllib.parse import urlencode

from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, InvalidStatus

HANDSHAKE_TIMEOUT_S = 10


class Refused(Exception):
    """The other side doesn't know the token, or the bot turned us away."""


def proof(token, who, client_nonce, server_nonce):
    return hmac.new(token.encode("utf-8"), f"{who}|{client_nonce}|{server_nonce}".encode("utf-8"),
                    hashlib.sha256).hexdigest()


def is_nonce(value):
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{32}", value) is not None


def bot_url(config, nonce, role=None):
    query = {}
    if role:
        query["role"] = role
    if config["token"]:
        query["nonce"] = nonce
    address = f"ws://{config['botHost']}:{config['port']}/"
    return f"{address}?{urlencode(query)}" if query else address


async def authenticate(socket, token, nonce):
    """Steps 2–3. Raises Refused when the bot can't prove it knows the token."""
    message = json.loads(await asyncio.wait_for(socket.recv(), HANDSHAKE_TIMEOUT_S))
    server_nonce = message.get("nonce")
    if message.get("type") != "challenge" or not is_nonce(server_nonce) or \
            not hmac.compare_digest(proof(token, "bot", nonce, server_nonce), str(message.get("proof", ""))):
        raise Refused("what answers there doesn't know voice.token - nothing was sent to it")
    await socket.send(json.dumps({"type": "auth", "proof": proof(token, "voice", nonce, server_nonce)}))


@asynccontextmanager
async def bot_link(config, role=None):
    nonce = secrets.token_hex(16)
    async with connect(bot_url(config, nonce, role), max_size=None) as socket:
        if config["token"]:
            await authenticate(socket, config["token"], nonce)
        yield socket


def refusal(error):
    """Why the bot ended or refused the connection, or None for an ordinary disconnect."""
    if isinstance(error, Refused):
        return str(error)
    if isinstance(error, InvalidStatus):
        return f"HTTP {error.response.status_code} - update MineBot on both PCs (git pull)"
    if isinstance(error, ConnectionClosed) and error.rcvd is not None and error.rcvd.code in (4000, 4001):
        hint = " - voice.token must be the same on both PCs" if "token" in error.rcvd.reason else ""
        return f"{error.rcvd.reason}{hint}"
    return None
