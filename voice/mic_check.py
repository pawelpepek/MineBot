"""Shows which microphone hears you: records all inputs at once while you speak, then prints levels.

    voice\\.venv\\Scripts\\python voice\\mic_check.py

Put the winning device's number or name into config.json → voice.inputDevice.
"""
import sys
import time

import numpy as np
import sounddevice as sd

SECONDS = 5
MME = 0  # one entry per physical device; the other host APIs list the same devices again


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    default = sd.default.device[0]
    devices = [(i, d) for i, d in enumerate(sd.query_devices()) if d["max_input_channels"] > 0 and d["hostapi"] == MME]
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
            print(f"{i:3}  {device['name']}: can't open ({error})")

    print(f"Speak normally for {SECONDS} seconds (e.g. 'chodź za mną, stój, atakuj')...")
    time.sleep(SECONDS)
    for stream in streams:
        stream.stop()
        stream.close()

    print("\n  #  loudest  typical  device")
    for i, device in devices:
        if not levels[i]:
            continue
        values = np.array(levels[i])
        loud, typical = values.max(), np.median(values)
        bar = "#" * min(40, int(loud * 400))
        mark = " (system default)" if i == default else ""
        print(f"{i:3}  {loud:7.4f}  {typical:7.4f}  {device['name']}{mark}  {bar}")
    print("\nSpeech is usually 0.01-0.2 loudest. Near 0.000x means the mic is muted, unplugged or blocked in")
    print("Windows Settings > Privacy & security > Microphone ('Let desktop apps access your microphone').")


if __name__ == "__main__":
    main()
