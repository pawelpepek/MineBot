"""Shows which microphone hears you: records all inputs at once while you speak, then prints levels.

    voice\\.venv\\Scripts\\python voice\\mic_check.py

Put the winning device's number or name into config.json → voice.inputDevice.

    voice\\.venv\\Scripts\\python voice\\mic_check.py --json [--seconds 4]

prints the input devices as JSON for the MineBot panel (scripts/panel.js), with their levels when
--seconds is above 0. Each device's "query" is what to put in voice.inputDevice: its name with the
host API, which sounddevice matches exactly, so it stays right when the device numbers change.
"""
import argparse
import json
import sys
import time

import numpy as np
import sounddevice as sd

SECONDS = 5
MME = 0  # one entry per physical device; the other host APIs list the same devices again


def input_devices():
    return [(i, d) for i, d in enumerate(sd.query_devices()) if d["max_input_channels"] > 0 and d["hostapi"] == MME]


def record_levels(devices, seconds, on_error=None):
    """Records every device at once for `seconds`; returns {index: [block levels]}."""
    levels = {i: [] for i, _ in devices}
    streams = []
    for i, device in devices:
        try:
            stream = sd.InputStream(device=i, channels=1, dtype="float32",
                                    samplerate=int(device["default_samplerate"]),
                                    callback=lambda data, *_, i=i: levels[i].append(float(np.sqrt((data ** 2).mean()))))
            stream.start()
            streams.append(stream)
        except Exception as error:  # a device that can't open is itself the answer
            levels.pop(i)
            if on_error:
                on_error(i, device, error)
    time.sleep(seconds)
    for stream in streams:
        stream.stop()
        stream.close()
    return levels


def print_json(seconds):
    devices = input_devices()
    errors = {}
    levels = record_levels(devices, seconds, lambda i, _, error: errors.update({i: str(error)})) if seconds > 0 else {}
    hostapi = sd.query_hostapis(MME)["name"]
    default = sd.default.device[0]
    result = []
    for i, device in devices:
        entry = {"index": i, "name": device["name"], "query": f"{device['name']}, {hostapi}", "default": i == default}
        if i in errors:
            entry["error"] = errors[i]
        elif levels.get(i):
            values = np.array(levels[i])
            entry["loudest"] = round(float(values.max()), 5)
            entry["typical"] = round(float(np.median(values)), 5)
        result.append(entry)
    print(json.dumps({"devices": result}, ensure_ascii=False))


def print_table():
    default = sd.default.device[0]
    devices = input_devices()
    print(f"Speak normally for {SECONDS} seconds (e.g. 'chodź za mną, stój, atakuj')...")
    levels = record_levels(devices, SECONDS, lambda i, device, error: print(f"{i:3}  {device['name']}: can't open ({error})"))

    print("\n  #  loudest  typical  device")
    for i, device in devices:
        if not levels.get(i):
            continue
        values = np.array(levels[i])
        loud, typical = values.max(), np.median(values)
        bar = "#" * min(40, int(loud * 400))
        mark = " (system default)" if i == default else ""
        print(f"{i:3}  {loud:7.4f}  {typical:7.4f}  {device['name']}{mark}  {bar}")
    print("\nSpeech is usually 0.01-0.2 loudest. Near 0.000x means the mic is muted, unplugged or blocked in")
    print("Windows Settings > Privacy & security > Microphone ('Let desktop apps access your microphone').")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Lists the microphones and how loud each one hears you.")
    parser.add_argument("--json", action="store_true", help="print the devices as JSON (for the MineBot panel)")
    parser.add_argument("--seconds", type=float, default=0, help="with --json: record this long to measure levels")
    args = parser.parse_args()
    if args.json:
        print_json(min(max(args.seconds, 0), 10))
    else:
        print_table()


if __name__ == "__main__":
    main()
