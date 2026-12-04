"""Shared helpers for the voice service and the clip generator."""
import hashlib
import json
import os
import re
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
    "pushToTalkKey": "mouse",
    "vadThreshold": 0.0015,
    "recognizeOn": "here",
    "whisperModel": "large-v3-turbo",
    "whisperDevice": "auto",
    "piperVoice": "pl_PL-gosia-medium",
    "inputDevice": None,
    "headphones": False,
}


def enable_cuda_dlls():
    """Makes the pip-installed CUDA libraries (nvidia-cublas-cu12, nvidia-cudnn-cu12) findable on Windows.

    CTranslate2 loads them by name at runtime, so their folders must be on PATH before faster_whisper
    is imported. Does nothing when they aren't installed (CPU-only setup).
    """
    import os
    import site

    for packages in site.getsitepackages():
        for library in ("cublas", "cudnn"):
            folder = Path(packages) / "nvidia" / library / "bin"
            if folder.is_dir():
                os.environ["PATH"] = str(folder) + os.pathsep + os.environ["PATH"]
                os.add_dll_directory(str(folder))


def load_voice_config():
    # `npm run play` passes the config with the settings derived from "roles" for this PC (src/net/topology.js).
    passed = os.environ.get("MINEBOT_CONFIG")
    path = REPO_DIR / "config.json"
    if passed:
        raw = json.loads(passed)
    elif not path.exists():
        print(f"No {path} - using defaults (bot on this PC, speech recognized here)")
        return dict(DEFAULTS)
    else:
        raw = json.loads(path.read_text(encoding="utf-8"))
    voice = raw.get("voice", {})
    unknown = sorted(set(voice) - set(DEFAULTS))
    if unknown:
        print(f"Unknown keys in config.json voice section (typo?): {', '.join(unknown)}")
    if "voice" not in raw:
        print(f"No \"voice\" section in {path} - using defaults")
    return {**DEFAULTS, **voice}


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
    if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9_]+", key):  # it names a folder: no "..", no path
        raise ValueError(f"not a reply key: {key!r}")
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
