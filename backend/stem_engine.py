from __future__ import annotations

import gc
import hashlib
import io
import json
import math
import os
import shutil
import subprocess
import tempfile
import threading
import time
import zipfile
from pathlib import Path
from typing import Any, Callable

ROOT = Path(__file__).resolve().parent.parent
STEM_CACHE_DIR = ROOT / "backend" / "data" / "stem_cache"
VOCALS_16K_DIR = STEM_CACHE_DIR / "vocals16k"
ANALYSIS_CACHE_DIR = ROOT / "backend" / "data" / "analysis_cache"
LYRICS_CACHE_DIR = ROOT / "backend" / "data" / "lyrics_cache"

for _d in (STEM_CACHE_DIR, VOCALS_16K_DIR, ANALYSIS_CACHE_DIR, LYRICS_CACHE_DIR):
    _d.mkdir(parents=True, exist_ok=True)

# Keep only one heavy Demucs Separator model resident in RAM at a time (safe on 7.8 GB RAM CPU hosts).
_SEP_LOCK = threading.Lock()
_ACTIVE_MODEL_NAME: str | None = None
_ACTIVE_SEPARATOR: Any = None
_THREADS_CONFIGURED = False

MAX_STEM_CACHE_ENTRIES = 24
MAX_JSON_CACHE_ENTRIES = 60

STEM_LABELS: dict[str, str] = {
    "vocals": "Vocals",
    "drums": "Drums",
    "bass": "Bass",
    "bass_guitar": "Bass Guitar",
    "guitar": "Guitar",
    "acoustic_guitar": "Acoustic Guitar",
    "electric_guitar": "Electric Guitar",
    "piano": "Piano",
    "flute": "Flute",
    "violin": "Violin",
    "ukulele": "Ukulele",
    "other": "Other",
}

ACCOMPANIMENT_SUB_FILTERS: dict[str, tuple[float, float]] = {
    "flute": (480.0, 6800.0),
    "violin": (196.0, 7600.0),
    "ukulele": (280.0, 7200.0),
}


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:24]


def _prune_old_entries(directory: Path, max_items: int, is_dir: bool = False) -> None:
    try:
        items = [
            p for p in directory.iterdir()
            if (p.is_dir() if is_dir else p.is_file()) and p.name != "vocals16k"
        ]
        if len(items) <= max_items:
            return
        items.sort(key=lambda p: p.stat().st_mtime)
        for old in items[: len(items) - max_items]:
            try:
                if old.is_dir():
                    shutil.rmtree(old, ignore_errors=True)
                else:
                    old.unlink(missing_ok=True)
            except OSError:
                pass
    except OSError:
        pass


def get_cached_analysis(audio_hash: str, language: str) -> dict[str, Any] | None:
    lang = (language or "auto").lower().strip()
    path = ANALYSIS_CACHE_DIR / f"{audio_hash}_{lang}.json"
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def save_cached_analysis(audio_hash: str, language: str, payload: dict[str, Any]) -> None:
    lang = (language or "auto").lower().strip()
    path = ANALYSIS_CACHE_DIR / f"{audio_hash}_{lang}.json"
    try:
        _prune_old_entries(ANALYSIS_CACHE_DIR, MAX_JSON_CACHE_ENTRIES)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(payload), encoding="utf-8")
        tmp.replace(path)
    except Exception:
        pass


def get_cached_lyrics(audio_hash: str, language: str, style: str) -> dict[str, Any] | None:
    lang = (language or "auto").lower().strip()
    st = (style or "auto").lower().strip()
    path = LYRICS_CACHE_DIR / f"{audio_hash}_{lang}_{st}.json"
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def save_cached_lyrics(audio_hash: str, language: str, style: str, payload: dict[str, Any]) -> None:
    lang = (language or "auto").lower().strip()
    st = (style or "auto").lower().strip()
    path = LYRICS_CACHE_DIR / f"{audio_hash}_{lang}_{st}.json"
    try:
        _prune_old_entries(LYRICS_CACHE_DIR, MAX_JSON_CACHE_ENTRIES)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)
    except Exception:
        pass


def get_cached_vocals_16k(audio_hash: str) -> Any | None:
    """Return cached 16 kHz mono float32 vocals array if previously separated."""
    path = VOCALS_16K_DIR / f"{audio_hash}.wav"
    if not path.is_file():
        return None
    try:
        import numpy as np
        import soundfile as sf

        wav, sr = sf.read(str(path), dtype="float32", always_2d=False)
        if wav.ndim > 1:
            wav = np.mean(wav, axis=1)
        if sr != 16000 and len(wav) > 0:
            from scipy import signal

            g = math.gcd(int(sr), 16000)
            wav = signal.resample_poly(wav, 16000 // g, int(sr) // g).astype(np.float32)
        return wav.astype(np.float32) if len(wav) > 0 else None
    except Exception:
        return None


def save_cached_vocals_16k(audio_hash: str, vocals_mono: Any, sr: int) -> None:
    """Cache 16 kHz mono vocals WAV so Whisper skips duplicate Demucs runs."""
    try:
        import numpy as np
        import soundfile as sf
        from scipy import signal

        mono = np.asarray(vocals_mono, dtype=np.float32)
        if mono.ndim > 1:
            mono = np.mean(mono, axis=1)
        if sr != 16000 and len(mono) > 0:
            g = math.gcd(int(sr), 16000)
            mono = signal.resample_poly(mono, 16000 // g, int(sr) // g).astype(np.float32)
        mono = np.clip(mono, -1.0, 1.0)
        _prune_old_entries(VOCALS_16K_DIR, MAX_JSON_CACHE_ENTRIES)
        path = VOCALS_16K_DIR / f"{audio_hash}.wav"
        tmp = path.with_suffix(".tmp.wav")
        sf.write(str(tmp), mono, 16000, format="WAV", subtype="PCM_16")
        tmp.replace(path)
    except Exception as err:
        print(f"[StemEngine] Could not cache vocals16k: {err}")


def _ffmpeg_exe() -> str:
    try:
        import imageio_ffmpeg

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and os.path.isfile(exe):
            return exe
    except Exception:
        pass
    return shutil.which("ffmpeg") or "ffmpeg"


def _configure_torch_threads() -> None:
    global _THREADS_CONFIGURED
    if _THREADS_CONFIGURED:
        return
    try:
        import torch

        n_threads = max(4, min(8, os.cpu_count() or 6))
        torch.set_num_threads(n_threads)
        try:
            torch.set_num_interop_threads(max(1, min(2, n_threads // 4)))
        except RuntimeError:
            pass
    except Exception:
        pass
    _THREADS_CONFIGURED = True


def _decode_stereo_44k(audio_bytes: bytes, filename: str = "audio.mp3", target_sr: int = 44100) -> tuple[Any, int, float]:
    """Decode audio bytes directly into (2, samples) float32 array at target_sr without TorchCodec."""
    import numpy as np
    import soundfile as sf
    from scipy import signal

    raw = None
    sr = target_sr
    try:
        data, file_sr = sf.read(io.BytesIO(audio_bytes), dtype="float32", always_2d=True)
        raw = data
        sr = int(file_sr)
    except Exception:
        ext = Path(filename or "").suffix.lower()
        if ext not in (".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".webm", ".opus"):
            ext = ".audio"
        tmp_in = None
        tmp_wav = None
        try:
            with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tf:
                tf.write(audio_bytes)
                tmp_in = tf.name
            tmp_wav = tmp_in + ".wav"
            subprocess.run(
                [_ffmpeg_exe(), "-y", "-i", tmp_in, "-ac", "2", "-ar", str(target_sr), "-f", "wav", tmp_wav],
                check=True,
                capture_output=True,
                timeout=45,
            )
            data, file_sr = sf.read(tmp_wav, dtype="float32", always_2d=True)
            raw = data
            sr = int(file_sr)
        finally:
            for p in (tmp_in, tmp_wav):
                if p and os.path.exists(p):
                    try:
                        os.remove(p)
                    except OSError:
                        pass

    if raw is None or len(raw) == 0:
        raise ValueError("Audio file contains no decodable samples.")

    if raw.shape[1] == 1:
        raw = np.repeat(raw, 2, axis=1)
    elif raw.shape[1] > 2:
        raw = raw[:, :2]

    if sr != target_sr:
        g = math.gcd(sr, target_sr)
        left = signal.resample_poly(raw[:, 0], target_sr // g, sr // g).astype(np.float32)
        right = signal.resample_poly(raw[:, 1], target_sr // g, sr // g).astype(np.float32)
        stereo = np.stack([left, right], axis=0)
    else:
        stereo = raw.T.astype(np.float32, copy=True)

    from backend.core.config import MAX_SEPARATION_DURATION_SECONDS

    duration = float(stereo.shape[1] / target_sr)
    if duration > MAX_SEPARATION_DURATION_SECONDS:
        raise ValueError(
            f"Audio track is too long for stem separation ({int(duration)}s > {MAX_SEPARATION_DURATION_SECONDS}s max)."
        )
    return stereo, target_sr, duration


def _get_separator(model_name: str, overlap: float, shifts: int, segment: int | None) -> Any:
    """Return a warm in-process Demucs Separator instance, swapping cleanly to cap RAM."""
    global _ACTIVE_MODEL_NAME, _ACTIVE_SEPARATOR
    from demucs.api import Separator

    _configure_torch_threads()
    if _ACTIVE_SEPARATOR is None or _ACTIVE_MODEL_NAME != model_name:
        if _ACTIVE_SEPARATOR is not None:
            _ACTIVE_SEPARATOR = None
            _ACTIVE_MODEL_NAME = None
            gc.collect()
        _ACTIVE_SEPARATOR = Separator(
            model=model_name,
            device="cpu",
            shifts=shifts,
            overlap=overlap,
            split=True,
            segment=segment,
            progress=False,
        )
        _ACTIVE_MODEL_NAME = model_name
    else:
        _ACTIVE_SEPARATOR.update_parameter(
            shifts=shifts,
            overlap=overlap,
            split=True,
            segment=segment,
        )
    return _ACTIVE_SEPARATOR


def _run_demucs_inprocess(
    stereo_np: Any,
    model_name: str,
    overlap: float,
    shifts: int,
    segment: int | None,
    on_chunk: Callable[[float], None] | None = None,
) -> dict[str, Any]:
    """Run Demucs separation in-process on (2, samples) float32 array and return {stem: (2, samples) np.float32}."""
    import numpy as np
    import torch

    total_len = max(1, int(stereo_np.shape[1]))
    progress_state = {"val": 0.0}

    with _SEP_LOCK:
        sep = _get_separator(model_name, overlap=overlap, shifts=shifts, segment=segment)
        bag_models = getattr(sep.model, "models", None)
        n_models = max(1, len(bag_models) if bag_models is not None else 1)

        def _callback(info: dict[str, Any]) -> None:
            if not on_chunk:
                return
            try:
                model_idx = int(info.get("model_idx_in_bag", 0))
                offset = float(info.get("segment_offset", 0))
                audio_len = float(info.get("audio_length", total_len) or total_len)
                state = str(info.get("state", ""))
                seg_samples = (segment or 7) * 44100
                local_frac = (offset + (seg_samples if state == "end" else 0)) / audio_len
                local_frac = max(0.0, min(1.0, local_frac))
                overall = min(1.0, max(progress_state["val"], (model_idx + local_frac) / n_models))
                progress_state["val"] = overall
                on_chunk(overall)
            except Exception:
                pass

        sep.update_parameter(callback=_callback if on_chunk else None)
        wav_tensor = torch.from_numpy(stereo_np)
        _origin, separated = sep.separate_tensor(wav_tensor, sr=sep.samplerate)
        sep.update_parameter(callback=None)
        result = {
            name: np.clip(tensor.detach().cpu().numpy().astype(np.float32), -1.0, 1.0)
            for name, tensor in separated.items()
        }
    return result


def _polish_stem_studio(stem_audio: Any, mix_audio: Any, sr: int, is_bass: bool = False) -> Any:
    """Studio-grade bleed suppression & cleanup: sub-25 Hz DC cut + gentle noise-floor gate + peak safety."""
    import numpy as np
    from scipy import signal

    out = np.asarray(stem_audio, dtype=np.float32).copy()
    if out.shape[1] < 256:
        return out

    # Remove sub-audible rumble / DC offset on non-bass stems
    if not is_bass:
        sos = signal.butter(2, max(0.0005, 28.0 / (sr * 0.5)), btype="highpass", output="sos")
        out = signal.sosfiltfilt(sos, out, axis=1).astype(np.float32)

    # Smooth inter-stem bleed gate: only attenuate regions >30 dB below mix RMS (keeps natural tails!)
    win = max(1, int(0.06 * sr))
    n_frames = out.shape[1] // win
    if n_frames >= 4:
        s_mono = np.mean(out[:, : n_frames * win], axis=0).reshape(n_frames, win)
        m_mono = np.mean(mix_audio[:, : n_frames * win], axis=0).reshape(n_frames, win)
        s_rms = np.sqrt(np.mean(s_mono ** 2, axis=1) + 1e-12)
        m_rms = np.sqrt(np.mean(m_mono ** 2, axis=1) + 1e-12)
        ratio = s_rms / np.maximum(m_rms, 1e-5)
        # Soft ramp between 0.015 (-36 dB) and 0.055 (-25 dB)
        gain_f = np.clip((ratio - 0.015) / 0.040, 0.08, 1.0)
        # Smooth across neighboring 60ms windows to avoid pumping
        kernel = np.array([0.2, 0.6, 0.2], dtype=np.float32)
        gain_f = np.convolve(np.pad(gain_f, 1, mode="edge"), kernel, mode="valid")
        gain_samples = np.interp(
            np.arange(out.shape[1], dtype=np.float32),
            (np.arange(n_frames, dtype=np.float32) + 0.5) * win,
            gain_f,
        ).astype(np.float32)
        out *= gain_samples[np.newaxis, :]

    # True-peak safe limit at -1.0 dBFS (0.891) only if stem exceeds ceiling
    peak = float(np.max(np.abs(out)) + 1e-9)
    if peak > 0.92:
        out *= 0.891 / peak
    return np.clip(out, -1.0, 1.0).astype(np.float32)


def _encode_mp3_bytes(stereo_np: Any, sr: int = 44100, bitrate: str = "192k") -> bytes:
    """Encode (2, samples) float32 stereo PCM directly to MP3 bytes via bundled FFmpeg pipe."""
    import numpy as np

    interleaved = np.ascontiguousarray(stereo_np.T, dtype="<f4")
    proc = subprocess.run(
        [
            _ffmpeg_exe(),
            "-y",
            "-loglevel",
            "error",
            "-f",
            "f32le",
            "-ar",
            str(sr),
            "-ac",
            "2",
            "-i",
            "pipe:0",
            "-codec:a",
            "libmp3lame",
            "-b:a",
            bitrate,
            "-f",
            "mp3",
            "pipe:1",
        ],
        input=interleaved.tobytes(),
        capture_output=True,
        check=True,
        timeout=60,
    )
    return proc.stdout


def _downsample_mono(stereo_np: Any, src_sr: int, target_sr: int = 22050) -> Any:
    import numpy as np
    from scipy import signal

    mono = np.mean(stereo_np, axis=0).astype(np.float32)
    if src_sr != target_sr and len(mono) > 0:
        g = math.gcd(int(src_sr), int(target_sr))
        mono = signal.resample_poly(mono, int(target_sr) // g, int(src_sr) // g).astype(np.float32)
    return mono


def _classify_guitar_variant(feats: dict[str, float]) -> str:
    """Classify Demucs's neural guitar stem into electric_guitar, acoustic_guitar, or guitar."""
    flat = feats["flatness"]
    bw = feats["bandwidth"]
    sharp = feats["attack_sharpness"]
    centroid = feats["centroid"]
    if flat >= 0.085 and bw >= 420.0:
        return "electric_guitar"
    if sharp >= 4.2 and flat < 0.11 and centroid < 1200.0:
        return "acoustic_guitar"
    return "guitar"


def _detect_other_rare_instruments(samples_22k: Any, sr: int = 22050) -> list[dict[str, Any]]:
    """Detect only residual instruments (flute, violin, ukulele) not natively split by htdemucs_6s."""
    import numpy as np
    from backend.stem_model import _compute_acoustic_features, _score_accompaniment_window

    overall_rms = float(np.sqrt(np.mean(samples_22k ** 2) + 1e-12))
    if overall_rms < 0.008:
        return []

    win_s = int(4.0 * sr)
    hop_s = int(2.0 * sr)
    win_scores: list[dict[str, float]] = []
    if len(samples_22k) <= win_s:
        win_scores.append(_score_accompaniment_window(_compute_acoustic_features(samples_22k, sr)))
    else:
        for start in range(0, len(samples_22k) - win_s // 2, hop_s):
            chunk = samples_22k[start : start + win_s]
            if float(np.sqrt(np.mean(chunk ** 2) + 1e-12)) < max(0.006, overall_rms * 0.2):
                continue
            win_scores.append(_score_accompaniment_window(_compute_acoustic_features(chunk, sr)))

    if not win_scores:
        return []

    threshold = 0.62
    out: list[dict[str, Any]] = []
    for inst in ACCOMPANIMENT_SUB_FILTERS:
        arr = np.array([w[inst] for w in win_scores], dtype=np.float32)
        mean_s = float(np.mean(arr))
        p80 = float(np.percentile(arr, 80))
        share = float(np.mean(arr >= threshold))
        comb = 0.65 * mean_s + 0.35 * p80
        if comb >= threshold and (share >= 0.22 or p80 >= 0.72):
            out.append({
                "name": inst,
                "label": STEM_LABELS[inst],
                "confidence": round(min(0.99, comb), 3),
                "active_share": round(share, 3),
            })
    out.sort(key=lambda x: (-x["confidence"], -x["active_share"]))
    return out[:2]


def get_cached_separation(audio_hash: str, mode: str) -> tuple[bytes, dict[str, Any]] | None:
    """Return cached (stems.zip bytes, manifest dict) if available on disk."""
    norm_mode = "studio" if mode == "studio" else "fast"
    cache_dir = STEM_CACHE_DIR / f"{audio_hash}_{norm_mode}"
    zip_path = cache_dir / "stems.zip"
    manifest_path = cache_dir / "manifest.json"
    if zip_path.is_file() and manifest_path.is_file():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            manifest["cached"] = True
            return zip_path.read_bytes(), manifest
        except Exception:
            return None
    return None


def separate_audio_commercial(
    audio_bytes: bytes,
    filename: str = "audio.mp3",
    mode: str = "fast",
    on_progress: Callable[[int, str], None] | None = None,
) -> tuple[bytes, list[str], dict[str, Any]]:
    """Commercial-grade in-process multi-stem separation with MP3 delivery & SHA-256 caching.

    Modes:
      - ``fast``:   In-process native 6-stem ``htdemucs_6s`` (vocals, drums, bass, guitar, piano, other),
                    multi-threaded CPU, fast overlap=0.1, segment=7.
      - ``studio``: Dual-model ensemble: ``htdemucs_6s`` (guitar/piano/other) + fine-tuned
                    4-model ``htdemucs_ft`` (vocals/drums/bass) + studio bleed suppression & peak polish.
    """
    import numpy as np
    from scipy import signal
    from backend.stem_model import _compute_acoustic_features

    t0 = time.time()
    norm_mode = "studio" if (mode or "").lower().strip() == "studio" else "fast"
    audio_hash = sha256_bytes(audio_bytes)

    def emit(pct: int, msg: str) -> None:
        if on_progress:
            on_progress(max(0, min(100, int(pct))), msg)

    # 1. Instant SHA-256 cache hit
    cached = get_cached_separation(audio_hash, norm_mode)
    if cached is not None:
        z_bytes, manifest = cached
        emit(100, "Loaded separated stems from cache!")
        return z_bytes, list(manifest.get("detected_stems", [])), manifest

    emit(5, "Decoding stereo audio…")
    stereo, sr, duration = _decode_stereo_44k(audio_bytes, filename=filename, target_sr=44100)
    mix_22k = _downsample_mono(stereo, sr, 22050)
    mix_rms = float(np.sqrt(np.mean(mix_22k ** 2) + 1e-12))

    # 2. Neural separation (in-process, warm singleton, zero subprocess cold-start!)
    stems_raw: dict[str, Any] = {}
    used_model = "htdemucs_6s"
    engine_tag = "demucs"

    try:
        if norm_mode == "studio":
            emit(10, "Running Studio HD Pass 1/2: 6-stem instrument model (htdemucs_6s)…")
            s6 = _run_demucs_inprocess(
                stereo,
                model_name="htdemucs_6s",
                overlap=0.10,
                shifts=0,
                segment=7,
                on_chunk=lambda f: emit(10 + int(f * 26), f"Studio HD Pass 1/2 (6-stem): {int(f * 100)}%"),
            )
            emit(38, "Running Studio HD Pass 2/2: Fine-tuned ensemble (htdemucs_ft)…")
            s_ft = _run_demucs_inprocess(
                stereo,
                model_name="htdemucs_ft",
                overlap=0.15,
                shifts=0,
                segment=7,
                on_chunk=lambda f: emit(38 + int(f * 44), f"Studio HD Pass 2/2 (vocals/drums/bass): {int(f * 100)}%"),
            )
            # Combine the strongest stem from each neural model
            stems_raw = {
                "vocals": s_ft["vocals"],
                "drums": s_ft["drums"],
                "bass": s_ft["bass"],
                "guitar": s6["guitar"],
                "piano": s6["piano"],
                "other": s6["other"],
            }
            used_model = "htdemucs_ft+htdemucs_6s"
            engine_tag = "demucs_studio"
        else:
            emit(10, "Running fast native 6-stem separation (htdemucs_6s)…")
            stems_raw = _run_demucs_inprocess(
                stereo,
                model_name="htdemucs_6s",
                overlap=0.10,
                shifts=0,
                segment=7,
                on_chunk=lambda f: emit(10 + int(f * 70), f"Separating 6 stems (htdemucs_6s): {int(f * 100)}%"),
            )
            used_model = "htdemucs_6s"
            engine_tag = "demucs"
    except Exception as err:
        print(f"[StemEngine] Demucs error ({norm_mode}): {err}. Falling back to DSP.")
        # Emergency DSP fallback
        nyq = sr * 0.5
        mid = np.mean(stereo, axis=0)
        sos_vox = signal.butter(4, [220.0 / nyq, 3800.0 / nyq], btype="bandpass", output="sos")
        sos_bass = signal.butter(4, 220.0 / nyq, btype="lowpass", output="sos")
        sos_hi = signal.butter(4, 4000.0 / nyq, btype="highpass", output="sos")
        sos_lo = signal.butter(4, 90.0 / nyq, btype="lowpass", output="sos")
        vox = np.tile(signal.sosfiltfilt(sos_vox, mid)[np.newaxis, :], (2, 1)).astype(np.float32)
        bass = np.tile(signal.sosfiltfilt(sos_bass, mid)[np.newaxis, :], (2, 1)).astype(np.float32)
        drums = np.tile((signal.sosfiltfilt(sos_hi, mid) * 0.6 + signal.sosfiltfilt(sos_lo, mid) * 0.7)[np.newaxis, :], (2, 1)).astype(np.float32)
        other = np.clip(stereo - (vox * 0.6 + bass * 0.7 + drums * 0.4), -1.0, 1.0).astype(np.float32)
        stems_raw = {"vocals": vox, "drums": drums, "bass": bass, "other": other}
        used_model = "dsp_fallback"
        engine_tag = "dsp_fallback"

    emit(84, "Measuring stem presence & polishing studio outputs…")

    # 3. Studio bleed suppression + true-peak normalization on neural stems,
    #    then cache polished 16 kHz mono vocals so Whisper skips Demucs completely!
    used_neural = engine_tag != "dsp_fallback"
    stem_features: dict[str, dict[str, float]] = {}
    stem_energies: dict[str, float] = {}
    for name in list(stems_raw.keys()):
        if used_neural and norm_mode == "studio":
            stems_raw[name] = _polish_stem_studio(stems_raw[name], stereo, sr, is_bass=(name == "bass"))
        mono_22k = _downsample_mono(stems_raw[name], sr, 22050)
        f = _compute_acoustic_features(mono_22k, 22050)
        stem_features[name] = f
        stem_energies[name] = float(f["rms"] ** 2)

    if "vocals" in stems_raw:
        vox_mono = np.mean(stems_raw["vocals"], axis=0).astype(np.float32)
        save_cached_vocals_16k(audio_hash, vox_mono, sr)

    total_e = sum(stem_energies.values()) + 1e-12
    min_rms_floor = max(0.0055, mix_rms * 0.08)

    def _is_active(name: str, min_share: float = 0.022) -> bool:
        if name not in stem_features:
            return False
        f = stem_features[name]
        share = stem_energies[name] / total_e
        return (
            f["rms"] >= min_rms_floor
            and f["peak_db"] >= -39.0
            and share >= min_share
            and (f["active_ratio"] >= 0.04 or f["active_seconds"] >= 0.8)
        )

    final_stems: list[dict[str, Any]] = []

    # Vocals
    if _is_active("vocals", 0.025):
        f = stem_features["vocals"]
        share = stem_energies["vocals"] / total_e
        if f["vocal_band"] >= 0.44 and f["flatness"] <= 0.45:
            final_stems.append({
                "name": "vocals",
                "label": STEM_LABELS["vocals"],
                "source": used_model,
                "energy": stem_energies["vocals"],
                "confidence": round(min(0.99, 0.58 + share * 0.85 + f["vocal_band"] * 0.22), 3),
                "active_seconds": round(f["active_seconds"], 1),
                "audio": stems_raw["vocals"],
            })

    # Drums
    if _is_active("drums", 0.022):
        f = stem_features["drums"]
        if (f["percussive_ratio"] >= 0.34 and f["onset_rate"] >= 0.30) or f["percussive_ratio"] >= 0.45 or f["crest"] >= 4.0:
            final_stems.append({
                "name": "drums",
                "label": STEM_LABELS["drums"],
                "source": used_model,
                "energy": stem_energies["drums"],
                "confidence": round(min(0.99, 0.48 + f["percussive_ratio"] * 0.52 + min(0.18, f["onset_rate"] * 0.05)), 3),
                "active_seconds": round(f["active_seconds"], 1),
                "audio": stems_raw["drums"],
            })

    # Bass (unified — never duplicate bass + bass_guitar)
    if _is_active("bass", 0.025):
        f = stem_features["bass"]
        if f["bass_band"] >= 0.52:
            b_name = "bass_guitar" if f["bass_harmonic"] >= 0.20 else "bass"
            final_stems.append({
                "name": b_name,
                "label": STEM_LABELS[b_name],
                "source": used_model,
                "energy": stem_energies["bass"],
                "confidence": round(min(0.99, 0.50 + f["bass_band"] * 0.44), 3),
                "active_seconds": round(f["active_seconds"], 1),
                "audio": stems_raw["bass"],
            })

    # Native neural Guitar stem (from htdemucs_6s — zero Butterworth bandpass guesswork!)
    if _is_active("guitar", 0.025):
        f = stem_features["guitar"]
        g_name = _classify_guitar_variant(f)
        share = stem_energies["guitar"] / total_e
        final_stems.append({
            "name": g_name,
            "label": STEM_LABELS[g_name],
            "source": "htdemucs_6s",
            "energy": stem_energies["guitar"],
            "confidence": round(min(0.99, 0.56 + share * 0.90), 3),
            "active_seconds": round(f["active_seconds"], 1),
            "audio": stems_raw["guitar"],
        })

    # Native neural Piano stem (from htdemucs_6s!)
    if _is_active("piano", 0.025):
        f = stem_features["piano"]
        share = stem_energies["piano"] / total_e
        final_stems.append({
            "name": "piano",
            "label": STEM_LABELS["piano"],
            "source": "htdemucs_6s",
            "energy": stem_energies["piano"],
            "confidence": round(min(0.99, 0.56 + share * 0.90), 3),
            "active_seconds": round(f["active_seconds"], 1),
            "audio": stems_raw["piano"],
        })

    # Residual "other" (only check flute/violin/ukulele inside genuine residual energy)
    if _is_active("other", 0.030):
        other_22k = _downsample_mono(stems_raw["other"], sr, 22050)
        f = stem_features["other"]
        rare = _detect_other_rare_instruments(other_22k, 22050)
        if rare and len(rare) == 1:
            inst = rare[0]
            final_stems.append({
                "name": inst["name"],
                "label": inst["label"],
                "source": "htdemucs_6s+dsp",
                "energy": stem_energies["other"],
                "confidence": inst["confidence"],
                "active_seconds": round(f["active_seconds"] * max(0.3, inst["active_share"]), 1),
                "audio": stems_raw["other"],
            })
        elif rare and len(rare) > 1:
            total_c = sum(x["confidence"] for x in rare) + 1e-9
            nyq = sr * 0.5
            for inst in rare:
                lo, hi = ACCOMPANIMENT_SUB_FILTERS[inst["name"]]
                sos = signal.butter(4, [max(0.001, lo / nyq), min(0.99, hi / nyq)], btype="bandpass", output="sos")
                filt = signal.sosfiltfilt(sos, stems_raw["other"], axis=1).astype(np.float32)
                final_stems.append({
                    "name": inst["name"],
                    "label": inst["label"],
                    "source": "htdemucs_6s+dsp",
                    "energy": stem_energies["other"] * (inst["confidence"] / total_c),
                    "confidence": inst["confidence"],
                    "active_seconds": round(f["active_seconds"] * max(0.3, inst["active_share"]), 1),
                    "audio": np.clip(filt, -1.0, 1.0),
                })
        else:
            share = stem_energies["other"] / total_e
            final_stems.append({
                "name": "other",
                "label": STEM_LABELS["other"],
                "source": used_model,
                "energy": stem_energies["other"],
                "confidence": round(min(0.96, 0.52 + share * 0.50), 3),
                "active_seconds": round(f["active_seconds"], 1),
                "audio": stems_raw["other"],
            })

    if not final_stems and mix_rms >= 0.004 and "other" in stems_raw:
        final_stems.append({
            "name": "other",
            "label": STEM_LABELS["other"],
            "source": used_model,
            "energy": max(stem_energies.get("other", 1e-9), 1e-9),
            "confidence": 0.5,
            "active_seconds": round(duration, 1),
            "audio": stems_raw["other"],
        })

    # Normalize prominence percentages across kept instruments
    kept_e = sum(e["energy"] for e in final_stems) + 1e-12
    for e in final_stems:
        e["prominence_pct"] = round((e["energy"] / kept_e) * 100.0, 1)
    if final_stems:
        diff = round(100.0 - sum(e["prominence_pct"] for e in final_stems), 1)
        final_stems[0]["prominence_pct"] = round(max(0.0, final_stems[0]["prominence_pct"] + diff), 1)
    final_stems.sort(key=lambda e: -e["prominence_pct"])

    # 5. Encode stems to compact 192 kbps MP3 (~8x smaller than raw WAV) & package with ZIP_STORED
    emit(90, "Encoding high-efficiency MP3 stems…")
    cache_dir = STEM_CACHE_DIR / f"{audio_hash}_{norm_mode}"
    _prune_old_entries(STEM_CACHE_DIR, MAX_STEM_CACHE_ENTRIES, is_dir=True)
    cache_dir.mkdir(parents=True, exist_ok=True)
    zip_path = cache_dir / "stems.zip"
    manifest_path = cache_dir / "manifest.json"
    tmp_zip = cache_dir / "stems.tmp.zip"

    manifest_stems = []
    with zipfile.ZipFile(tmp_zip, "w", compression=zipfile.ZIP_STORED) as zf:
        for e in final_stems:
            mp3_bytes = _encode_mp3_bytes(e["audio"], sr=sr, bitrate="192k")
            zf.writestr(f"{e['name']}.mp3", mp3_bytes)
            manifest_stems.append({
                "name": e["name"],
                "label": e["label"],
                "prominence_pct": e["prominence_pct"],
                "confidence": e["confidence"],
                "active_seconds": e["active_seconds"],
                "source": e["source"],
            })
        elapsed_s = round(time.time() - t0, 2)
        manifest = {
            "engine": engine_tag,
            "model": used_model,
            "mode": norm_mode,
            "format": "mp3",
            "duration": round(duration, 2),
            "elapsed_s": elapsed_s,
            "cached": False,
            "detected_stems": [s["name"] for s in manifest_stems],
            "stems": manifest_stems,
        }
        zf.writestr("manifest.json", json.dumps(manifest, indent=2))

    tmp_zip.replace(zip_path)
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    emit(100, f"Done in {elapsed_s:.1f}s!")
    return zip_path.read_bytes(), [s["name"] for s in manifest_stems], manifest


def isolate_vocals_16k_cached(
    audio_bytes: bytes | None,
    samples: Any = None,
    sr: int = 22050,
    on_stage: Callable[[str], None] | None = None,
) -> tuple[Any | None, bool, str]:
    """Return (vocals_16k_mono, used_demucs, audio_hash) reusing cached vocals when available!

    Runs warm in-process ``htdemucs_6s`` (overlap=0.1, shifts=0, segment=7) with zero
    subprocess startup if not yet cached, and caches the isolated vocals WAV for instant reuse.
    """
    import numpy as np

    audio_hash = sha256_bytes(audio_bytes) if audio_bytes else ""
    if audio_hash:
        cached_vox = get_cached_vocals_16k(audio_hash)
        if cached_vox is not None:
            if on_stage:
                on_stage("Reusing cached neural isolated vocals…")
            return cached_vox, True, audio_hash

    try:
        if audio_bytes is not None:
            stereo, s_sr, _dur = _decode_stereo_44k(audio_bytes, target_sr=44100)
        elif samples is not None:
            mono = np.asarray(samples, dtype=np.float32)
            if mono.ndim > 1:
                mono = np.mean(mono, axis=1)
            from scipy import signal

            if sr != 44100:
                g = math.gcd(int(sr), 44100)
                mono = signal.resample_poly(mono, 44100 // g, int(sr) // g).astype(np.float32)
            stereo = np.stack([mono, mono], axis=0)
            s_sr = 44100
        else:
            return None, False, audio_hash

        if on_stage:
            on_stage("Isolating singing vocals in-process (htdemucs_6s)…")
        stems = _run_demucs_inprocess(
            stereo,
            model_name="htdemucs_6s",
            overlap=0.10,
            shifts=0,
            segment=7,
            on_chunk=None,
        )
        vox_mono = np.mean(stems["vocals"], axis=0).astype(np.float32)
        if audio_hash:
            save_cached_vocals_16k(audio_hash, vox_mono, s_sr)
        from scipy import signal

        g = math.gcd(int(s_sr), 16000)
        vox_16k = signal.resample_poly(vox_mono, 16000 // g, int(s_sr) // g).astype(np.float32)
        return vox_16k, True, audio_hash
    except Exception as err:
        print(f"[StemEngine] In-process vocal isolation fallback: {err}")
        return None, False, audio_hash
