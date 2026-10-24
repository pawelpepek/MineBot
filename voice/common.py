"""Shared helpers for the voice service and the clip generator."""
import hashlib
import json
import subprocess
from pathlib import Path

VOICE_DIR = Path(__file__).resolve().parent
REPO_DIR = VOICE_DIR.parent
MODELS_DIR = VOICE_DIR / "models"
CLIPS_DIR = VOICE_DIR / "clips"

# Must match DEFAULTS.voice in src/config.js.
DEFAULTS = {
    "enabled": True,
    "remote": False,
    "botHost": "127.0.0.1",
    "token": None,
    "port": 8765,
    "mode": "always",
    "pushToTalkKey": "v",
    "vadThreshold": 0.0015,
    "whisperModel": "small",
    "piperVoice": "pl_PL-gosia-medium",
    "inputDevice": None,
}


def load_voice_config():
    path = REPO_DIR / "config.json"
    raw = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    return {**DEFAULTS, **raw.get("voice", {})}


def load_piper(voice_name):
    """Loads a Piper voice, downloading it into voice/models on first use."""
    from piper import PiperVoice

    model = MODELS_DIR / f"{voice_name}.onnx"
    if not model.exists():
        MODELS_DIR.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            [str(VOICE_DIR / ".venv" / "Scripts" / "python.exe"), "-m", "piper.download_voices",
             "--download-dir", str(MODELS_DIR), voice_name],
            check=True,
        )
    return PiperVoice.load(model)


def clip_path(key, text):
    """One cached clip per reply key and exact text, so edited messages get re-rendered."""
    digest = hashlib.sha1(text.encode("utf-8")).hexdigest()[:10]
    return CLIPS_DIR / key / f"{digest}.wav"


def render_clip(piper, key, text):
    import wave

    path = clip_path(key, text)
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        with wave.open(str(path), "wb") as wav:
            piper.synthesize_wav(text, wav)
    return path
