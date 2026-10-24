"""Cuts a continuous microphone stream into utterances by loudness, for hands-free listening.

The noise floor is a low percentile of the last few seconds of level while nobody speaks, so it
follows a noisy room (game audio, a fan) instead of mistaking it for speech. Speech starts when the
level stays above max(min_threshold, noise floor × factor) for start_ms, and ends after
end_silence_ms below that — or below a fifth of the utterance's own peak, so background sound that
keeps going after the player stops doesn't stretch the utterance. Commands are short: max_ms caps it.
Whisper's own VAD then drops segments that were noise rather than speech.
"""
from collections import deque

import numpy as np

NOISE_WINDOW_MS = 3000
NOISE_PERCENTILE = 20
CALIBRATION_MS = 500
END_FRACTION_OF_PEAK = 0.2  # quieter than this share of the utterance's loudest block counts as silence


class SpeechSegmenter:
    def __init__(self, rate, min_threshold=0.0015, factor=4.0, start_ms=120, end_silence_ms=500,
                 max_ms=5000, pre_roll_ms=300):
        self.rate = rate
        self.min_threshold = min_threshold
        self.factor = factor
        self.start_ms = start_ms
        self.end_silence_ms = end_silence_ms
        self.max_ms = max_ms
        self.pre_roll_ms = pre_roll_ms
        self.levels = deque()  # (ms, level) of recent blocks heard while idle
        self.levels_ms = 0.0
        self.noise = 0.0
        self.pre_roll = deque()
        self.reset()

    def reset(self):
        """Drops whatever is being collected (e.g. while the bot itself is talking)."""
        self.speaking = False
        self.chunks = []
        self.loud_ms = 0.0
        self.quiet_ms = 0.0
        self.length_ms = 0.0
        self.peak = 0.0
        self.pre_roll.clear()

    @property
    def threshold(self):
        return max(self.min_threshold, self.noise * self.factor)

    def feed(self, chunk):
        """Takes a block of mono float32 samples; returns a finished utterance or None."""
        ms = 1000 * len(chunk) / self.rate
        level = float(np.sqrt(np.mean(chunk ** 2)))

        if not self.speaking:
            self.track_noise(ms, level)
            if self.levels_ms < CALIBRATION_MS:
                return None
            loud = level > self.threshold
            self.pre_roll.append(chunk)
            while sum(len(c) for c in self.pre_roll) * 1000 / self.rate > self.pre_roll_ms + self.start_ms:
                self.pre_roll.popleft()
            self.loud_ms = self.loud_ms + ms if loud else 0.0
            if self.loud_ms >= self.start_ms:
                self.speaking = True
                self.chunks = list(self.pre_roll)
                self.length_ms = sum(len(c) for c in self.chunks) * 1000 / self.rate
                self.pre_roll.clear()
            return None

        # Background sound (game audio, music) can stay above the start threshold after the player
        # stops talking; speech is much louder than that, so the end is judged against the
        # utterance's own peak too.
        self.peak = max(self.peak, level)
        loud = level > max(self.threshold, self.peak * END_FRACTION_OF_PEAK)
        self.chunks.append(chunk)
        self.length_ms += ms
        self.quiet_ms = 0.0 if loud else self.quiet_ms + ms
        if self.quiet_ms >= self.end_silence_ms or self.length_ms >= self.max_ms:
            utterance = np.concatenate(self.chunks)
            self.reset()
            return utterance
        return None

    def track_noise(self, ms, level):
        self.levels.append((ms, level))
        self.levels_ms += ms
        while self.levels_ms - self.levels[0][0] >= NOISE_WINDOW_MS:
            self.levels_ms -= self.levels.popleft()[0]
        self.noise = float(np.percentile([lvl for _, lvl in self.levels], NOISE_PERCENTILE))
