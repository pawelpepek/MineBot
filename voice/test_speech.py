"""voice\\.venv\\Scripts\\python -m unittest discover voice"""
import unittest
from types import SimpleNamespace

from speech import clean_text, is_speech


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
