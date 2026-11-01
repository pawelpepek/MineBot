"""Downloads a Whisper model into voice/models/whisper unless it is there already.

Run by `npm run setup` / `npm run play` (scripts/setup.js) on the PC that recognizes speech, so a
model changed in config.json (voice.whisperModel) is fetched before the services start.

    voice\\.venv\\Scripts\\python voice\\download_whisper.py large-v3-turbo
"""
import os
import sys

from faster_whisper import available_models
from faster_whisper.utils import download_model

from common import MODELS_DIR


def main(name):
    if os.path.isdir(name):
        return  # a local CTranslate2 model folder
    if name not in available_models() and "/" not in name:
        sys.exit(f"Unknown Whisper model '{name}' in voice.whisperModel - one of: {', '.join(available_models())}"
                 " or a Hugging Face repo id")
    cache = str(MODELS_DIR / "whisper")
    try:
        download_model(name, cache_dir=cache, local_files_only=True)
    except Exception:  # not downloaded yet
        print(f"Downloading Whisper '{name}' (large models are 1.5-3 GB)...")
        download_model(name, cache_dir=cache)
        print(f"Whisper '{name}' downloaded")


if __name__ == "__main__":
    main(sys.argv[1])
