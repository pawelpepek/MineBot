"""voice\\.venv\\Scripts\\python -m unittest discover voice"""
import unittest

import numpy as np

from segmenter import SpeechSegmenter

RATE = 16000
BLOCK = int(RATE * 0.03)


def noise(seconds, level=0.0005, seed=0):
    return np.random.default_rng(seed).normal(0, level, int(RATE * seconds)).astype(np.float32)


def tone(seconds, level=0.1):
    t = np.arange(int(RATE * seconds)) / RATE
    return (level * np.sin(2 * np.pi * 220 * t)).astype(np.float32)


def run(segmenter, audio):
    utterances = []
    for start in range(0, len(audio), BLOCK):
        utterance = segmenter.feed(audio[start:start + BLOCK])
        if utterance is not None:
            utterances.append(len(utterance) / RATE)
    return utterances


class SpeechSegmenterTest(unittest.TestCase):
    def test_silence_produces_nothing(self):
        self.assertEqual(run(SpeechSegmenter(RATE), noise(5)), [])

    def test_two_commands_with_a_pause_between_them(self):
        audio = np.concatenate([noise(1), tone(0.8) + noise(0.8, seed=1), noise(1.5, seed=2),
                                tone(0.5) + noise(0.5, seed=3), noise(1.5, seed=4)])
        lengths = run(SpeechSegmenter(RATE), audio)
        self.assertEqual(len(lengths), 2)
        # speech + pre-roll + trailing silence
        self.assertAlmostEqual(lengths[0], 0.8 + 0.3 + 0.5, delta=0.25)

    def test_a_short_pause_inside_a_command_does_not_split_it(self):
        audio = np.concatenate([noise(1), tone(0.4), noise(0.3, seed=1), tone(0.4), noise(1.5, seed=2)])
        self.assertEqual(len(run(SpeechSegmenter(RATE), audio)), 1)

    def test_a_click_is_not_speech(self):
        audio = np.concatenate([noise(1), tone(0.05), noise(2, seed=1)])
        self.assertEqual(run(SpeechSegmenter(RATE), audio), [])

    def test_endless_speech_is_cut_at_max_length(self):
        lengths = run(SpeechSegmenter(RATE, max_ms=3000), np.concatenate([noise(1), tone(10)]))
        self.assertGreaterEqual(len(lengths), 3)

    def test_game_audio_after_a_command_does_not_stretch_it(self):
        # Game audio that swells above the start threshold right after the player stops talking.
        segmenter = SpeechSegmenter(RATE)
        run(segmenter, noise(2, level=0.002))
        swelling_game = tone(3, level=0.012) + noise(3, level=0.002, seed=1)
        lengths = run(segmenter, np.concatenate([tone(0.7, level=0.15), swelling_game]))
        self.assertTrue(lengths, "the command was cut out")
        self.assertLess(lengths[0], 1.8)

    def test_a_steady_hum_from_the_start_is_noise(self):
        self.assertEqual(run(SpeechSegmenter(RATE), tone(5, level=0.02)), [])

    def test_noise_floor_adapts_to_a_noisy_room(self):
        segmenter = SpeechSegmenter(RATE)
        run(segmenter, noise(5, level=0.01))
        self.assertGreater(segmenter.threshold, 0.03)
        self.assertEqual(run(segmenter, noise(3, level=0.01, seed=5)), [])


if __name__ == "__main__":
    unittest.main()
