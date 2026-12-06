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
    "tts": "piper",
    "piperVoice": "pl_PL-gosia-medium",
    "wilgaVoice": "dorota",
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


TTS_ENGINES = ("piper", "wilga")
WILGA_VOICES = ("dorota", "marta", "zosia", "nela", "tomasz", "kuba", "jerzy")  # Polish ones, wilga 0.3.0
VOICE_NAME = re.compile(r"[\w.-]{1,100}")  # also names a folder of voice/clips


class PiperSpeaker:
    """Piper (voice.tts "piper"): one of its downloadable voices, e.g. pl_PL-gosia-medium."""

    def __init__(self, voice_name):
        from piper import PiperVoice

        self.voice = voice_name
        model = MODELS_DIR / f"{voice_name}.onnx"
        if not model.exists():
            MODELS_DIR.mkdir(parents=True, exist_ok=True)
            subprocess.run(
                [str(VOICE_DIR / ".venv" / "Scripts" / "python.exe"), "-m", "piper.download_voices",
                 "--download-dir", str(MODELS_DIR), voice_name],
                check=True,
            )
        self.piper = PiperVoice.load(model)

    def save(self, text, path):
        import wave

        with wave.open(str(path), "wb") as wav:
            self.piper.synthesize_wav(text, wav)


class WilgaSpeaker:
    """Wilga (voice.tts "wilga", https://huggingface.co/lion-ai/wilga): seven Polish voices, 24 kHz, CPU.

    The model (~24 MB) is downloaded into voice/models/wilga on first use. CC BY-NC 4.0: non-commercial use only.
    """

    def __init__(self, voice_name):
        import wilga
        from huggingface_hub import hf_hub_download

        if voice_name not in WILGA_VOICES:
            raise ValueError(f"voice.wilgaVoice must be one of {', '.join(WILGA_VOICES)}, not {voice_name!r}")
        self.voice = voice_name
        folder = MODELS_DIR / "wilga"
        for name in ("model.onnx", "config.json"):
            if not (folder / "pl" / name).exists():  # once there, start without asking the Hub
                hf_hub_download(wilga.REPO_ID, f"pl/{name}", local_dir=folder)
        self.tts = wilga.Wilga("pl", model_dir=str(folder / "pl"))

    def save(self, text, path):
        self.tts.save(text, str(path), voice=self.voice)


def load_speaker(config):
    """The reply voice voice.tts picks: "piper" with voice.piperVoice, or "wilga" with voice.wilgaVoice."""
    engine = config["tts"]
    if engine not in TTS_ENGINES:
        raise ValueError(f"voice.tts must be one of {', '.join(TTS_ENGINES)}, not {engine!r}")
    voice = config[f"{engine}Voice"]
    if not isinstance(voice, str) or not VOICE_NAME.fullmatch(voice):
        raise ValueError(f"voice.{engine}Voice is not a voice name: {voice!r}")
    speaker = (PiperSpeaker if engine == "piper" else WilgaSpeaker)(voice)
    speaker.engine = engine
    return speaker


def clip_path(key, text, engine="piper", voice=DEFAULTS["piperVoice"]):
    """One cached clip per voice, reply key and exact text, so edited messages and another voice get re-rendered."""
    if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9_]+", key):  # it names a folder: no "..", no path
        raise ValueError(f"not a reply key: {key!r}")
    if engine not in TTS_ENGINES or not VOICE_NAME.fullmatch(voice) or voice.strip(".") == "":
        raise ValueError(f"not a voice: {engine} {voice!r}")
    digest = hashlib.sha1(text.encode("utf-8")).hexdigest()[:10]
    return CLIPS_DIR / engine / voice / key / f"{digest}.wav"


def render_clip(speaker, key, text):
    path = clip_path(key, text, speaker.engine, speaker.voice)
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        partial = path.with_suffix(".part")
        speaker.save(text, partial)
        partial.replace(path)  # a clip cut off half-written is never played
    return path
