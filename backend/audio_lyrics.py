from __future__ import annotations

import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
from functools import lru_cache
from pathlib import Path
from typing import Any, Callable

from backend.chord_model import decode_audio_mono
from backend.translit_model import HINDI_RE, TAMIL_RE, transliterate_text, transliterate_word

ROOT = Path(__file__).resolve().parent.parent
WHISPER_CACHE = ROOT / "backend/data/whisper_cache"
# Upgrade default to 'small' (much sharper Tamil/Hindi/English singing accuracy while fitting in ~700MB RAM int8).
# Override with WHISPER_MODEL=medium or large-v3-turbo on higher-RAM servers.
WHISPER_MODEL_SIZE = os.getenv("WHISPER_MODEL", "small")
WHISPER_BEAM_SIZE = max(1, min(5, int(os.getenv("WHISPER_BEAM_SIZE", "2"))))
MAX_TRANSCRIBE_SECONDS = 900.0  # Support full tracks up to 15 minutes via chunking
MIN_INSTRUMENTAL_GAP = 4.0

_HALLUCINATION_RE = re.compile(
    r"^\s*(thank(s|\s+you)\s+(for|so\s+much)|subscribe|like\s+and\s+subscribe|"
    r"subtitles?\s+by|amara\.org|\[?\s*music\s*\]?|\(?\s*music\s*\)?|"
    r"\[?\s*applause\s*\]?|\[?\s*instrumental\s*\]?|\[?\s*laughter\s*\]?|"
    r"oh\s+god|yeah\s*\.?|\.+|♪+|🎵+|🎶+)\s*$",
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
            "name": "Local audio-to-lyrics (Whisper + Demucs)",
            "status": "unavailable",
            "detail": "Install faster-whisper in the API environment",
        }
    return {
        "name": "Local audio-to-lyrics (Whisper + Demucs)",
        "status": "healthy",
        "detail": f"faster-whisper '{WHISPER_MODEL_SIZE}' (int8) + Demucs vocal isolation + intro/interlude gate + word timestamps",
    }


@lru_cache(maxsize=1)
def _load_whisper() -> Any:
    from faster_whisper import WhisperModel

    WHISPER_CACHE.mkdir(parents=True, exist_ok=True)
    return WhisperModel(
        WHISPER_MODEL_SIZE,
        device="cpu",
        compute_type="int8",
        cpu_threads=max(2, min(6, (os.cpu_count() or 6) - 1)),
        download_root=str(WHISPER_CACHE),
    )


def _isolate_vocals_demucs(samples: Any, sr: int, timeout_s: int = 180) -> tuple[Any | None, bool]:
    """Run fast 2-stem Demucs (--two-stems=vocals) to give Whisper crystal-clear singing vocals."""
    import numpy as np
    import soundfile as sf

    script = ROOT / "scripts" / "demucs_cpu.py"
    if not script.is_file():
        return None, False

    model = os.getenv("DEMUCS_MODEL", "htdemucs")
    demucs_python = os.getenv("DEMUCS_PYTHON") or sys.executable or shutil.which("python") or "python"

    env = os.environ.copy()
    if os.name == "nt":
        try:
            import imageio_ffmpeg
            ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
            ffmpeg_dir = os.path.dirname(ffmpeg_exe)
            target_ffmpeg = os.path.join(ffmpeg_dir, "ffmpeg.exe")
            if not os.path.exists(target_ffmpeg):
                shutil.copyfile(ffmpeg_exe, target_ffmpeg)
            env["PATH"] = ffmpeg_dir + os.pathsep + env.get("PATH", "")
        except OSError:
            pass
        except Exception:
            pass

    with tempfile.TemporaryDirectory(prefix="chordlab-vox-") as work_dir:
        work = Path(work_dir)
        in_wav = work / "input.wav"
        mono = np.asarray(samples, dtype=np.float32)
        if mono.ndim > 1:
            mono = np.mean(mono, axis=1)
        stereo = np.stack([mono, mono], axis=-1)
        sf.write(str(in_wav), stereo, int(sr), format="WAV", subtype="PCM_16")

        out_dir = work / "out"
        try:
            subprocess.run(
                [
                    demucs_python,
                    str(script),
                    "-n",
                    model,
                    "--two-stems=vocals",
                    "--shifts",
                    "0",
                    "--segment",
                    "7",
                    "-o",
                    str(out_dir),
                    str(in_wav),
                ],
                check=True,
                timeout=timeout_s,
                capture_output=True,
                text=True,
                env=env,
            )
            matches = list(out_dir.rglob("vocals.wav"))
            if matches:
                vox, v_sr = sf.read(str(matches[0]), dtype="float32", always_2d=False)
                if vox.ndim > 1:
                    vox = np.mean(vox, axis=1)
                if v_sr != 16000 and len(vox) > 0:
                    from scipy import signal
                    g = math.gcd(int(v_sr), 16000)
                    vox = signal.resample_poly(vox, 16000 // g, int(v_sr) // g).astype(np.float32)
                return vox.astype(np.float32), True
        except Exception as err:
            print(f"[VocalIsolation] Demucs note: {err}. Falling back to DSP vocal filter.")
    return None, False


def _prepare_vocal_dsp_16k(samples: Any, sr: int) -> Any:
    """Fast DSP vocal emphasis (160-4400 Hz) resampled to 16 kHz mono."""
    import numpy as np
    from scipy import signal

    wav = np.asarray(samples, dtype=np.float32)
    if wav.ndim > 1:
        wav = np.mean(wav, axis=1)
    if sr != 16000 and len(wav) > 0:
        g = math.gcd(int(sr), 16000)
        wav = signal.resample_poly(wav, 16000 // g, int(sr) // g).astype(np.float32)
    if len(wav) >= 64:
        sos = signal.butter(4, [140.0 / 8000.0, min(0.98, 4600.0 / 8000.0)], btype="bandpass", output="sos")
        wav = signal.sosfiltfilt(sos, wav).astype(np.float32)
    peak = float(np.max(np.abs(wav)) + 1e-9)
    if peak > 0.01:
        wav = (wav / peak) * 0.90
    return wav


def _detect_vocal_activity(wav16: Any, used_demucs: bool, duration: float) -> tuple[list[tuple[float, float]], list[dict[str, Any]]]:
    """Detect real singing intervals vs music-only intros/interludes/outros (>= 4.0s).

    When Demucs isolated the vocal stem, pure instrumental intros drop near silence on
    `vocals.wav`, making detection razor-sharp. In DSP fallback mode, combines mid-band
    energy with formant concentration (300-3400 Hz) to ignore drums/bass/pads.
    """
    import numpy as np
    from scipy import signal

    sr = 16000
    hop_s = 0.1
    hop = int(sr * hop_s)
    n_frames = len(wav16) // hop
    if n_frames < 5:
        return [(0.0, duration)], []

    trimmed = wav16[: n_frames * hop].reshape(n_frames, hop)
    rms = np.sqrt(np.mean(trimmed ** 2, axis=1) + 1e-12)
    # Robust noise-floor-aware threshold
    p90 = float(np.percentile(rms, 90))
    p15 = float(np.percentile(rms, 15))
    if p90 < 0.008:
        # Almost no vocal energy in the entire track (pure instrumental)
        return [], [{"start": 0.0, "end": round(duration, 2), "kind": "intro"}]

    if used_demucs:
        # On isolated Demucs vocals.wav, real singing stands dramatically above bleed floor
        thr = max(0.018, p15 * 2.4, p90 * 0.16)
        active = rms >= thr
    else:
        # DSP fallback: compute vocal formant ratio (300-3200 Hz vs total frame power)
        nperseg = 512
        freqs, _t, zxx = signal.stft(wav16, fs=sr, nperseg=nperseg, noverlap=nperseg - hop)
        pwr = np.abs(zxx) ** 2
        f_len = min(n_frames, pwr.shape[1])
        formant_mask = (freqs >= 300) & (freqs <= 3200)
        low_mask = (freqs >= 60) & (freqs < 250)
        f_ratio = np.sum(pwr[formant_mask, :f_len], axis=0) / (np.sum(pwr[:, :f_len], axis=0) + 1e-12)
        low_ratio = np.sum(pwr[low_mask, :f_len], axis=0) / (np.sum(pwr[:, :f_len], axis=0) + 1e-12)
        rms_s = rms[:f_len]
        thr = max(0.025, float(np.percentile(rms_s, 35)) * 1.15, p90 * 0.28)
        active = (rms_s >= thr) & (f_ratio >= 0.52) & (low_ratio <= 0.35)

    # Smooth: bridge short breathing gaps (< 1.5s) and drop tiny cough/snare blips (< 0.5s)
    bridge_frames = int(1.5 / hop_s)
    min_on_frames = int(0.5 / hop_s)

    smoothed = active.copy()
    i = 0
    while i < len(smoothed):
        if not smoothed[i]:
            j = i
            while j < len(smoothed) and not smoothed[j]:
                j += 1
            if i > 0 and j < len(smoothed) and (j - i) <= bridge_frames:
                smoothed[i:j] = True
            i = j
        else:
            i += 1

    vocal_intervals: list[tuple[float, float]] = []
    i = 0
    while i < len(smoothed):
        if smoothed[i]:
            j = i
            while j < len(smoothed) and smoothed[j]:
                j += 1
            if (j - i) >= min_on_frames:
                vocal_intervals.append((round(i * hop_s, 2), round(j * hop_s, 2)))
            i = j
        else:
            i += 1

    # Compute music-only gaps >= MIN_INSTRUMENTAL_GAP (4.0s)
    instrumental: list[dict[str, Any]] = []
    if not vocal_intervals:
        instrumental.append({"start": 0.0, "end": round(duration, 2), "kind": "intro"})
        return [], instrumental

    if vocal_intervals[0][0] >= MIN_INSTRUMENTAL_GAP:
        instrumental.append({"start": 0.0, "end": vocal_intervals[0][0], "kind": "intro"})
    for idx in range(len(vocal_intervals) - 1):
        g_start = vocal_intervals[idx][1]
        g_end = vocal_intervals[idx + 1][0]
        if g_end - g_start >= MIN_INSTRUMENTAL_GAP:
            instrumental.append({"start": g_start, "end": g_end, "kind": "interlude"})
    if duration - vocal_intervals[-1][1] >= MIN_INSTRUMENTAL_GAP:
        instrumental.append({"start": vocal_intervals[-1][1], "end": round(duration, 2), "kind": "outro"})

    return vocal_intervals, instrumental


def _overlaps_vocal(start: float, end: float, vocal_intervals: list[tuple[float, float]]) -> bool:
    """True when at least 35% (or >= 0.45s) of a transcribed segment/word overlaps real singing."""
    if not vocal_intervals:
        return False
    dur = max(0.05, end - start)
    overlap = 0.0
    for vs, ve in vocal_intervals:
        lo = max(start, vs - 0.35)
        hi = min(end, ve + 0.35)
        if hi > lo:
            overlap += hi - lo
    return overlap >= min(0.45, dur * 0.35)


def transcribe_audio_lyrics(
    audio_bytes: bytes | None = None,
    language: str = "auto",
    style: str = "auto",
    samples: Any = None,
    sr: int = 22050,
    max_seconds: float | None = 360.0,
    use_demucs: bool = True,
    on_stage: Callable[[str], None] | None = None,
) -> dict[str, Any]:
    """Commercial-grade local audio-to-lyrics transcription pipeline:
    1. Fast 2-stem Demucs vocal isolation (falls back to DSP bandpass if slow/unavailable)
    2. Calibrated vocal-energy + formant gate detects music-only intros/interludes/outros (>= 4s)
    3. faster-whisper ('small' int8 CPU) with word_timestamps=True directly on clean vocals
    4. Hallucination stripping inside instrumental-only sections
    5. Neural BiGRU Seq2Seq transliteration (Hindi->Hinglish, Tamil->Tanglish) keeping word alignment
    """
    import numpy as np

    def stage(msg: str) -> None:
        if on_stage:
            on_stage(msg)

    if samples is None:
        if not audio_bytes:
            return {
                "found": False,
                "generated": False,
                "syncedExact": False,
                "plain": "",
                "transliterated": "",
                "synced": [],
                "instrumentalIntervals": [],
                "source": "none",
                "language": "english",
            }
        # Instant SHA-256 lyrics cache hit (zero duplicate Demucs or Whisper runs!)
        try:
            from backend.stem_engine import get_cached_lyrics, sha256_bytes

            _lhash = sha256_bytes(audio_bytes)
            _lcached = get_cached_lyrics(_lhash, language, style)
            if _lcached is not None:
                stage("Loaded synced lyrics from cache!")
                return _lcached
        except Exception:
            _lhash = ""
        stage("Decoding audio for vocal analysis…")
        samples, sr, _dur = decode_audio_mono(audio_bytes, target_sr=22050)
    else:
        _lhash = ""
        if audio_bytes:
            try:
                from backend.stem_engine import get_cached_lyrics, sha256_bytes

                _lhash = sha256_bytes(audio_bytes)
                _lcached = get_cached_lyrics(_lhash, language, style)
                if _lcached is not None:
                    stage("Loaded synced lyrics from cache!")
                    return _lcached
            except Exception:
                _lhash = ""

    duration = float(len(samples) / sr)
    cap_seconds = min(float(max_seconds), MAX_TRANSCRIBE_SECONDS) if max_seconds else MAX_TRANSCRIBE_SECONDS
    if duration > cap_seconds:
        samples = samples[: int(cap_seconds * sr)]
        duration = cap_seconds

    # 1. Vocal isolation: FIRST reuse cached isolated vocals from stem separation,
    #    otherwise run warm in-process htdemucs_6s (no subprocess cold-start!) and cache it.
    wav16 = None
    used_demucs = False
    if use_demucs:
        try:
            from backend.stem_engine import isolate_vocals_16k_cached

            wav16, used_demucs, _vhash = isolate_vocals_16k_cached(
                audio_bytes=audio_bytes,
                samples=samples,
                sr=sr,
                on_stage=stage,
            )
            if not _lhash and _vhash:
                _lhash = _vhash
        except Exception as iso_err:
            print(f"[VocalIsolation] In-process note: {iso_err}. Falling back to subprocess/DSP.")
        if wav16 is None:
            stage("Isolating singing vocals with Demucs…")
            demucs_timeout = int(os.getenv("WHISPER_DEMUCS_TIMEOUT", "180"))
            wav16, used_demucs = _isolate_vocals_demucs(samples, sr, timeout_s=demucs_timeout)
    if wav16 is None:
        stage("Filtering vocal frequencies…")
        wav16 = _prepare_vocal_dsp_16k(samples, sr)
    else:
        peak = float(np.max(np.abs(wav16)) + 1e-9)
        if peak > 0.01:
            wav16 = (wav16 / peak) * 0.90

    # 2. Vocal activity & music-only intro/interlude detection (>= 4.0s)
    stage("Detecting music-only intro & interludes…")
    vocal_intervals, instrumental_intervals = _detect_vocal_activity(wav16, used_demucs, duration)

    if not vocal_intervals:
        return {
            "found": False,
            "generated": True,
            "syncedExact": True,
            "plain": "",
            "transliterated": "",
            "synced": [],
            "vocalIntervals": [],
            "instrumentalIntervals": instrumental_intervals,
            "usedDemucs": used_demucs,
            "source": f"whisper_{WHISPER_MODEL_SIZE}" + ("+demucs" if used_demucs else ""),
            "language": (language or "english").lower(),
        }

    # 3. faster-whisper ('small' int8) with configurable beam size & chunking for tracks > 4 min
    stage(f"Transcribing sung lyrics (Whisper {WHISPER_MODEL_SIZE}, beam={WHISPER_BEAM_SIZE})…")
    model = _load_whisper()
    w_lang = _LANG_TO_WHISPER.get((language or "auto").lower().strip())
    if not w_lang:
        st = (style or "auto").lower().strip()
        if st == "hinglish":
            w_lang = "hi"
        elif st == "tanglish":
            w_lang = "ta"

    initial_prompt = None
    if w_lang == "hi":
        initial_prompt = "हिंदी गीत के बोल:"
    elif w_lang == "ta":
        initial_prompt = "தமிழ் பாடல் வரிகள்:"

    chunk_sec = 240.0
    overlap_sec = 10.0
    raw_segments_shifted: list[tuple[float, Any]] = []
    info = None
    if duration > chunk_sec + 30.0:
        sr16 = 16000
        offset = 0.0
        chunk_idx = 1
        while offset < duration:
            end_off = min(duration, offset + chunk_sec)
            stage(f"Transcribing chunk {chunk_idx} ({int(offset)}s–{int(end_off)}s)…")
            chunk_wav = wav16[int(offset * sr16) : int(end_off * sr16)]
            if len(chunk_wav) < sr16:
                break
            segs, info_c = model.transcribe(
                chunk_wav,
                language=w_lang,
                task="transcribe",
                beam_size=WHISPER_BEAM_SIZE,
                best_of=WHISPER_BEAM_SIZE,
                vad_filter=False,
                word_timestamps=True,
                condition_on_previous_text=False,
                repetition_penalty=1.15,
                no_repeat_ngram_size=3,
                no_speech_threshold=0.72,
                log_prob_threshold=-1.2,
                compression_ratio_threshold=2.4,
                initial_prompt=initial_prompt,
            )
            if info is None:
                info = info_c
            for sg in segs:
                if offset > 0 and float(sg.start) < overlap_sec * 0.5:
                    continue
                raw_segments_shifted.append((offset, sg))
            if end_off >= duration:
                break
            offset = end_off - overlap_sec
            chunk_idx += 1
    else:
        segments, info = model.transcribe(
            wav16,
            language=w_lang,
            task="transcribe",
            beam_size=WHISPER_BEAM_SIZE,
            best_of=WHISPER_BEAM_SIZE,
            vad_filter=False,
            word_timestamps=True,
            condition_on_previous_text=False,
            repetition_penalty=1.15,
            no_repeat_ngram_size=3,
            no_speech_threshold=0.72,
            log_prob_threshold=-1.2,
            compression_ratio_threshold=2.4,
            initial_prompt=initial_prompt,
        )
        raw_segments_shifted = [(0.0, sg) for sg in segments]

    stage("Removing intro/interlude hallucinations & aligning words…")

    def _is_script_clean(word_txt: str) -> bool:
        # Strip unexpected scripts (e.g. Cyrillic/CJK/Arabic/Hangul leakage on Indic songs)
        # while keeping legitimate bilingual English words inside Hindi/Tamil lyrics!
        if re.search(r"[\u0400-\u04ff\u0600-\u06ff\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]", word_txt):
            return False
        return True

    synced: list[dict[str, Any]] = []
    plain_lines: list[str] = []
    last_norm = ""
    repeat_run = 0

    for chunk_offset, seg in raw_segments_shifted:
        seg_start = float(seg.start) + chunk_offset
        seg_end = float(seg.end) + chunk_offset
        # Skip segments generated during music-only intros / interludes!
        if not _overlaps_vocal(seg_start, seg_end, vocal_intervals):
            continue

        raw_words = list(getattr(seg, "words", None) or [])
        kept_words: list[dict[str, Any]] = []
        for w in raw_words:
            ws = float(getattr(w, "start", float(seg.start))) + chunk_offset
            we = float(getattr(w, "end", ws - chunk_offset + 0.25)) + chunk_offset
            wt = re.sub(r"\s+", " ", str(getattr(w, "word", "") or "").strip())
            if not wt or not _is_script_clean(wt):
                continue
            if not _overlaps_vocal(ws, we, vocal_intervals):
                continue
            kept_words.append({"start": round(ws, 2), "end": round(we, 2), "word": wt})

        if kept_words:
            txt = " ".join(w["word"] for w in kept_words).strip()
            line_start = kept_words[0]["start"]
            line_end = kept_words[-1]["end"]
        elif raw_words:
            # All words in this segment were filtered out (music-only / wrong-script hallucination)
            continue
        else:
            txt = re.sub(r"\s+", " ", (seg.text or "").strip())
            line_start = round(seg_start, 2)
            line_end = round(seg_end, 2)

        if not txt or _HALLUCINATION_RE.match(txt):
            continue
        if not re.search(r"[a-zA-Z\u0900-\u097f\u0b80-\u0bff]", txt):
            continue
        norm = txt.lower()
        if norm == last_norm:
            repeat_run += 1
            # Allow legitimate repeated chorus lines (up to 2 consecutive), drop hallucination loops (3+)
            if repeat_run >= 2:
                continue
        else:
            last_norm = norm
            repeat_run = 0

        entry: dict[str, Any] = {
            "time": line_start,
            "end": line_end,
            "text": txt,
        }
        if kept_words:
            entry["words"] = kept_words
        synced.append(entry)
        plain_lines.append(txt)

    detected_iso = str(getattr(info, "language", "") or w_lang or "en").lower()
    app_lang = _WHISPER_TO_APP.get(detected_iso, detected_iso)
    plain = "\n".join(plain_lines).strip()
    source_tag = f"whisper_{WHISPER_MODEL_SIZE}" + ("+demucs" if used_demucs else "")

    if not plain:
        return {
            "found": False,
            "generated": True,
            "syncedExact": True,
            "plain": "",
            "transliterated": "",
            "synced": [],
            "vocalIntervals": [[s, e] for s, e in vocal_intervals],
            "instrumentalIntervals": instrumental_intervals,
            "usedDemucs": used_demucs,
            "language": app_lang,
            "source": source_tag,
        }

    # Reconcile music-only intro/interlude/outro intervals against final surviving lyric lines
    # (prevents stray DSP intro blips from hiding a real 20s+ music-only intro)
    if synced:
        final_instrumental: list[dict[str, Any]] = []
        if synced[0]["time"] >= MIN_INSTRUMENTAL_GAP:
            final_instrumental.append({"start": 0.0, "end": round(float(synced[0]["time"]), 2), "kind": "intro"})
        for idx in range(len(synced) - 1):
            g_start = float(synced[idx].get("end", synced[idx]["time"]))
            g_end = float(synced[idx + 1]["time"])
            if g_end - g_start >= MIN_INSTRUMENTAL_GAP:
                final_instrumental.append({"start": round(g_start, 2), "end": round(g_end, 2), "kind": "interlude"})
        last_end = float(synced[-1].get("end", synced[-1]["time"]))
        if duration - last_end >= MIN_INSTRUMENTAL_GAP:
            final_instrumental.append({"start": round(last_end, 2), "end": round(duration, 2), "kind": "outro"})
        instrumental_intervals = final_instrumental

    # 4. Neural transliteration (Hindi -> Hinglish, Tamil -> Tanglish) preserving word timestamps
    transliterated = ""
    target_tr = None
    if HINDI_RE.search(plain) or app_lang == "hindi":
        target_tr = "hinglish"
    elif TAMIL_RE.search(plain) or app_lang == "tamil":
        target_tr = "tanglish"

    if target_tr:
        stage(f"Running neural {target_tr.capitalize()} transliteration…")
        tr_lang = "tamil" if target_tr == "tanglish" else "hindi"
        word_cache: dict[str, str] = {}

        def _tr_word(tok: str) -> str:
            if tok not in word_cache:
                word_cache[tok] = transliterate_word(tok, tr_lang)
            return word_cache[tok]

        tr_lines_out: list[str] = []
        new_synced: list[dict[str, Any]] = []
        for entry in synced:
            item = dict(entry)
            if "words" in item and item["words"]:
                tr_words = [
                    {"start": w["start"], "end": w["end"], "word": _tr_word(w["word"])}
                    for w in item["words"]
                ]
                tr_line = " ".join(w["word"] for w in tr_words).strip()
                if style in (target_tr, "auto"):
                    item["text"] = tr_line
                    item["words"] = tr_words
                tr_lines_out.append(tr_line)
            else:
                tr_line = " ".join(_tr_word(tok) for tok in item["text"].split()).strip()
                if style in (target_tr, "auto"):
                    item["text"] = tr_line
                tr_lines_out.append(tr_line)
            new_synced.append(item)

        transliterated = "\n".join(tr_lines_out).strip()
        if style in (target_tr, "auto"):
            synced = new_synced

    result_payload = {
        "found": True,
        "generated": True,
        "syncedExact": True,
        "plain": plain,
        "transliterated": transliterated,
        "synced": synced,
        "vocalIntervals": [[s, e] for s, e in vocal_intervals],
        "instrumentalIntervals": instrumental_intervals,
        "usedDemucs": used_demucs,
        "language": app_lang,
        "source": source_tag,
    }
    if _lhash:
        try:
            from backend.stem_engine import save_cached_lyrics

            save_cached_lyrics(_lhash, language, style, result_payload)
        except Exception:
            pass
    return result_payload
