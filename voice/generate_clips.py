"""Pre-renders a voice clip for every bot message in src/messages.js in the reply voice (voice.tts).

Optional: the voice service renders missing clips on first use, this just avoids the delay.
Messages that take an argument (e.g. the mob name) are rendered with a generic word; those that need more
(a list, a position) are left to the first use.

    voice\\.venv\\Scripts\\python voice\\generate_clips.py
"""
import json
import subprocess
import sys

from common import REPO_DIR, load_speaker, load_voice_config, render_clip

DUMP_MESSAGES = (
    "const m = require('./src/messages');"
    "const out = {};"
    "for (const [k, v] of Object.entries(m)) {"
    "  try { out[k] = typeof v === 'function' ? v('wróg') : v } catch {}"
    "}"
    "process.stdout.write(JSON.stringify(out))"
)


def main():
    sys.stdout.reconfigure(encoding="utf-8")  # Polish text in a Windows console
    config = load_voice_config()
    dump = subprocess.run(["node", "-e", DUMP_MESSAGES], cwd=REPO_DIR, check=True, capture_output=True)
    messages = json.loads(dump.stdout.decode("utf-8"))
    speaker = load_speaker(config)
    for key, text in messages.items():
        path = render_clip(speaker, key, text)
        print(f"{key}: {text} -> {path.relative_to(REPO_DIR)}")


if __name__ == "__main__":
    main()
