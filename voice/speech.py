"""Speech recognition with faster-whisper, on the GPU when CUDA libraries are installed, else on the CPU."""
import numpy as np

from common import MODELS_DIR, enable_cuda_dlls

WHISPER_RATE = 16000
MIN_SPEECH_S = 0.3
MAX_GAIN = 30  # quiet mics get boosted before Whisper, but not noise into nonsense

# Expected words, passed to Whisper as a prompt: small models misrecognize far less with it.
# At most 223 tokens (test_speech.py checks): Whisper keeps only the prompt's last 223 and would
# silently drop the commands at the start. It is full — adding a word means removing one.
VOCABULARY = (
    "Polecenia dla bota: chodź, za mną, chodź tu, do mnie, wróć, stój, stop, przestań, zostań, czekaj, "
    "broń mnie, atakuj, zabij, uciekaj, weź to, podnieś, łap, ustaw spawn tutaj, idź spać, śpij, "
    "zbierz, wykop, zetnij, daj mi, daj mi wszystko, co masz, jakie masz rudy, masz jedzenie, ile masz żelaza, znajdź, szukaj, przetop, co robisz, "
    "załóż zbroję, wróć po rzeczy, idź tam, strzelaj. "
    "Zombie, szkielet, creeper, pająk, drewno, kamień, węgiel, żelazo, miedź, złoto, diamenty, ziemia, piasek."
)


def to_whisper(audio, rate):
    """Mono float32 at the mic's rate → 16 kHz, peak-normalized."""
    if rate != WHISPER_RATE:
        positions = np.linspace(0, len(audio) - 1, int(len(audio) * WHISPER_RATE / rate))
        audio = np.interp(positions, np.arange(len(audio)), audio)
    peak = float(np.abs(audio).max()) if len(audio) else 0.0
    if peak > 0:
        audio = audio * min(MAX_GAIN, 0.9 / peak)
    return audio.astype(np.float32)


class Recognizer:
    def __init__(self, model, device="auto"):
        enable_cuda_dlls()
        from faster_whisper import WhisperModel  # after the CUDA libraries are on PATH

        # Older GPUs (e.g. GTX 10xx) can't do int8_float16 but may do int8 or float32.
        cuda = [("cuda", "int8_float16"), ("cuda", "int8"), ("cuda", "float32")]
        cpu = [("cpu", "int8")]
        options = {"auto": cuda + cpu, "cuda": cuda, "cpu": cpu}[device]
        for candidate, compute_type in options:
            try:
                self.model = WhisperModel(model, device=candidate, compute_type=compute_type,
                                          download_root=str(MODELS_DIR / "whisper"))
                self.model.transcribe(np.zeros(WHISPER_RATE, dtype=np.float32), language="pl")  # load the kernels now
                self.device = f"{candidate} ({compute_type})"
                return
            except Exception as error:  # no GPU, no CUDA libraries, unsupported type: try the next option
                if (candidate, compute_type) == options[-1]:
                    raise
                print(f"Whisper on {candidate}/{compute_type} not available ({error})")

    def transcribe(self, audio):
        """16 kHz mono float32 → text ('' for silence or noise)."""
        if len(audio) < MIN_SPEECH_S * WHISPER_RATE:
            return ""
        segments, _ = self.model.transcribe(audio, language="pl", initial_prompt=VOCABULARY, beam_size=5,
                                            vad_filter=True, condition_on_previous_text=False,
                                            without_timestamps=True)
        return clean_text(segment for segment in segments if is_speech(segment))


# Always-on listening feeds Whisper game audio and room noise; it then "hears" words that weren't said.
# Whisper itself flags those segments: likely no speech, and decoded with low confidence.
NO_SPEECH_PROB = 0.6
MIN_AVG_LOGPROB = -1.0

# Phrases Whisper is known to invent from silence or noise in Polish (subtitle credits, sign-offs).
HALLUCINATIONS = (
    "dziekuje", "dziekuje za uwage", "dziekuje za obejrzenie", "dzieki za obejrzenie", "do zobaczenia",
    "napisy stworzone przez spolecznosc amara org", "napisy wykonane przez", "subskrybuj", "zapraszam",
    # large-v3-turbo's own (Oct 2026 play): "KONIEC!" was 97 of 280 utterances and Basal took 90 as STOP
    "koniec", "dziekuje za ogladanie", "dzieki za ogladanie", "wszelkie prawa zastrzezone", "zdjecia",
)


def is_speech(segment):
    return not (segment.no_speech_prob > NO_SPEECH_PROB and segment.avg_logprob < MIN_AVG_LOGPROB)


# Greetings Whisper "heard" every few seconds in always-on play (81 of 572 utterances were only
# "Dzień dobry." or "Cześć."). Never a command, and joined to a real one they garbled it.
GREETINGS = ("dzien dobry", "czesc")


def clean_text(segments):
    """Joins segment texts; '' when what's left is only punctuation, a known hallucination (said once
    or over and over) or the prompt's nouns read back."""
    text = "".join(segment.text for segment in segments).strip()
    words = normalize(text)
    if not words or any(words.startswith(h) for h in HALLUCINATIONS if len(h) > 15):
        return ""
    if only_phrases(words, HALLUCINATIONS + GREETINGS):
        return ""
    said = words.split()
    if len(said) >= 2 and all(word in prompt_nouns() for word in said):
        return ""
    return text


def only_phrases(words, phrases):
    """True when the words are nothing but these phrases, each any number of times."""
    rest = words
    while rest:
        match = next((p for p in sorted(phrases, key=len, reverse=True) if rest == p or rest.startswith(p + " ")), None)
        if match is None:
            return False
        rest = rest[len(match):].strip()
    return True


def prompt_nouns():
    """The nouns at the end of VOCABULARY. From noise Whisper sometimes reads its prompt back
    ("Szkielet, miedź, ziemia, piasek."); one alone is kept, as "Węgiel." may answer "Co mam zebrać?"."""
    return frozenset(normalize(VOCABULARY.rsplit(". ", 1)[-1]).split())


def normalize(text):
    import re
    import unicodedata
    text = unicodedata.normalize("NFD", text.lower().replace("ł", "l"))
    text = "".join(c for c in text if not unicodedata.combining(c))
    return " ".join(re.sub(r"[^a-z0-9 ]+", " ", text).split())
