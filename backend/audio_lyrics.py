from __future__ import annotations

import math
import os
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

from backend.chord_model import decode_audio_mono
from backend.translit_model import HINDI_RE, TAMIL_RE, transliterate_text

ROOT = Path(__file__).resolve().parent.parent
WHISPER_CACHE = ROOT / "backend/data/whisper_cache"
WHISPER_MODEL_SIZE = os.getenv("WHISPER_MODEL", "base")

_HALLUCINATION_RE = re.compile(
    r"^\s*(thank(s|\s+you)\s+(for|so\s+much)|subscribe|like\s+and\s+subscribe|"
    r"subtitles?\s+by|amara\.org|\[?\s*music\s*\]?|\(?\s*music\s*\)?|"
    r"\[?\s*applause\s*\]?|\[?\s*instrumental\s*\]?|\.+|♪+)\s*$",
    re.IGNORECASE,
)

_LANG_TO_WHISPER = {
    "english": "en",
    "en": "en",
    "hindi": "hi",
    "hi": "hi",
    "hinglish": "hi",
    "tamil": "ta",
    "ta": "ta",
    "tanglish": "ta",
}

_WHISPER_TO_APP = {
    "en": "english",
    "hi": "hindi",
    "ta": "tamil",
}


def whisper_status() -> dict[str, str]:
    import importlib.util

    installed = importlib.util.find_spec("faster_whisper") is not None
    if not installed:
        return {
            "name": "Local audio-to-lyrics (Whisper)",
            "status": "unavailable",
            "detail": "Install faster-whisper in the API environment",
        }
    return {
        "name": "Local audio-to-lyrics (Whisper)",
        "status": "healthy",
        "detail": f"faster-whisper '{WHISPER_MODEL_SIZE}' (int8 CPU) — direct audio transcription, EN/HI/TA",
    }


@lru_cache(maxsize=1)
def _load_whisper() -> Any:
    from faster_whisper import WhisperModel

    WHISPER_CACHE.mkdir(parents=True, exist_ok=True)
    return WhisperModel(
        WHISPER_MODEL_SIZE,
        device="cpu",
        compute_type="int8",
        cpu_threads=max(2, min(4, os.cpu_count() or 4)),
        download_root=str(WHISPER_CACHE),
    )


def _prepare_vocal_16k(samples: Any, sr: int) -> Any:
    """Gentle high-pass (100 Hz) removes muddy kick/bass + resample to Whisper's 16 kHz mono."""
    import numpy as np
    from scipy import signal

    wav = np.asarray(samples, dtype=np.float32)
    if wav.ndim > 1:
        # Mid-channel emphasis favors centered lead vocals over panned guitars
        mid = np.mean(wav, axis=1)
        wav = mid
    if sr != 16000 and len(wav) > 0:
        g = math.gcd(int(sr), 16000)
        wav = signal.resample_poly(wav, 16000 // g, int(sr) // g).astype(np.float32)
    if len(wav) >= 64:
        sos = signal.butter(3, 100.0 / 8000.0, btype="highpass", output="sos")
        wav = signal.sosfiltfilt(sos, wav).astype(np.float32)
    peak = float(np.max(np.abs(wav)) + 1e-9)
    if peak > 0.01:
        wav = (wav / peak) * 0.90
    return wav


def transcribe_audio_lyrics(
    audio_bytes: bytes | None = None,
    language: str = "auto",
    style: str = "auto",
    samples: Any = None,
    sr: int = 22050,
    max_seconds: float | None = 260.0,
) -> dict[str, Any]:
    """Directly listen to song audio and transcribe timestamped lyrics (EN, HI, TA).

    Zero online lyrics fetching: runs local faster-whisper (int8 CPU) directly on the
    waveform, removes silence/instrumental hallucinations, and automatically runs
    ChordLab's trained BiGRU Seq2Seq transliteration model for Hindi->Hinglish and
    Tamil->Tanglish.
    """
    if samples is None:
        if not audio_bytes:
            return {
                "found": False,
                "generated": False,
                "syncedExact": False,
                "plain": "",
                "transliterated": "",
                "synced": [],
                "source": "none",
                "language": "english",
            }
        samples, sr, _dur = decode_audio_mono(audio_bytes, target_sr=22050)

    wav16 = _prepare_vocal_16k(samples, sr)
    if max_seconds and len(wav16) > int(max_seconds * 16000):
        wav16 = wav16[: int(max_seconds * 16000)]

    model = _load_whisper()
    w_lang = _LANG_TO_WHISPER.get((language or "auto").lower().strip())

    # If style explicitly forces hinglish/tanglish while language is auto, guide Whisper!
    if not w_lang:
        st = (style or "auto").lower().strip()
        if st == "hinglish":
            w_lang = "hi"
        elif st == "tanglish":
            w_lang = "ta"

    # Prompt nudges Whisper toward clean song lyric lines without punctuation clutter
    initial_prompt = None
    if w_lang == "hi":
        initial_prompt = "हिंदी गीत के बोल।"
    elif w_lang == "ta":
        initial_prompt = "தமிழ் பாடல் வரிகள்."

    # NOTE: Do NOT enable Silero speech VAD (vad_filter=True) on music tracks!
    # Silero VAD is trained on spoken dialogue and drops singing over drums/guitars/piano.
    segments, info = model.transcribe(
        wav16,
        language=w_lang,
        task="transcribe",
        beam_size=1,
        best_of=1,
        vad_filter=False,
        condition_on_previous_text=False,
        no_speech_threshold=0.82,
        log_prob_threshold=-1.5,
        compression_ratio_threshold=2.6,
        initial_prompt=initial_prompt,
    )

    synced: list[dict[str, Any]] = []
    plain_lines: list[str] = []
    last_norm = ""

    for seg in segments:
        txt = re.sub(r"\s+", " ", (seg.text or "").strip())
        if not txt or _HALLUCINATION_RE.match(txt):
            continue
        # Guard against rare repeated sung loop artifacts
        norm = txt.lower()
        if norm == last_norm:
            continue
        last_norm = norm
        # Keep lines with genuine letters in English/Devanagari/Tamil
        if not re.search(r"[a-zA-Z\u0900-\u097f\u0b80-\u0bff]", txt):
            continue
        synced.append({"time": round(float(seg.start), 2), "text": txt})
        plain_lines.append(txt)

    # Also filter duplicate retry block if unnecessary (primary pass already has vad_filter=False)
    if False and len(plain_lines) == 0:
        segments_nv, info = model.transcribe(
            wav16,
            language=w_lang,
            task="transcribe",
            beam_size=1,
            vad_filter=False,
            condition_on_previous_text=False,
            no_speech_threshold=0.72,
            initial_prompt=initial_prompt,
        )
        for seg in segments_nv:
            txt = re.sub(r"\s+", " ", (seg.text or "").strip())
            if not txt or _HALLUCINATION_RE.match(txt):
                continue
            if not re.search(r"[a-zA-Z\u0900-\u097f\u0b80-\u0bff]", txt):
                continue
            synced.append({"time": round(float(seg.start), 2), "text": txt})
            plain_lines.append(txt)

    detected_iso = str(getattr(info, "language", "") or w_lang or "en").lower()
    app_lang = _WHISPER_TO_APP.get(detected_iso, detected_iso)

    plain = "\n".join(plain_lines).strip()
    if not plain:
        return {
            "found": False,
            "generated": True,
            "syncedExact": False,
            "plain": "",
            "transliterated": "",
            "synced": [],
            "language": app_lang,
            "source": f"whisper_{WHISPER_MODEL_SIZE}",
        }

    # Automatic neural transliteration for Hindi -> Hinglish and Tamil -> Tanglish
    transliterated = ""
    if HINDI_RE.search(plain) or app_lang == "hindi":
        tr = transliterate_text(plain, style="hinglish")
        transliterated = tr["text"]
        if style in ("hinglish", "auto"):
            synced = [
                {"time": s["time"], "text": transliterate_text(s["text"], style="hinglish")["text"]}
                for s in synced
            ]
    elif TAMIL_RE.search(plain) or app_lang == "tamil":
        tr = transliterate_text(plain, style="tanglish")
        transliterated = tr["text"]
        if style in ("tanglish", "auto"):
            synced = [
                {"time": s["time"], "text": transliterate_text(s["text"], style="tanglish")["text"]}
                for s in synced
            ]

    return {
        "found": True,
        "generated": True,
        "syncedExact": True,
        "plain": plain,
        "transliterated": transliterated,
        "synced": synced,
        "language": app_lang,
        "source": f"whisper_{WHISPER_MODEL_SIZE}",
    }
