"""Speech recognition with faster-whisper, on the GPU when CUDA libraries are installed, else on the CPU."""
import numpy as np

from common import MODELS_DIR, enable_cuda_dlls

WHISPER_RATE = 16000
MIN_SPEECH_S = 0.3
MAX_GAIN = 30  # quiet mics get boosted before Whisper, but not noise into nonsense

# Expected words, passed to Whisper as a prompt: small models misrecognize far less with it.
VOCABULARY = (
    "Polecenia dla bota: chodź, za mną, chodź tu, do mnie, wróć, stój, stop, przestań, zostań, czekaj, "
    "broń mnie, atakuj, zabij, uciekaj, weź to, podnieś, łap, ustaw spawn tutaj, idź spać, śpij, "
    "zbierz, wykop, zetnij, daj mi. "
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
        return "".join(segment.text for segment in segments).strip()
