from __future__ import annotations

import importlib.util
import io
import json
import os
import tempfile
from functools import lru_cache
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
MODEL_PATH = Path(os.getenv("CHORD_MODEL_PATH", ROOT / "backend/data/chord_model.keras"))
LABELS_PATH = MODEL_PATH.with_suffix(".labels.json")
SAMPLE_RATE = 22050
HOP_LENGTH = 1024
N_FFT = 4096
WINDOW_FRAMES = 32
STRIDE_FRAMES = 6
MAX_DURATION_SECONDS = 15 * 60
MIN_CHORD_DURATION = 0.70
QUALITIES = ("", "m", "7", "maj7", "m7", "dim", "aug", "sus2", "sus4")
PITCH_NAMES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
PITCH_CLASSES = {
    "C": 0, "B#": 0, "C#": 1, "Db": 1, "D": 2, "C##": 2,
    "D#": 3, "Eb": 3, "E": 4, "Fb": 4, "F": 5, "E#": 5,
    "F#": 6, "Gb": 6, "G": 7, "F##": 7, "G#": 8, "Ab": 8,
    "A": 9, "G##": 9, "A#": 10, "Bb": 10, "B": 11, "Cb": 11,
}

# Chord quality pitch-class intervals for template fusion & evaluation
QUALITY_INTERVALS: dict[str, tuple[int, ...]] = {
    "": (0, 4, 7),
    "m": (0, 3, 7),
    "7": (0, 4, 7, 10),
    "maj7": (0, 4, 7, 11),
    "m7": (0, 3, 7, 10),
    "dim": (0, 3, 6),
    "aug": (0, 4, 8),
    "sus2": (0, 2, 7),
    "sus4": (0, 5, 7),
}


def get_model_paths(language: str = "auto") -> tuple[Path, Path]:
    """Resolve the model and label paths for the specified language or fallback to default."""
    lang = (language or "auto").lower().strip()
    if lang == "master":
        return MODEL_PATH, LABELS_PATH
    if lang in ("english", "en"):
        p = ROOT / "backend/data/chord_model_english.keras"
        if p.is_file():
            return p, p.with_suffix(".labels.json")
    elif lang in ("hindi", "hi"):
        p = ROOT / "backend/data/chord_model_hindi.keras"
        if p.is_file():
            return p, p.with_suffix(".labels.json")
    elif lang in ("tamil", "ta"):
        p = ROOT / "backend/data/chord_model_tamil.keras"
        if p.is_file():
            return p, p.with_suffix(".labels.json")
    return MODEL_PATH, LABELS_PATH


def model_status() -> dict[str, str]:
    """Return status describing whether the TensorFlow chord models are ready."""
    if any(
        importlib.util.find_spec(package) is None
        for package in ("tensorflow", "librosa")
    ):
        return {
            "name": "TensorFlow chord model",
            "status": "unavailable",
            "detail": "Install backend/requirements-ml.txt in the API environment",
        }

    active_models = []
    if (ROOT / "backend/data/chord_model_english.keras").is_file():
        active_models.append("English")
    if (ROOT / "backend/data/chord_model_hindi.keras").is_file():
        active_models.append("Hindi")
    if (ROOT / "backend/data/chord_model_tamil.keras").is_file():
        active_models.append("Tamil")
    if MODEL_PATH.is_file():
        active_models.append("Master")

    if not active_models:
        return {
            "name": "TensorFlow chord model",
            "status": "unavailable",
            "detail": "Train models with python -m backend.train_chord_model --language all",
        }

    return {
        "name": "TensorFlow chord model",
        "status": "healthy",
        "detail": f"CQT+Bass CRNN+Viterbi models ready: {', '.join(active_models)}",
    }


@lru_cache(maxsize=4)
def _load_model_by_path(model_path_str: str, labels_path_str: str) -> tuple[Any, list[str]]:
    try:
        import tensorflow as tf
    except ImportError as error:
        raise RuntimeError(
            "TensorFlow is not installed; install backend/requirements-ml.txt"
        ) from error

    model_p = Path(model_path_str)
    labels_p = Path(labels_path_str)
    if not model_p.is_file() or not labels_p.is_file():
        raise RuntimeError(
            "The TensorFlow chord model is not trained; run "
            "python -m backend.train_chord_model --language all"
        )
    try:
        labels = json.loads(labels_p.read_text(encoding="utf-8"))
        model = tf.keras.models.load_model(model_p)
    except (OSError, ValueError, json.JSONDecodeError) as error:
        raise RuntimeError(f"Could not load the TensorFlow chord model: {error}") from error
    if not isinstance(labels, list) or model.output_shape[-1] != len(labels):
        raise RuntimeError("The chord model and its label file do not match")
    return model, labels


def _load_model(language: str = "auto") -> tuple[Any, list[str]]:
    """Load the Keras chord model keyed by resolved path (avoids duplicate loads for aliases)."""
    model_p, labels_p = get_model_paths(language)
    if not model_p.is_file() or not labels_p.is_file():
        model_p, labels_p = MODEL_PATH, LABELS_PATH
    return _load_model_by_path(str(model_p.resolve()), str(labels_p.resolve()))


def decode_audio_mono(audio: bytes, target_sr: int = SAMPLE_RATE) -> tuple[Any, int, float]:
    """Decode raw audio bytes once into mono float32 samples at target_sr.

    Prefers soundfile + scipy polyphase resampling (~4x faster than librosa.load on MP3).
    """
    import math
    import numpy as np
    from scipy import signal

    samples = None
    sr = target_sr
    try:
        import soundfile as sf
        raw, file_sr = sf.read(io.BytesIO(audio), dtype="float32", always_2d=False)
        if raw.ndim > 1:
            raw = np.mean(raw, axis=1)
        if file_sr != target_sr and len(raw) > 0:
            g = math.gcd(int(file_sr), int(target_sr))
            samples = signal.resample_poly(raw, int(target_sr) // g, int(file_sr) // g).astype(np.float32)
        else:
            samples = raw.astype(np.float32)
    except Exception:
        import subprocess
        import soundfile as sf
        import imageio_ffmpeg
        tmp_in = None
        tmp_wav = None
        try:
            with tempfile.NamedTemporaryFile(suffix=".audio", delete=False) as tmp:
                tmp.write(audio)
                tmp_in = tmp.name
            tmp_wav = tmp_in + ".wav"
            ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
            subprocess.run(
                [ffmpeg_exe, "-y", "-i", tmp_in, "-ac", "1", "-ar", str(target_sr), "-f", "wav", tmp_wav],
                check=True,
                capture_output=True,
                timeout=30,
            )
            samples, _ = sf.read(tmp_wav, dtype="float32", always_2d=False)
            if samples.ndim > 1:
                samples = np.mean(samples, axis=1)
            samples = samples.astype(np.float32)
        except Exception:
            import librosa
            try:
                samples, _ = librosa.load(tmp_in, sr=target_sr, mono=True)
                samples = samples.astype(np.float32)
            except Exception as error:
                raise ValueError(f"Could not decode audio for chord recognition: {error}") from error
        finally:
            for tp in (tmp_in, tmp_wav):
                if tp and os.path.exists(tp):
                    try:
                        os.remove(tp)
                    except Exception:
                        pass

    duration = float(len(samples) / sr) if samples is not None else 0.0
    if duration <= 0:
        raise ValueError("The audio file contains no samples")
    if duration > MAX_DURATION_SECONDS:
        raise ValueError("TensorFlow chord analysis supports audio up to 15 minutes")
    return samples, sr, duration


def extract_harmonic_chroma(
    samples: Any,
    sr: int = SAMPLE_RATE,
    hop_length: int = HOP_LENGTH,
    estimate_tuning: bool = True,
) -> tuple[Any, Any, float]:
    """Extract tuning-corrected, temporally smoothed harmonic CQT chroma + bass chroma.

    Shared identically between training and inference so model accuracy generalizes
    to real-world recordings without expensive 25-second full-track HPSS.

    Returns:
        (chroma, bass_chroma, tuning):
          chroma: (frames, 12) L2-normalized harmonic CQT chromagram
          bass_chroma: (frames, 12) low-register (C1-B2) L2-normalized chroma
          tuning: estimated tuning offset in fractions of a semitone
    """
    import librosa
    import numpy as np
    from scipy.ndimage import median_filter

    tuning = 0.0
    if estimate_tuning and len(samples) >= sr * 2:
        try:
            # Estimate tuning on a 25-second center slice (~0.25s instead of 3.2s)
            slice_len = min(len(samples), sr * 25)
            start = max(0, (len(samples) - slice_len) // 2)
            t_est = float(librosa.estimate_tuning(y=samples[start : start + slice_len], sr=sr))
            if -0.49 <= t_est <= 0.49:
                tuning = t_est
        except Exception:
            tuning = 0.0

    # Full-range harmonic CQT chroma (C2-B6, 5 octaves) — crisp bass & upper harmonics
    chroma_raw = librosa.feature.chroma_cqt(
        y=samples,
        sr=sr,
        hop_length=hop_length,
        fmin=librosa.note_to_hz("C2"),
        n_octaves=5,
        bins_per_octave=24,
        tuning=tuning,
        norm=None,
    )
    # Fast median smoothing along time strips drum transients & vibrato spikes (~0.01s!)
    if chroma_raw.shape[1] >= 7:
        chroma_smooth = median_filter(chroma_raw, size=(1, 7))
    else:
        chroma_smooth = chroma_raw
    # L2 normalize per frame
    norms = np.linalg.norm(chroma_smooth, axis=0, keepdims=True)
    norms[norms == 0] = 1.0
    chroma = (chroma_smooth / norms).T.astype(np.float32)

    # Low-register bass CQT chroma (C1-B2, 2 octaves) for accurate root & inversion detection
    try:
        bass_raw = librosa.feature.chroma_cqt(
            y=samples,
            sr=sr,
            hop_length=hop_length,
            fmin=librosa.note_to_hz("C1"),
            n_octaves=2,
            bins_per_octave=24,
            tuning=tuning,
            norm=None,
        )
        if bass_raw.shape[1] >= 9:
            bass_raw = median_filter(bass_raw, size=(1, 9))
        b_norms = np.linalg.norm(bass_raw, axis=0, keepdims=True)
        b_norms[b_norms == 0] = 1.0
        bass_chroma = (bass_raw / b_norms).T.astype(np.float32)
    except Exception:
        bass_chroma = chroma.copy()

    return (
        np.nan_to_num(chroma, copy=False),
        np.nan_to_num(bass_chroma, copy=False),
        tuning,
    )


def extract_stacked_features(
    samples: Any,
    sr: int = SAMPLE_RATE,
    hop_length: int = HOP_LENGTH,
    estimate_tuning: bool = True,
) -> tuple[Any, Any, Any, float]:
    """Extract 24-bin stacked [harmonic CQT chroma (12), low-register bass CQT chroma (12)].

    Shared identically between CRNN training and inference so bass/inversion roots
    directly inform neural chord classification as well as acoustic fusion.
    """
    import numpy as np

    chroma, bass_chroma, tuning = extract_harmonic_chroma(
        samples, sr=sr, hop_length=hop_length, estimate_tuning=estimate_tuning
    )
    # Guard against 1-frame rounding difference between C2-B6 and C1-B2 CQT calls
    n_frames = min(len(chroma), len(bass_chroma))
    chroma = chroma[:n_frames]
    bass_chroma = bass_chroma[:n_frames]
    stacked = np.concatenate([chroma, bass_chroma], axis=1).astype(np.float32)
    return np.nan_to_num(stacked, copy=False), chroma, bass_chroma, tuning


def _audio_features(audio: bytes) -> tuple[Any, float]:
    """Backwards-compatible helper returning (chroma, duration)."""
    samples, sr, duration = decode_audio_mono(audio)
    chroma, _bass, _tuning = extract_harmonic_chroma(samples, sr)
    return chroma, duration


def _make_windows(chroma: Any) -> tuple[Any, Any]:
    """Slice the chroma matrix into overlapping windows for CNN inference."""
    import numpy as np

    half = WINDOW_FRAMES // 2
    padded = np.pad(chroma, ((half, half), (0, 0)), mode="reflect")
    centers = np.arange(0, len(chroma), STRIDE_FRAMES, dtype=np.int32)
    windows = np.stack([padded[start : start + WINDOW_FRAMES] for start in centers])
    return windows[..., np.newaxis].astype(np.float32), centers


def _detect_audio_language(chroma: Any) -> str:
    """Detect whether chroma aligns closest with english, hindi, or tamil profiles."""
    import numpy as np

    avg = np.mean(chroma, axis=0)
    norm = np.linalg.norm(avg) or 1.0
    avg = avg / norm

    profiles = {
        "english": np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]),
        "hindi": np.array([6.12, 1.95, 3.25, 2.10, 4.52, 3.10, 3.45, 5.30, 2.15, 3.50, 2.40, 3.05]),
        "tamil": np.array([6.25, 2.10, 3.15, 2.65, 4.20, 3.85, 2.40, 5.15, 3.30, 3.20, 2.85, 2.75]),
    }
    best_lang = "english"
    best_score = -1e9
    for lang, prof in profiles.items():
        p_norm = prof / (np.linalg.norm(prof) or 1.0)
        for shift in range(12):
            score = float(np.dot(np.roll(avg, shift), p_norm))
            if score > best_score:
                best_score = score
                best_lang = lang
    return best_lang


@lru_cache(maxsize=1)
def _chord_template_matrix() -> Any:
    """Build normalized 109 x 12 chord pitch-class template matrix matching model labels."""
    import numpy as np

    n_classes = 1 + 12 * len(QUALITIES)
    templates = np.zeros((n_classes, 12), dtype=np.float32)
    root_weights = np.zeros((n_classes, 12), dtype=np.float32)
    # Class 0 = "N" (no chord / silence)
    templates[0, :] = 1.0 / (12.0 ** 0.5)

    for root in range(12):
        for q in QUALITIES:
            cid = _label_id(root, q)
            vec = np.full(12, -0.05, dtype=np.float32)
            for idx, iv in enumerate(QUALITY_INTERVALS[q]):
                # Give slightly stronger weight to chord root and 3rd/5th
                w = 1.0 if idx == 0 else (0.88 if iv in (3, 4) else (0.82 if iv == 7 else 0.58))
                vec[(root + iv) % 12] = w
            # Penalize clashing minor/major third subtly so major vs minor is razor sharp
            if q == "":
                vec[(root + 3) % 12] = -0.35
            elif q == "m":
                vec[(root + 4) % 12] = -0.35
            pos_vec = np.maximum(vec, 0.0)
            norm = float(np.linalg.norm(pos_vec)) or 1.0
            templates[cid] = vec / norm
            root_weights[cid, root] = 1.0
    return templates, root_weights


def _quality_prior() -> Any:
    """Mild musical prior favoring triads & 7ths over rare aug/dim hallucinations on pop mixes."""
    import numpy as np

    prior = np.zeros(1 + 12 * len(QUALITIES), dtype=np.float32)
    prior[0] = -0.45  # discourage spurious N on loud audio
    bonuses = {
        "": 0.14,
        "m": 0.14,
        "7": 0.03,
        "maj7": 0.02,
        "m7": 0.03,
        "sus4": -0.02,
        "sus2": -0.03,
        "dim": -0.10,
        "aug": -0.14,
    }
    for root in range(12):
        for q, b in bonuses.items():
            prior[_label_id(root, q)] = b
    return prior


@lru_cache(maxsize=4)
def _harmonic_transition_matrix(n_classes: int = 109, stay_bonus: float = 1.45) -> Any:
    """Build musical HMM log-transition prior encoding circle-of-fifths, relative maj/min,
    diatonic neighbors, and tritone penalties for realistic chord progressions.
    """
    import numpy as np

    # Base penalty for switching between arbitrary unrelated chords
    mat = np.full((n_classes, n_classes), -0.35, dtype=np.float32)
    # Mild discouragement for entering/leaving 'N' mid-song
    mat[0, :] = -0.30
    mat[:, 0] = -0.45

    n_q = len(QUALITIES)
    major_q_ids = {0, 2, 3, 7, 8}  # "", "7", "maj7", "sus2", "sus4"
    minor_q_ids = {1, 4, 5}        # "m", "m7", "dim"

    for i in range(1, n_classes):
        ri, qi = (i - 1) // n_q, (i - 1) % n_q
        for j in range(1, n_classes):
            if i == j:
                mat[i, j] = stay_bonus
                continue
            rj, qj = (j - 1) // n_q, (j - 1) % n_q
            diff = (rj - ri) % 12
            if diff == 0:
                # Same root quality refinement (e.g. Gsus4 -> G, G7 -> G)
                bonus = 0.08
            elif diff in (5, 7):
                # Circle of fifths / fourths (IV, V, ii-V, V-I)
                bonus = 0.22
            elif (qi in major_q_ids and qj in minor_q_ids and diff == 9) or (
                qi in minor_q_ids and qj in major_q_ids and diff == 3
            ):
                # Relative major <-> minor (e.g. C <-> Am, G <-> Em, F <-> Dm)
                bonus = 0.20
            elif diff in (2, 10, 3, 4, 8, 9):
                # Diatonic step / mediant shift (very common in pop, Bollywood & Kollywood)
                bonus = 0.10
            elif diff == 6:
                # Rare dissonant tritone jump
                bonus = -0.18
            else:
                bonus = 0.0
            mat[i, j] = -0.35 + bonus
    return mat


def _viterbi_decode(log_probs: Any, stay_bonus: float = 1.45) -> Any:
    """Vectorized Viterbi HMM decoding with musical harmonic transition priors."""
    import numpy as np

    t_steps, n_classes = log_probs.shape
    if t_steps <= 1:
        return np.argmax(log_probs, axis=1)

    trans = _harmonic_transition_matrix(n_classes, stay_bonus=stay_bonus)
    dp = np.empty_like(log_probs, dtype=np.float32)
    backptr = np.empty((t_steps, n_classes), dtype=np.int16)
    dp[0] = log_probs[0]

    for t in range(1, t_steps):
        scores = dp[t - 1][:, None] + trans
        best_prev = np.argmax(scores, axis=0)
        dp[t] = scores[best_prev, np.arange(n_classes)] + log_probs[t]
        backptr[t] = best_prev.astype(np.int16)

    path = np.empty(t_steps, dtype=np.int32)
    path[-1] = int(np.argmax(dp[-1]))
    for t in range(t_steps - 2, -1, -1):
        path[t] = int(backptr[t + 1, path[t + 1]])
    return path


def _merge_short_chords(events: list[dict[str, Any]], min_dur: float = MIN_CHORD_DURATION) -> list[dict[str, Any]]:
    """Absorb brief sub-beat flicker events into neighboring chords & coalesce duplicates."""
    if len(events) <= 1:
        return events

    merged = [dict(e) for e in events]
    changed = True
    while changed and len(merged) > 1:
        changed = False
        new_list: list[dict[str, Any]] = []
        i = 0
        while i < len(merged):
            ev = merged[i]
            dur = ev["end"] - ev["start"]
            if dur < min_dur and len(merged) > 1:
                if new_list:
                    new_list[-1]["end"] = ev["end"]
                    changed = True
                elif i + 1 < len(merged):
                    merged[i + 1]["start"] = ev["start"]
                    changed = True
                else:
                    new_list.append(ev)
            else:
                if new_list and new_list[-1]["label"] == ev["label"]:
                    prev_dur = max(0.01, new_list[-1]["end"] - new_list[-1]["start"])
                    new_list[-1]["confidence"] = round(
                        (new_list[-1]["confidence"] * prev_dur + ev["confidence"] * dur) / (prev_dur + dur), 3
                    )
                    new_list[-1]["end"] = ev["end"]
                    changed = True
                else:
                    new_list.append(ev)
            i += 1
        merged = new_list

    return [
        {
            "start": round(float(e["start"]), 3),
            "end": round(float(e["end"]), 3),
            "label": str(e["label"]),
            "confidence": round(float(e["confidence"]), 3),
        }
        for e in merged
        if e["end"] > e["start"]
    ]


def analyze_audio(
    audio: bytes,
    language: str = "auto",
    return_features: bool = False,
) -> dict[str, Any]:
    """Run the CQT harmonic + TensorFlow ACR + template-fused Viterbi chord pipeline.

    Set ``return_features=True`` to also receive decoded ``samples``, ``sr``,
    ``chroma``, and ``bass_chroma`` so downstream key/beat estimation never decodes twice.
    """
    import numpy as np

    samples, sr, duration = decode_audio_mono(audio)
    stacked_24, chroma, bass_chroma, tuning = extract_stacked_features(samples, sr, hop_length=HOP_LENGTH)

    target_lang = (language or "auto").lower().strip()
    if target_lang == "master":
        resolved_lang = "master"
    elif target_lang == "auto":
        resolved_lang = _detect_audio_language(chroma)
    elif target_lang in ("hindi", "hi"):
        resolved_lang = "hindi"
    elif target_lang in ("tamil", "ta"):
        resolved_lang = "tamil"
    else:
        resolved_lang = "english"

    windows, centers = _make_windows(chroma)
    windows_24, _ = _make_windows(stacked_24)
    frame_seconds = HOP_LENGTH / sr
    n_classes = 1 + 12 * len(QUALITIES)

    # 1. CQT acoustic template + bass-root alignment score per window
    templates, root_weights = _chord_template_matrix()
    # Center-weighted average across the window for crisper transitions
    weights_t = np.hanning(WINDOW_FRAMES).astype(np.float32)
    weights_t /= weights_t.sum()
    win_chroma = np.tensordot(windows[..., 0], weights_t, axes=([1], [0]))  # (n_windows, 12)
    wc_norm = np.linalg.norm(win_chroma, axis=1, keepdims=True)
    wc_norm[wc_norm == 0] = 1.0
    win_chroma_n = win_chroma / wc_norm

    bass_half = WINDOW_FRAMES // 2
    bass_padded = np.pad(bass_chroma, ((bass_half, bass_half), (0, 0)), mode="reflect")
    win_bass = np.stack([
        np.mean(bass_padded[c : c + WINDOW_FRAMES], axis=0) for c in centers
    ]).astype(np.float32)
    wb_norm = np.linalg.norm(win_bass, axis=1, keepdims=True)
    wb_norm[wb_norm == 0] = 1.0
    win_bass_n = win_bass / wb_norm

    tmpl_sim = np.dot(win_chroma_n, templates.T)  # [-0.35 .. ~1.0]
    bass_bonus = np.dot(win_bass_n, root_weights.T)  # [0 .. 1.0]
    acoustic_score = tmpl_sim * 2.2 + bass_bonus * 0.65 + _quality_prior()[None, :]

    # Convert acoustic scores into smooth log-probabilities
    ac_shift = acoustic_score - np.max(acoustic_score, axis=1, keepdims=True)
    ac_probs = np.exp(ac_shift * 2.1)
    ac_probs /= np.sum(ac_probs, axis=1, keepdims=True) + 1e-12
    ac_log_probs = np.log(ac_probs + 1e-9)

    # 2. Neural TensorFlow CRNN (24-bin) or legacy CNN (12-bin) probabilities
    labels = ["N"] + [p + q for p in PITCH_NAMES for q in QUALITIES]
    model_arch = "acoustic_cqt_only"
    try:
        model, loaded_labels = _load_model(resolved_lang)
        in_bins = int(model.input_shape[2])
        nn_input = windows_24 if in_bins == 24 else windows
        nn_weight = 0.65 if in_bins == 24 else 0.55
        ac_weight = 1.0 - nn_weight
        nn_probs = model(nn_input, training=False).numpy().astype(np.float32)
        if len(loaded_labels) == n_classes:
            labels = loaded_labels
            nn_log_probs = np.log(np.clip(nn_probs, 1e-7, 1.0))
            fused_log_probs = nn_weight * nn_log_probs + ac_weight * ac_log_probs
            fused_probs = nn_weight * nn_probs + ac_weight * ac_probs
            model_arch = "crnn_24bin_cqt_bass" if in_bins == 24 else "cnn_12bin_cqt"
        else:
            fused_log_probs = ac_log_probs
            fused_probs = ac_probs
    except Exception:
        fused_log_probs = ac_log_probs
        fused_probs = ac_probs

    # 3. Musical HMM Viterbi smoothing + short-flicker merge
    predictions = _viterbi_decode(fused_log_probs, stay_bonus=1.45)

    events: list[dict[str, float | str]] = []
    current = int(predictions[0])
    start_idx = 0
    scores = [float(fused_probs[0, current])]

    def append_event(label_id: int, first: int, last: int, conf_list: list[float]) -> None:
        start_seconds = max(0.0, first * STRIDE_FRAMES * frame_seconds)
        end_seconds = min(duration, (last * STRIDE_FRAMES + STRIDE_FRAMES) * frame_seconds)
        if end_seconds > start_seconds:
            events.append({
                "start": start_seconds,
                "end": end_seconds,
                "label": labels[label_id],
                "confidence": sum(conf_list) / len(conf_list),
            })

    for index in range(1, len(predictions)):
        label_id = int(predictions[index])
        if label_id == current:
            scores.append(float(fused_probs[index, label_id]))
            continue
        append_event(current, start_idx, index - 1, scores)
        current, start_idx = label_id, index
        scores = [float(fused_probs[index, label_id])]
    append_event(current, start_idx, len(predictions) - 1, scores)

    # BPM-adaptive minimum chord duration so fast songs keep half-bar passing chords
    adaptive_min_dur = MIN_CHORD_DURATION
    try:
        import librosa
        onset_env = librosa.onset.onset_strength(y=samples, sr=sr, hop_length=HOP_LENGTH)
        est_tempo, _ = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr, hop_length=HOP_LENGTH)
        t_val = float(est_tempo[0] if isinstance(est_tempo, (list, np.ndarray)) else est_tempo)
        if t_val > 0:
            while t_val < 68.0:
                t_val *= 2.0
            while t_val > 172.0:
                t_val *= 0.5
            # Roughly 0.9 of one beat, clamped to [0.38s, 0.85s]
            adaptive_min_dur = max(0.38, min(0.85, (60.0 / t_val) * 0.9))
    except Exception:
        adaptive_min_dur = MIN_CHORD_DURATION

    smoothed_events = _merge_short_chords(events, min_dur=adaptive_min_dur)
    out: dict[str, Any] = {
        "duration": duration,
        "chords": smoothed_events,
        "language": resolved_lang,
        "tuningOffset": round(float(tuning), 3),
        "modelArch": model_arch,
        "minChordDuration": round(float(adaptive_min_dur), 3),
    }
    if return_features:
        out["features"] = {
            "samples": samples,
            "sr": sr,
            "duration": duration,
            "chroma": chroma,
            "bass_chroma": bass_chroma,
            "tuning": tuning,
        }
    return out


def _label_id(root: int, quality: str) -> int:
    """Convert (root pitch class, quality) to integer class ID (0 = 'N')."""
    return 1 + root * len(QUALITIES) + QUALITIES.index(quality)


def chord_label_id(raw: str) -> int | None:
    """Map Harte notation or direct symbol to integer class ID expected by the model."""
    token = raw.strip().split("/", 1)[0]
    if token.upper() in {"N", "X", "NC", ""}:
        return 0
    root, separator, quality = token.partition(":")
    if not separator:
        for p_name in sorted(PITCH_CLASSES.keys(), key=len, reverse=True):
            if token.startswith(p_name):
                root = p_name
                quality = token[len(p_name):]
                separator = ":"
                break
    if not separator:
        return None
    pitch = PITCH_CLASSES.get(root)
    if pitch is None:
        return None
    lowered = quality.lower().strip()
    if lowered.startswith("hdim") or lowered.startswith("dim"):
        family = "dim"
    elif lowered.startswith("aug"):
        family = "aug"
    elif lowered.startswith("sus2"):
        family = "sus2"
    elif lowered.startswith("sus4") or lowered == "sus":
        family = "sus4"
    elif lowered.startswith("min7") or lowered.startswith("m7"):
        family = "m7"
    elif lowered.startswith("maj7"):
        family = "maj7"
    elif lowered.startswith("maj") or lowered == "":
        family = ""
    elif lowered.startswith("min") or lowered.startswith("m"):
        family = "m"
    elif lowered.startswith("7") or lowered.startswith("dom7"):
        family = "7"
    else:
        family = ""
    return _label_id(pitch, family)


def chord_name(label_id: int) -> str:
    """Convert an integer class ID back to a chord symbol string."""
    if label_id == 0:
        return "N"
    value = label_id - 1
    root = PITCH_NAMES[value // len(QUALITIES)]
    quality = QUALITIES[value % len(QUALITIES)]
    return root + quality
