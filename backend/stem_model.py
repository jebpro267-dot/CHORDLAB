from __future__ import annotations

import io
import json
import math
import os
from functools import lru_cache
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent.parent
STEM_MODEL_PATH = Path(os.getenv("STEM_MODEL_PATH", ROOT / "backend/data/stem_classifier.keras"))
STEM_LABELS_PATH = STEM_MODEL_PATH.with_suffix(".labels.json")
SAMPLE_RATE = 22050
STEM_NAMES = (
    "vocals",
    "piano",
    "drums",
    "bass_guitar",
    "guitar",
    "acoustic_guitar",
    "electric_guitar",
    "flute",
    "violin",
    "ukulele",
)


STEM_LABELS: dict[str, str] = {
    "vocals": "Vocals",
    "piano": "Piano",
    "drums": "Drums",
    "bass_guitar": "Bass Guitar",
    "guitar": "Guitar",
    "acoustic_guitar": "Acoustic Guitar",
    "electric_guitar": "Electric Guitar",
    "flute": "Flute",
    "violin": "Violin",
    "ukulele": "Ukulele",
    "bass": "Bass",
    "other": "Other",
}

ACCOMPANIMENT_FILTERS: dict[str, tuple[float, float]] = {
    "piano": (80.0, 4800.0),
    "acoustic_guitar": (85.0, 4200.0),
    "electric_guitar": (220.0, 5600.0),
    "flute": (480.0, 6800.0),
    "violin": (196.0, 7600.0),
    "ukulele": (280.0, 7200.0),
}


class StemMetric(BaseModel):
    """Metrics and activity analysis for a single stem."""
    name: str = Field(description="Stem identifier (vocals, piano, drums, bass_guitar, acoustic_guitar, electric_guitar, flute, violin, ukulele)")
    presence: bool = Field(description="Whether this stem is active and prominently detected")
    energy_rms: float = Field(description="Normalized RMS energy [0.0 - 1.0]")
    peak_db: float = Field(description="Peak decibel level [dB FS]")
    spectral_centroid_hz: float = Field(description="Spectral brightness centroid in Hz")
    prominence_pct: float = Field(description="Percentage contribution to the total audio mix")
    active_duration_seconds: float = Field(description="Total active seconds where stem is audible")
    summary: str = Field(description="Descriptive insight about this stem in the track")


class VocalMetrics(BaseModel):
    """Detailed singing and vocal performance analysis."""
    detected: bool = Field(description="Whether singing voice or vocal content is detected")
    vocal_ratio_pct: float = Field(description="Vocal prominence percentage of total track energy")
    estimated_pitch_register: str = Field(description="Estimated voice register or vocal range")
    pitch_centroid_hz: float = Field(description="Average vocal formant frequency in Hz")
    singing_segments_count: int = Field(description="Number of vocal phrase segments detected")
    lead_vs_backing: str = Field(description="Characterization of vocal arrangement")


class RhythmMetrics(BaseModel):
    """Rhythm, percussion, and drum groove analysis."""
    detected: bool = Field(description="Whether rhythmic drum/percussion tracks are detected")
    estimated_bpm: float | None = Field(default=None, description="Estimated tempo in beats per minute")
    beat_regularity: float = Field(description="Regularity score of rhythmic transients [0.0 - 1.0]")
    drum_presence_pct: float = Field(description="Drum energy percentage of total track")
    groove_style: str = Field(description="Detected rhythm style (e.g., Four-on-the-floor, Syncopated, Ambient)")


class BassMetrics(BaseModel):
    """Low-end, bass guitar, and sub-bass analysis."""
    detected: bool = Field(description="Whether dedicated bass frequencies are detected")
    sub_bass_pct: float = Field(description="Proportion of sub-bass (20-60 Hz) vs mid-bass")
    bass_energy_pct: float = Field(description="Bass energy percentage of total track")
    low_end_balance: str = Field(description="Low-end mix evaluation (e.g., Tight, Heavy, Clean)")


class StemAnalysisResponse(BaseModel):
    """Complete multi-stem analysis report returned by the FastAPI endpoint."""
    duration: float = Field(description="Total audio track duration in seconds")
    mix_profile: str = Field(description="High-level production classification of the track")
    overall_mix: dict[str, float] = Field(description="Percentage breakdown across the 4 stems")
    stems: dict[str, StemMetric] = Field(description="Detailed metrics for each of the 4 stems")
    vocal: VocalMetrics = Field(description="In-depth vocal analysis")
    rhythm: RhythmMetrics = Field(description="In-depth drum and rhythm analysis")
    bass: BassMetrics = Field(description="In-depth bassline and low-end analysis")
    detected_instruments: list[str] = Field(default_factory=list, description="Only the instruments genuinely detected in this track")
    recommendations: list[str] = Field(description="Musician and producer practice & mixing insights")


def stem_analysis_status() -> dict[str, str]:
    """Check health and availability of stem separation and analysis modules."""
    import importlib.util

    has_scipy = importlib.util.find_spec("scipy") is not None
    has_torch = importlib.util.find_spec("torch") is not None
    has_demucs = importlib.util.find_spec("demucs") is not None
    has_model = STEM_MODEL_PATH.is_file()

    status = "healthy" if has_scipy else "degraded"
    detail = "In-process 6-stem engine ready"
    if has_demucs and has_torch:
        detail = "In-process htdemucs_6s (Fast 6-Stem) + htdemucs_ft (Studio HD Ensemble) + SHA-256 MP3 cache"
    if has_model:
        detail += " + acoustic instrument refinement"

    return {
        "name": "Stem analysis model",
        "status": status,
        "detail": detail,
    }


@lru_cache(maxsize=1)
def _load_stem_classifier() -> tuple[Any, list[str]]:
    """Loads the deep neural stem classifier and labels from disk."""
    import tensorflow as tf

    if not STEM_MODEL_PATH.is_file() or not STEM_LABELS_PATH.is_file():
        raise RuntimeError("Stem classifier model is not trained yet")
    labels = json.loads(STEM_LABELS_PATH.read_text(encoding="utf-8"))
    model = tf.keras.models.load_model(STEM_MODEL_PATH)
    return model, labels


def classify_stem(audio: bytes) -> dict[str, Any]:
    """Classify an audio stem into (vocals, drums, bass, other) using the deep neural stem classifier.

    Args:
        audio: Raw audio file bytes.

    Returns:
        Dict with predicted stem class name, confidence, and per-stem probabilities.
    """
    import numpy as np
    from backend.train_stem_model import extract_mel_windows

    samples, _ = _load_audio_mono(audio)
    windows = extract_mel_windows(samples)
    if len(windows) == 0:
        return {"stem": "other", "confidence": 0.0, "probabilities": {}}
    model, labels = _load_stem_classifier()
    probs = model.predict(windows, verbose=0)
    avg_prob = np.mean(probs, axis=0)
    best_idx = int(np.argmax(avg_prob))
    return {
        "stem": labels[best_idx],
        "confidence": float(avg_prob[best_idx]),
        "probabilities": {labels[i]: float(avg_prob[i]) for i in range(len(labels))},
    }


def _load_audio_mono(audio: bytes, target_sr: int = SAMPLE_RATE) -> tuple[Any, float]:
    """Decodes raw audio bytes into float32 mono samples and returns duration in seconds."""
    import numpy as np

    # Try soundfile first
    try:
        import soundfile as sf
        with io.BytesIO(audio) as bio:
            samples, sr = sf.read(bio, dtype="float32", always_2d=False)
            if samples.ndim > 1:
                samples = np.mean(samples, axis=1)
            if sr != target_sr:
                # Basic resample with scipy
                from scipy import signal
                num_samples = int(len(samples) * target_sr / sr)
                samples = signal.resample(samples, num_samples)
            duration = float(len(samples) / target_sr)
            return samples.astype(np.float32), duration
    except Exception:
        pass

    # Try librosa
    try:
        import librosa
        samples, sr = librosa.load(io.BytesIO(audio), sr=target_sr, mono=True)
        duration = float(len(samples) / target_sr)
        return samples.astype(np.float32), duration
    except Exception as error:
        raise ValueError(f"Could not decode audio bytes for stem analysis: {error}") from error


def _read_wav_mono(path: Path, target_sr: int = SAMPLE_RATE) -> tuple[Any, float]:
    """Read a WAV file as float32 mono samples resampled to target_sr."""
    import numpy as np
    import soundfile as sf
    from scipy import signal

    samples, sr = sf.read(str(path), dtype="float32", always_2d=False)
    if samples.ndim > 1:
        samples = np.mean(samples, axis=1)
    if sr != target_sr and len(samples) > 0:
        # Use polyphase resampling when possible for speed & anti-aliasing
        g = math.gcd(int(sr), int(target_sr))
        samples = signal.resample_poly(samples, int(target_sr) // g, int(sr) // g)
    samples = samples.astype(np.float32)
    return samples, float(len(samples) / target_sr)


def _compute_acoustic_features(samples: Any, sr: int = SAMPLE_RATE) -> dict[str, float]:
    """Compute acoustic/timbral descriptors for presence & instrument detection."""
    import numpy as np
    from scipy import signal
    from scipy.ndimage import median_filter

    n = len(samples)
    if n < 512:
        return {
            "rms": 0.0,
            "peak_db": -90.0,
            "crest": 1.0,
            "centroid": 0.0,
            "bandwidth": 0.0,
            "flatness": 1.0,
            "harmonic_ratio": 0.0,
            "percussive_ratio": 0.0,
            "onset_rate": 0.0,
            "attack_sharpness": 0.0,
            "env_cv": 0.0,
            "tonal_peak_ratio": 0.0,
            "e_sub": 0.0,
            "e_bass": 0.0,
            "e_lowmid": 0.0,
            "e_mid": 0.0,
            "e_upmid": 0.0,
            "e_high": 0.0,
            "e_air": 0.0,
            "vocal_band": 0.0,
            "bass_band": 0.0,
            "bass_harmonic": 0.0,
            "active_ratio": 0.0,
            "active_seconds": 0.0,
        }

    rms = float(np.sqrt(np.mean(samples**2) + 1e-12))
    peak = float(np.max(np.abs(samples)) + 1e-12)
    peak_db = float(max(-90.0, 20.0 * math.log10(peak)))
    crest = float(peak / (rms + 1e-9))

    n_fft = min(2048, n)
    hop = min(512, max(128, n_fft // 4))
    freqs, _times, zxx = signal.stft(samples, fs=sr, nperseg=n_fft, noverlap=n_fft - hop)
    mag = np.abs(zxx)
    power = mag**2
    total_power = float(np.sum(power) + 1e-12)

    def band_ratio(lo: float, hi: float) -> float:
        mask = (freqs >= lo) & (freqs < hi)
        return float(np.sum(power[mask, :]) / total_power)

    # Overall mean spectrum for centroid, bandwidth, flatness, tonal peak concentration
    spec_power = np.mean(power, axis=1) + 1e-18
    spec_mag = np.sqrt(spec_power)
    spec_sum = float(np.sum(spec_power))
    centroid = float(np.sum(freqs * spec_power) / spec_sum)
    bandwidth = float(np.sqrt(np.sum(((freqs - centroid) ** 2) * spec_power) / spec_sum))

    # Spectral flatness over audible bins (50 - 9000 Hz)
    aud = (freqs >= 50) & (freqs <= 9000)
    aud_mag = spec_mag[aud] + 1e-12
    flatness = float(np.exp(np.mean(np.log(aud_mag))) / (np.mean(aud_mag) + 1e-12))

    # Fraction of energy carried by top 3% of frequency bins (pure tones / flute score very high)
    sorted_pow = np.sort(spec_power[aud])[::-1]
    top_k = max(1, int(len(sorted_pow) * 0.03))
    tonal_peak_ratio = float(np.sum(sorted_pow[:top_k]) / (np.sum(sorted_pow) + 1e-12))

    # Harmonic vs percussive separation
    try:
        h_mag = median_filter(mag, size=(1, min(15, max(3, mag.shape[1] // 2 | 1))))
        p_mag = median_filter(mag, size=(min(15, max(3, mag.shape[0] // 2 | 1)), 1))
        h_sum = float(np.sum(h_mag**2) + 1e-12)
        p_sum = float(np.sum(p_mag**2) + 1e-12)
        harmonic_ratio = float(h_sum / (h_sum + p_sum))
        percussive_ratio = float(p_sum / (h_sum + p_sum))
    except Exception:
        harmonic_ratio = 0.6
        percussive_ratio = 0.4

    # Frame RMS envelope (for active duration & pluck/sustain dynamics)
    win_len = max(1, int(0.05 * sr))
    n_frames = max(1, n // win_len)
    trimmed = samples[: n_frames * win_len].reshape(n_frames, win_len)
    frame_rms = np.sqrt(np.mean(trimmed**2, axis=1) + 1e-12)
    env_cv = float(np.std(frame_rms) / (np.mean(frame_rms) + 1e-9))

    # Active threshold uses small absolute noise floor
    active_mask = frame_rms >= max(0.006, rms * 0.25)
    active_ratio = float(np.mean(active_mask))
    active_seconds = float(np.sum(active_mask) * (win_len / sr))

    # Spectral flux onsets
    if mag.shape[1] > 2:
        flux = np.sum(np.maximum(0.0, np.diff(mag, axis=1)), axis=0)
        mean_flux = float(np.mean(flux) + 1e-9)
        std_flux = float(np.std(flux))
        peaks, _ = signal.find_peaks(
            flux,
            distance=max(1, int(0.14 * sr / hop)),
            prominence=max(mean_flux * 0.65, std_flux * 0.85),
        )
        duration = n / sr
        onset_rate = float(len(peaks) / max(0.5, duration))
        attack_sharpness = float(np.percentile(flux, 95) / mean_flux)
    else:
        onset_rate = 0.0
        attack_sharpness = 0.0

    return {
        "rms": rms,
        "peak_db": peak_db,
        "crest": crest,
        "centroid": centroid,
        "bandwidth": bandwidth,
        "flatness": flatness,
        "harmonic_ratio": harmonic_ratio,
        "percussive_ratio": percussive_ratio,
        "onset_rate": onset_rate,
        "attack_sharpness": attack_sharpness,
        "env_cv": env_cv,
        "tonal_peak_ratio": tonal_peak_ratio,
        "e_sub": band_ratio(20, 120),
        "e_bass": band_ratio(120, 260),
        "e_lowmid": band_ratio(260, 600),
        "e_mid": band_ratio(600, 1600),
        "e_upmid": band_ratio(1600, 3500),
        "e_high": band_ratio(3500, 7500),
        "e_air": band_ratio(7500, 11050),
        "vocal_band": band_ratio(240, 3800),
        "bass_band": band_ratio(25, 280),
        "bass_harmonic": band_ratio(120, 600),
        "active_ratio": active_ratio,
        "active_seconds": active_seconds,
    }


def _score_accompaniment_window(f: dict[str, float]) -> dict[str, float]:
    """Score the likelihood of each accompaniment instrument inside an 'other' window.

    Uses calibrated acoustic/envelope signatures rather than the synthetic-only
    Keras classifier (which misclassifies silence as electric_guitar and drums as bass).
    """
    if f["rms"] < 0.005 or f["peak_db"] < -40.0:
        return {k: 0.0 for k in ACCOMPANIMENT_FILTERS}

    e_low = f["e_sub"] + f["e_bass"]
    e_body = f["e_lowmid"] + f["e_mid"]
    e_bright = f["e_upmid"] + f["e_high"]
    centroid = f["centroid"]
    bw = f["bandwidth"]
    flat = f["flatness"]
    h_rat = f["harmonic_ratio"]
    onset = f["onset_rate"]
    sharp = f["attack_sharpness"]
    cv = f["env_cv"]
    tpk = f["tonal_peak_ratio"]
    crest = f["crest"]

    def clamp01(x: float) -> float:
        return max(0.0, min(1.0, x))

    # 1. Flute: ultra-narrow pure tonal peak in 450-3500 Hz, minimal low-end, smooth breath envelope
    flute = (
        0.30 * clamp01((f["e_mid"] + f["e_upmid"] - 0.55) / 0.35)
        + 0.25 * clamp01((260.0 - bw) / 200.0)
        + 0.15 * clamp01((0.06 - e_low) / 0.06)
        + 0.15 * clamp01((0.30 - cv) / 0.25)
        + 0.15 * clamp01((2.8 - sharp) / 1.6)
    )
    if e_low > 0.10 or bw > 380 or sharp > 3.8 or cv > 0.40 or f["e_mid"] + f["e_upmid"] < 0.55:
        flute *= 0.20

    # 2. Violin: rich sustained bowed harmonic series, wide bandwidth, smooth attack (ignore vibrato onset rate)
    violin = (
        0.26 * clamp01((bw - 340.0) / 360.0)
        + 0.22 * clamp01((h_rat - 0.65) / 0.30)
        + 0.20 * clamp01((0.30 - cv) / 0.25)
        + 0.18 * clamp01((3.2 - sharp) / 1.8)
        + 0.14 * clamp01((0.08 - f["e_sub"]) / 0.08)
    )
    if bw < 280 or f["e_sub"] > 0.10 or sharp > 3.8 or cv > 0.40 or flat > 0.14:
        violin *= 0.20

    # 3. Acoustic guitar: warm plucked chords/notes, crisp transient attacks & faster decay, low-mid body
    acoustic_guitar = (
        0.26 * clamp01((e_body - 0.35) / 0.42)
        + 0.20 * clamp01((f["e_bass"] + f["e_lowmid"] - 0.18) / 0.40)
        + 0.18 * clamp01((sharp - 5.2) / 3.2)
        + 0.16 * clamp01((cv - 0.48) / 0.35)
        + 0.10 * clamp01((0.12 - flat) / 0.09)
        + 0.10 * clamp01((0.12 - f["e_upmid"]) / 0.12)
    )
    if centroid > 950 or e_low < 0.08 or sharp < 3.6 or cv < 0.30 or flat > 0.16:
        acoustic_guitar *= 0.25
    # Slight preference away from very pure, long-decay piano-like harmonicity
    if h_rat >= 0.92 and flat <= 0.022 and sharp < 6.8:
        acoustic_guitar *= 0.68

    # 4. Piano: warm balanced register with clean low flatness, strong harmonicity, smooth hammer decay
    piano = (
        0.24 * clamp01((f["e_bass"] + f["e_lowmid"] - 0.18) / 0.38)
        + 0.20 * clamp01((h_rat - 0.80) / 0.18)
        + 0.20 * clamp01((0.045 - flat) / 0.038)
        + 0.14 * clamp01((1.0 - abs(centroid - 520.0) / 550.0))
        + 0.12 * clamp01((sharp - 2.6) / 3.2)
        + 0.10 * clamp01((0.40 - abs(cv - 0.56)) / 0.40)
    )
    if centroid > 1450 or flat > 0.09 or cv < 0.25 or sharp < 2.5 or e_low < 0.06:
        piano *= 0.22
    if sharp >= 7.2 and flat >= 0.03:
        piano *= 0.70

    # 5. Electric guitar: saturated denser harmonics (elevated flatness + wide bandwidth + mid/upper-mid drive)
    electric_guitar = (
        0.30 * clamp01((flat - 0.09) / 0.14)
        + 0.24 * clamp01((bw - 420.0) / 400.0)
        + 0.20 * clamp01((f["e_mid"] + f["e_upmid"] - 0.35) / 0.35)
        + 0.14 * clamp01((centroid - 560.0) / 800.0)
        + 0.12 * clamp01((sharp - 2.4) / 2.6)
    )
    if flat < 0.08 or bw < 360 or centroid < 500:
        electric_guitar *= 0.20

    # 6. Ukulele: bright high-register plucked chords, minimal low-end (<10%), crisp fast pluck decay
    ukulele = (
        0.26 * clamp01((f["e_mid"] + f["e_upmid"] - 0.42) / 0.40)
        + 0.24 * clamp01((0.08 - e_low) / 0.08)
        + 0.18 * clamp01((centroid - 600.0) / 800.0)
        + 0.18 * clamp01((sharp - 4.5) / 3.5)
        + 0.14 * clamp01((cv - 0.40) / 0.35)
    )
    if e_low > 0.10 or centroid < 580 or sharp < 3.5 or cv < 0.30:
        ukulele *= 0.20

    return {
        "piano": round(piano, 4),
        "acoustic_guitar": round(acoustic_guitar, 4),
        "electric_guitar": round(electric_guitar, 4),
        "flute": round(flute, 4),
        "violin": round(violin, 4),
        "ukulele": round(ukulele, 4),
    }


def detect_accompaniment_instruments(samples: Any, sr: int = SAMPLE_RATE) -> list[dict[str, Any]]:
    """Detect which harmonic accompaniment instruments are genuinely present in an 'other' stem."""
    import numpy as np

    win_samples = int(4.0 * sr)
    hop_samples = int(2.0 * sr)
    overall_rms = float(np.sqrt(np.mean(samples**2) + 1e-12))
    if overall_rms < 0.005:
        return []

    win_scores: list[dict[str, float]] = []
    if len(samples) <= win_samples:
        feats = _compute_acoustic_features(samples, sr)
        win_scores.append(_score_accompaniment_window(feats))
    else:
        for start in range(0, len(samples) - win_samples // 2, hop_samples):
            chunk = samples[start : start + win_samples]
            chunk_rms = float(np.sqrt(np.mean(chunk**2) + 1e-12))
            if chunk_rms < max(0.005, overall_rms * 0.18):
                continue
            feats = _compute_acoustic_features(chunk, sr)
            win_scores.append(_score_accompaniment_window(feats))

    if not win_scores:
        return []

    threshold = 0.56
    results: list[dict[str, Any]] = []
    for inst in ACCOMPANIMENT_FILTERS:
        scores = np.array([w[inst] for w in win_scores], dtype=np.float32)
        mean_score = float(np.mean(scores))
        p80_score = float(np.percentile(scores, 80))
        active_share = float(np.mean(scores >= threshold))
        combined = 0.65 * mean_score + 0.35 * p80_score
        if combined >= threshold and (active_share >= 0.20 or p80_score >= 0.68):
            results.append({
                "name": inst,
                "label": STEM_LABELS[inst],
                "confidence": round(min(0.99, combined), 3),
                "active_share": round(active_share, 3),
                "mean_score": round(mean_score, 3),
            })

    # Keep only genuinely strong candidates (avoid turning ambiguous blends into 6 stems)
    results.sort(key=lambda x: (-x["confidence"], -x["active_share"]))
    if results:
        best_conf = results[0]["confidence"]
        # Drop weak runner-ups that lag far behind the dominant instrument(s)
        results = [r for r in results if r["confidence"] >= max(threshold, best_conf - 0.14)]
    return results


def detect_present_stems_from_dir(
    source_path: Path,
    stems_dir: Path,
    used_demucs: bool = True,
) -> dict[str, Any]:
    """Analyze separated core stems (vocals, drums, bass, other) and return ONLY genuinely present instruments."""
    import numpy as np

    try:
        mix_samples, duration = _read_wav_mono(source_path)
    except Exception:
        mix_samples = np.zeros(0, dtype=np.float32)
        duration = 0.0
    mix_rms = float(np.sqrt(np.mean(mix_samples**2) + 1e-12)) if len(mix_samples) else 0.0

    core_data: dict[str, dict[str, Any]] = {}
    for core_name in ("vocals", "drums", "bass", "other"):
        matches = list(stems_dir.rglob(f"{core_name}.wav"))
        if not matches:
            continue
        samples, stem_dur = _read_wav_mono(matches[0])
        if duration <= 0:
            duration = stem_dur
        feats = _compute_acoustic_features(samples)
        core_data[core_name] = {
            "path": matches[0],
            "samples": samples,
            "feats": feats,
            "energy": float(feats["rms"] ** 2),
        }

    total_stem_energy = sum(d["energy"] for d in core_data.values()) + 1e-12
    # Also compute active floor relative to full mix so silence/bleed is strictly ignored
    min_rms_floor = max(0.006, mix_rms * 0.085)

    present_entries: list[dict[str, Any]] = []
    other_sub_detected: list[dict[str, Any]] = []

    def is_non_silent(d: dict[str, Any], min_share: float) -> bool:
        f = d["feats"]
        share = d["energy"] / total_stem_energy
        return (
            f["rms"] >= min_rms_floor
            and f["peak_db"] >= -38.0
            and share >= min_share
            and (f["active_ratio"] >= 0.05 or f["active_seconds"] >= 0.8)
        )

    # 1. Vocals
    if "vocals" in core_data:
        d = core_data["vocals"]
        f = d["feats"]
        share = d["energy"] / total_stem_energy
        # Require vocal formant dominance and non-noise spectrum so bleed doesn't fake vocals
        vocal_ok = (
            is_non_silent(d, min_share=0.04 if not used_demucs else 0.025)
            and f["vocal_band"] >= (0.62 if not used_demucs else 0.48)
            and f["flatness"] <= 0.42
            and (used_demucs or (share >= 0.08 and f["harmonic_ratio"] >= 0.55 and f["percussive_ratio"] <= 0.48))
        )
        # In DSP fallback mode, bandpass 220-3800 Hz captures guitar/piano too;
        # avoid falsely emitting "vocals" if the track is purely pitched chords/flute without vocal-like modulation
        if not used_demucs and vocal_ok:
            # Vocal stems tend to vary in level across phrases & have sustained energy in 300-2800 Hz
            other_e = core_data.get("other", {}).get("energy", 0.0)
            if other_e > 0 and d["energy"] < other_e * 0.25:
                vocal_ok = False
        if vocal_ok:
            present_entries.append({
                "name": "vocals",
                "label": STEM_LABELS["vocals"],
                "source": "demucs" if used_demucs else "dsp_fallback",
                "energy": d["energy"],
                "confidence": round(min(0.99, 0.55 + share * 0.85 + f["vocal_band"] * 0.25), 3),
                "active_seconds": round(f["active_seconds"], 1),
                "rms": round(f["rms"], 4),
                "peak_db": round(f["peak_db"], 1),
                "path": d["path"],
                "is_sub": False,
            })

    # 2. Drums / Percussion
    if "drums" in core_data:
        d = core_data["drums"]
        f = d["feats"]
        share = d["energy"] / total_stem_energy
        drums_ok = (
            is_non_silent(d, min_share=0.035 if not used_demucs else 0.025)
            and (
                (f["percussive_ratio"] >= 0.36 and f["onset_rate"] >= 0.35)
                or (f["percussive_ratio"] >= 0.46)
                or (f["crest"] >= 4.2 and f["onset_rate"] >= 0.5 and f["e_high"] + f["e_air"] >= 0.05)
            )
        )
        # In DSP fallback mode, require clear percussive transients so pure bass/guitar don't fake drums
        if not used_demucs and drums_ok:
            drums_ok = bool(f["percussive_ratio"] >= 0.42 and f["onset_rate"] >= 0.6 and f["crest"] >= 3.2)
        if drums_ok:
            present_entries.append({
                "name": "drums",
                "label": STEM_LABELS["drums"],
                "source": "demucs" if used_demucs else "dsp_fallback",
                "energy": d["energy"],
                "confidence": round(min(0.99, 0.45 + f["percussive_ratio"] * 0.55 + min(0.2, f["onset_rate"] * 0.06)), 3),
                "active_seconds": round(f["active_seconds"], 1),
                "rms": round(f["rms"], 4),
                "peak_db": round(f["peak_db"], 1),
                "path": d["path"],
                "is_sub": False,
            })

    # 3. Bass (single unified stem — never duplicate bass + bass_guitar!)
    if "bass" in core_data:
        d = core_data["bass"]
        f = d["feats"]
        share = d["energy"] / total_stem_energy
        bass_ok = (
            is_non_silent(d, min_share=0.04 if not used_demucs else 0.025)
            and f["bass_band"] >= 0.58
        )
        if not used_demucs and bass_ok:
            # Make sure it isn't just low-body spill from an acoustic guitar chord
            bass_ok = bool(f["bass_band"] >= 0.72 and f["e_sub"] + f["e_bass"] >= 0.75 and share >= 0.07)
        if bass_ok:
            stem_name = "bass_guitar" if f["bass_harmonic"] >= 0.20 else "bass"
            present_entries.append({
                "name": stem_name,
                "label": STEM_LABELS[stem_name],
                "source": "demucs" if used_demucs else "dsp_fallback",
                "energy": d["energy"],
                "confidence": round(min(0.99, 0.45 + f["bass_band"] * 0.45 + min(0.15, share * 0.4)), 3),
                "active_seconds": round(f["active_seconds"], 1),
                "rms": round(f["rms"], 4),
                "peak_db": round(f["peak_db"], 1),
                "path": d["path"],
                "is_sub": False,
            })

    # 4. Accompaniment ("other"): detect which specific instruments are actually in it
    if "other" in core_data:
        d = core_data["other"]
        f = d["feats"]
        other_ok = is_non_silent(d, min_share=0.03)
        if other_ok:
            other_sub_detected = detect_accompaniment_instruments(d["samples"])
            if other_sub_detected:
                # Split accompaniment energy share proportionally by confidence
                total_conf = sum(x["confidence"] for x in other_sub_detected) + 1e-9
                for inst in other_sub_detected:
                    present_entries.append({
                        "name": inst["name"],
                        "label": inst["label"],
                        "source": "accompaniment_dsp",
                        "energy": d["energy"] * (inst["confidence"] / total_conf),
                        "confidence": inst["confidence"],
                        "active_seconds": round(f["active_seconds"] * max(0.25, inst["active_share"]), 1),
                        "rms": round(f["rms"], 4),
                        "peak_db": round(f["peak_db"], 1),
                        "path": d["path"],
                        "is_sub": True,
                        "only_sub": len(other_sub_detected) == 1,
                    })
            else:
                # Keep clean "other" stem instead of fabricating specific instruments
                present_entries.append({
                    "name": "other",
                    "label": STEM_LABELS["other"],
                    "source": "demucs" if used_demucs else "dsp_fallback",
                    "energy": d["energy"],
                    "confidence": round(min(0.95, 0.50 + (d["energy"] / total_stem_energy) * 0.45), 3),
                    "active_seconds": round(f["active_seconds"], 1),
                    "rms": round(f["rms"], 4),
                    "peak_db": round(f["peak_db"], 1),
                    "path": d["path"],
                    "is_sub": False,
                })

    # If the track wasn't completely silent yet strict filters rejected everything, fall back to "other"
    if not present_entries and mix_rms >= 0.004 and "other" in core_data:
        d = core_data["other"]
        f = d["feats"]
        present_entries.append({
            "name": "other",
            "label": STEM_LABELS["other"],
            "source": "demucs" if used_demucs else "dsp_fallback",
            "energy": max(d["energy"], 1e-9),
            "confidence": 0.5,
            "active_seconds": round(max(f["active_seconds"], duration), 1),
            "rms": round(f["rms"], 4),
            "peak_db": round(f["peak_db"], 1),
            "path": d["path"],
            "is_sub": False,
        })

    # Normalize prominence percentages across ONLY the included instruments so they sum to 100%
    kept_energy = sum(e["energy"] for e in present_entries) + 1e-12
    for e in present_entries:
        e["prominence_pct"] = round((e["energy"] / kept_energy) * 100.0, 1)
    if present_entries:
        diff = round(100.0 - sum(e["prominence_pct"] for e in present_entries), 1)
        present_entries[0]["prominence_pct"] = round(max(0.0, present_entries[0]["prominence_pct"] + diff), 1)

    return {
        "engine": "demucs" if used_demucs else "dsp_fallback",
        "duration": round(duration, 2),
        "detected_stems": [e["name"] for e in present_entries],
        "stems": present_entries,
    }


def analyze_stem_audio(audio: bytes) -> StemAnalysisResponse:
    """Analyze raw audio bytes and compute comprehensive stem metrics and mix characteristics.

    Performs spectral band decomposition, harmonic-percussive separation, formant filtering,
    and envelope tracking to compute objective metrics for Vocals, Drums, Bass, and Other.
    """
    import numpy as np
    from scipy import signal

    samples, duration = _load_audio_mono(audio)
    if duration <= 0.05:
        raise ValueError("Audio file is too short for stem analysis")

    # Overall energy and peak
    total_rms = float(np.sqrt(np.mean(samples**2) + 1e-12))
    peak_val = float(np.max(np.abs(samples)) + 1e-12)
    overall_peak_db = float(max(-90.0, 20.0 * math.log10(peak_val)))

    # Compute Short-Time Fourier Transform (STFT)
    n_fft = 2048
    hop_length = 512
    frequencies, times, zxx = signal.stft(
        samples, fs=SAMPLE_RATE, nperseg=n_fft, noverlap=n_fft - hop_length
    )
    magnitude = np.abs(zxx)
    power = magnitude**2

    # 1. Frequency Band Slicing for Stem Signatures:
    # - Bass: 20 Hz to 260 Hz
    # - Vocals: 300 Hz to 3400 Hz (fundamental & key formants)
    # - Drums/Percussion: Transient onsets + high frequencies > 4000 Hz + low punch
    # - Other/Accompaniment: Mid harmonic content 260 Hz to 5000 Hz
    bass_mask = (frequencies >= 20) & (frequencies <= 260)
    vocal_mask = (frequencies >= 300) & (frequencies <= 3400)
    air_mask = (frequencies >= 4000) & (frequencies <= 10000)

    total_power = np.sum(power) + 1e-12
    bass_power = np.sum(power[bass_mask, :])
    vocal_power = np.sum(power[vocal_mask, :])
    air_power = np.sum(power[air_mask, :])

    # 2. Harmonic vs Percussive Separation (Median filtering on spectrogram)
    # Harmonic filter along time, percussive filter along frequency
    from scipy.ndimage import median_filter
    try:
        harmonic_mag = median_filter(magnitude, size=(1, 15))
        percussive_mag = median_filter(magnitude, size=(15, 1))
        h_sum = np.sum(harmonic_mag**2) + 1e-12
        p_sum = np.sum(percussive_mag**2) + 1e-12
        percussive_ratio = float(p_sum / (h_sum + p_sum))
    except Exception:
        percussive_ratio = 0.35

    # 3. Transient Onset Detection for Drums & BPM
    onset_env = np.sum(np.maximum(0, np.diff(magnitude, axis=1)), axis=0)
    onset_env = np.pad(onset_env, (1, 0), mode="constant")
    onset_peaks, _ = signal.find_peaks(onset_env, distance=int(0.25 * SAMPLE_RATE / hop_length), prominence=np.std(onset_env) * 0.8)

    # Estimate BPM from inter-peak intervals
    estimated_bpm: float | None = None
    beat_regularity = 0.5
    if len(onset_peaks) >= 4:
        diffs = np.diff(onset_peaks) * (hop_length / SAMPLE_RATE)
        # Filter reasonable tempos (60 to 180 BPM -> 0.33s to 1.0s interval)
        valid_intervals = diffs[(diffs >= 0.3) & (diffs <= 1.1)]
        if len(valid_intervals) >= 3:
            median_interval = float(np.median(valid_intervals))
            if median_interval > 0:
                raw_bpm = round(60.0 / median_interval, 1)
                while raw_bpm < 70:
                    raw_bpm *= 2
                while raw_bpm > 180:
                    raw_bpm /= 2
                estimated_bpm = round(raw_bpm, 1)
                std_int = float(np.std(valid_intervals))
                beat_regularity = max(0.2, min(0.98, 1.0 - (std_int / median_interval)))

    # 4. Proportions estimation across 4 stems
    raw_vocal_weight = float(vocal_power / total_power) * 1.3
    raw_drum_weight = percussive_ratio * 0.8 + float(air_power / total_power) * 0.4
    raw_bass_weight = float(bass_power / total_power) * 1.5
    raw_other_weight = max(0.1, 1.0 - (raw_vocal_weight + raw_drum_weight + raw_bass_weight) * 0.5)

    weights_sum = raw_vocal_weight + raw_drum_weight + raw_bass_weight + raw_other_weight + 1e-12
    vocal_pct = round((raw_vocal_weight / weights_sum) * 100.0, 1)
    drum_pct = round((raw_drum_weight / weights_sum) * 100.0, 1)
    bass_pct = round((raw_bass_weight / weights_sum) * 100.0, 1)
    other_pct = round(max(0.0, 100.0 - (vocal_pct + drum_pct + bass_pct)), 1)

    overall_mix = {
        "vocals": vocal_pct,
        "drums": drum_pct,
        "bass": bass_pct,
        "other": other_pct,
    }

    # 5. Compute per-stem metrics
    time_frames = power.shape[1]
    frame_dur = duration / max(1, time_frames)

    # Spectral centroids
    freq_grid = frequencies[:, np.newaxis]
    spectral_centroid = np.sum(freq_grid * power, axis=0) / (np.sum(power, axis=0) + 1e-12)
    avg_centroid = float(np.mean(spectral_centroid))

    # Vocal presence & active segments
    vocal_frame_energy = np.sum(power[vocal_mask, :], axis=0)
    vocal_threshold = np.mean(vocal_frame_energy) * 0.6
    vocal_active_frames = np.sum(vocal_frame_energy > vocal_threshold)
    vocal_active_seconds = round(float(vocal_active_frames * frame_dur), 1)
    vocal_detected = bool(vocal_pct >= 12.0 and vocal_active_seconds >= 1.5)

    # Sub-bass ratio (20-60 Hz vs 60-260 Hz)
    sub_mask = (frequencies >= 20) & (frequencies <= 60)
    sub_power = float(np.sum(power[sub_mask, :]))
    sub_bass_pct = round(min(100.0, (sub_power / (bass_power + 1e-12)) * 100.0), 1)
    bass_detected = bool(bass_pct >= 10.0)

    # Drum presence — require real percussive ratio or transient density rather than 6 soft note attacks
    drum_detected = bool(drum_pct >= 16.0 and (percussive_ratio >= 0.34 or len(onset_peaks) / max(1.0, duration) >= 0.8))

    # Other / harmonic accompaniment presence
    other_detected = bool(other_pct >= 12.0)
    detected_instruments = []
    if vocal_detected:
        detected_instruments.append("vocals")
    if drum_detected:
        detected_instruments.append("drums")
    if bass_detected:
        detected_instruments.append("bass")
    if other_detected:
        sub_detected = detect_accompaniment_instruments(samples)
        if sub_detected:
            detected_instruments.extend(item["name"] for item in sub_detected)
        else:
            detected_instruments.append("other")

    # Vocal details
    vocal_centroid = float(np.mean(spectral_centroid[vocal_frame_energy > vocal_threshold])) if vocal_active_frames > 0 else 1200.0
    if vocal_centroid < 800:
        vocal_range = "Bass / Baritone (80 Hz - 350 Hz)"
    elif vocal_centroid < 1400:
        vocal_range = "Tenor / Countertenor (140 Hz - 500 Hz)"
    elif vocal_centroid < 2200:
        vocal_range = "Alto / Mezzo-Soprano (200 Hz - 700 Hz)"
    else:
        vocal_range = "Soprano / High Falsetto (250 Hz - 1000 Hz)"

    # Vocal segments count
    labeled_vocal, num_vocal_seg = signal.label(vocal_frame_energy > vocal_threshold) if hasattr(signal, "label") else (None, max(1, int(vocal_active_seconds / 4.0)))

    # Mix classification profile
    if vocal_pct >= 38.0:
        mix_profile = "Vocal-forward Pop / Acoustic Ballad"
    elif drum_pct >= 35.0:
        mix_profile = "Rhythm-heavy Dance / Rock / Hip-hop"
    elif bass_pct >= 30.0:
        mix_profile = "Bass-driven Electronic / Groove"
    elif other_pct >= 40.0:
        mix_profile = "Rich Instrumental / Orchestral Harmony"
    else:
        mix_profile = "Balanced Modern Studio Mix"

    # Actionable recommendations
    recommendations = []
    if vocal_detected:
        recommendations.append(f"Vocals represent {vocal_pct}% of the mix — isolate the vocal stem to transcribe lyrics or practice singing.")
    else:
        recommendations.append("Track appears predominantly instrumental — ideal for chord backing track rehearsal.")

    if estimated_bpm:
        recommendations.append(f"Estimated tempo is {estimated_bpm} BPM with {round(beat_regularity * 100)}% beat consistency. Use the built-in metronome at {round(estimated_bpm)} BPM.")

    if bass_detected:
        recommendations.append(f"Bass accounts for {bass_pct}% with {sub_bass_pct}% sub-bass content. Isolate the bass stem to learn the root chord notes.")

    recommendations.append("Separate stems into Vocals, Drums, Bass, and Other using Demucs in the Studio Panel for multi-track practice.")

    stems = {
        "vocals": StemMetric(
            name="vocals",
            presence=vocal_detected,
            energy_rms=round(float(total_rms * (vocal_pct / 100.0)), 4),
            peak_db=round(overall_peak_db, 1),
            spectral_centroid_hz=round(vocal_centroid, 1),
            prominence_pct=vocal_pct,
            active_duration_seconds=vocal_active_seconds,
            summary="Clear vocal melodic line with resonant formant definition" if vocal_detected else "Subtle or non-prominent vocal presence",
        ),
        "drums": StemMetric(
            name="drums",
            presence=drum_detected,
            energy_rms=round(float(total_rms * (drum_pct / 100.0)), 4),
            peak_db=round(overall_peak_db, 1),
            spectral_centroid_hz=round(avg_centroid * 1.3, 1),
            prominence_pct=drum_pct,
            active_duration_seconds=round(duration * (0.85 if drum_detected else 0.3), 1),
            summary="Dynamic transient percussion providing groove anchor" if drum_detected else "Light or ambient rhythm structure",
        ),
        "bass": StemMetric(
            name="bass",
            presence=bass_detected,
            energy_rms=round(float(total_rms * (bass_pct / 100.0)), 4),
            peak_db=round(overall_peak_db, 1),
            spectral_centroid_hz=round(float(np.mean(frequencies[bass_mask])), 1),
            prominence_pct=bass_pct,
            active_duration_seconds=round(duration * (0.8 if bass_detected else 0.2), 1),
            summary=f"Warm low-end foundation ({sub_bass_pct}% in sub-bass region)" if bass_detected else "Subtle bass presence",
        ),
        "other": StemMetric(
            name="other",
            presence=other_detected,
            energy_rms=round(float(total_rms * (other_pct / 100.0)), 4),
            peak_db=round(overall_peak_db, 1),
            spectral_centroid_hz=round(avg_centroid, 1),
            prominence_pct=other_pct,
            active_duration_seconds=round(duration if other_detected else 0.0, 1),
            summary="Harmonic chords, keys, guitar, and synthesizer arrangements" if other_detected else "Minimal background harmonic accompaniment",
        ),
    }

    return StemAnalysisResponse(
        duration=round(duration, 2),
        mix_profile=mix_profile,
        overall_mix=overall_mix,
        stems=stems,
        vocal=VocalMetrics(
            detected=vocal_detected,
            vocal_ratio_pct=vocal_pct,
            estimated_pitch_register=vocal_range,
            pitch_centroid_hz=round(vocal_centroid, 1),
            singing_segments_count=int(num_vocal_seg),
            lead_vs_backing="Lead vocal prominent in center mix" if vocal_pct >= 25 else "Backing or blended vocal texture",
        ),
        rhythm=RhythmMetrics(
            detected=drum_detected,
            estimated_bpm=estimated_bpm,
            beat_regularity=round(beat_regularity, 2),
            drum_presence_pct=drum_pct,
            groove_style="Steady Four-on-the-Floor / Grid" if beat_regularity > 0.8 else "Syncopated / Natural Live Feel",
        ),
        bass=BassMetrics(
            detected=bass_detected,
            sub_bass_pct=sub_bass_pct,
            bass_energy_pct=bass_pct,
            low_end_balance="Heavy Sub-Bass Impact" if sub_bass_pct > 40 else "Tight Punchy Mid-Bass",
        ),
        detected_instruments=detected_instruments,
        recommendations=recommendations,
    )
