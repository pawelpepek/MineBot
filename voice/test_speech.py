"""voice\\.venv\\Scripts\\python -m unittest discover voice"""
import threading
import time
import unittest
from types import SimpleNamespace
from unittest import mock

import numpy as np

import speech
from speech import Recognizer, clean_text, is_speech


def segment(text, no_speech_prob=0.05, avg_logprob=-0.3):
    return SimpleNamespace(text=text, no_speech_prob=no_speech_prob, avg_logprob=avg_logprob)


class CleanTextTest(unittest.TestCase):
    def test_a_command_passes(self):
        self.assertEqual(clean_text([segment(" Chodź za mną.")]), "Chodź za mną.")

    def test_known_hallucinations_are_dropped(self):
        for text in [" Dziękuję.", " Dziękuję za uwagę!", " Napisy stworzone przez społeczność Amara.org", " ..."]:
            self.assertEqual(clean_text([segment(text)]), "", text)

    def test_large_v3_turbo_hallucinations_are_dropped(self):
        for text in (" KONIEC!", " KONIEC! KONIEC!", " Dziękuje za oglądanie.", " Dzięki za oglądanie!",
                     " Wszelkie prawa zastrzeżone.", " Zdjęcia"):
            self.assertEqual(clean_text([segment(text)]), "", text)
        self.assertEqual(clean_text([segment(" Zdjęcia, czekaj, czekaj!")]), "Zdjęcia, czekaj, czekaj!")

    def test_greetings_heard_from_noise_are_dropped(self):
        for text in (" Dzień dobry.", " Dzień dobry. Dzień dobry.", " Cześć, cześć!", " Dzień dobry, do zobaczenia."):
            self.assertEqual(clean_text([segment(text)]), "", text)
        self.assertEqual(clean_text([segment(" Cześć, chodź za mną.")]), "Cześć, chodź za mną.")

    def test_the_prompt_read_back_is_dropped(self):
        for text in (" Szkielet, miedź, ziemia, piasek.", " Pająk, żelazo.", " Węgiel. Węgiel."):
            self.assertEqual(clean_text([segment(text)]), "", text)
        self.assertEqual(clean_text([segment(" Węgiel.")]), "Węgiel.", "a one-word answer to a question")
        self.assertEqual(clean_text([segment(" 16 żelaza.")]), "16 żelaza.")

    def test_hallucination_words_inside_a_real_sentence_are_kept(self):
        self.assertEqual(clean_text([segment(" Dziękuję, chodź tu.")]), "Dziękuję, chodź tu.")

    def test_segments_whisper_flags_as_noise_are_dropped(self):
        self.assertFalse(is_speech(segment(" Arakli.", no_speech_prob=0.8, avg_logprob=-1.4)))
        self.assertTrue(is_speech(segment(" Atakuj.", no_speech_prob=0.8, avg_logprob=-0.4)), "confident text stays")
        self.assertTrue(is_speech(segment(" Stój.", no_speech_prob=0.2, avg_logprob=-1.4)), "likely speech stays")


if __name__ == "__main__":
    unittest.main()


class VocabularyTest(unittest.TestCase):
    def test_the_prompt_fits_whispers_limit(self):
        """Whisper keeps the prompt's last 223 tokens; anything longer loses the commands at its start."""
        from common import MODELS_DIR
        tokenizers = sorted(MODELS_DIR.glob("whisper/models--*--faster-whisper-*/snapshots/*/tokenizer.json"))
        if not tokenizers:
            self.skipTest("no Whisper model downloaded")
        from tokenizers import Tokenizer
        from speech import VOCABULARY
        for tokenizer in tokenizers:  # small and large-v3 tokenize a little differently
            tokens = Tokenizer.from_file(str(tokenizer)).encode(" " + VOCABULARY.strip()).ids
            self.assertLessEqual(len(tokens), 223, tokenizer.parent.parent.parent.name)


class CountingModel:
    """Stands in for WhisperModel: counts encodes, each a few ms like on a warm GPU."""
    def __init__(self):
        self.encodes = 0

    def encode(self, _features):
        self.encodes += 1
        time.sleep(0.005)

    def transcribe(self, *_args, **_kwargs):
        return iter([segment(" Stój.")]), None


def recognizer(device="cuda (int8_float16)"):
    r = Recognizer.__new__(Recognizer)  # without loading Whisper
    r.model, r.device, r.silence = CountingModel(), device, None
    r.warming, r.warm_lock = None, threading.Lock()
    return r


class WarmingTest(unittest.TestCase):
    def test_the_gpu_works_until_the_audio_comes(self):
        r = recognizer()
        r.start_warming()
        r.start_warming()  # a second start runs no second loop
        time.sleep(0.05)
        self.assertGreater(r.model.encodes, 2)
        self.assertEqual(r.transcribe(np.zeros(16000, dtype=np.float32)), "Stój.")
        self.assertIsNone(r.warming)
        encodes = r.model.encodes
        time.sleep(0.03)
        self.assertEqual(r.model.encodes, encodes)

    def test_dropped_speech_stops_it(self):
        r = recognizer()
        r.start_warming()
        r.stop_warming()
        r.stop_warming()
        self.assertIsNone(r.warming)
        encodes = r.model.encodes
        time.sleep(0.03)
        self.assertEqual(r.model.encodes, encodes)

    def test_it_stops_by_itself(self):
        r = recognizer()
        with mock.patch.object(speech, "WARM_MAX_S", 0.03):
            r.start_warming()
            time.sleep(0.1)
        self.assertIsNone(r.warming)

    def test_not_on_the_cpu(self):
        r = recognizer("cpu (int8)")
        r.start_warming()
        self.assertIsNone(r.warming)
        self.assertEqual(r.model.encodes, 0)
