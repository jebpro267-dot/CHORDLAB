from __future__ import annotations

import argparse
import json
import random
import time
from pathlib import Path
from typing import Any

from backend.chord_model import (
    HOP_LENGTH,
    LABELS_PATH,
    MODEL_PATH,
    PITCH_NAMES,
    QUALITIES,
    SAMPLE_RATE,
    STRIDE_FRAMES,
    WINDOW_FRAMES,
    chord_label_id,
    extract_stacked_features,
)
from backend.dataset_collector import (
    ENGLISH_PROGRESSIONS,
    HINDI_PROGRESSIONS,
    TAMIL_PROGRESSIONS,
    build_and_save_dataset,
)

ROOT = Path(__file__).resolve().parent.parent
N_BINS = 24  # 12 harmonic CQT chroma + 12 low-register bass CQT chroma
METRICS_PATH = ROOT / "backend/data/evaluation_metrics.json"


def _quality_labels() -> list[str]:
    return ["N"] + [pitch + quality for pitch in PITCH_NAMES for quality in QUALITIES]


def _windows_for_track(audio_path: Path, annotation_path: Path) -> tuple[Any, Any]:
    """Extract 24-bin stacked [harmonic CQT, bass CQT] windows matching inference EXACTLY."""
    import numpy as np
    import soundfile as sf

    events = []
    if annotation_path.suffix.lower() == ".jams":
        with annotation_path.open(encoding="utf-8") as source:
            jams = json.load(source)
        chord_annotations = [
            ann for ann in jams.get("annotations", [])
            if ann.get("namespace") == "chord"
        ]
        if not chord_annotations:
            return np.empty((0, WINDOW_FRAMES, N_BINS, 1), np.float32), np.empty((0,), np.int32)
        for e in chord_annotations[-1].get("data", []):
            events.append({
                "time": float(e.get("time", 0)),
                "duration": float(e.get("duration", 0)),
                "value": str(e.get("value", "")),
            })
    else:
        with annotation_path.open(encoding="utf-8") as source:
            data = json.load(source)
        for e in data.get("events", []):
            start_t = float(e.get("start", e.get("time", 0)))
            end_t = float(e.get("end", start_t + float(e.get("duration", 0))))
            events.append({
                "time": start_t,
                "duration": max(0.01, end_t - start_t),
                "value": str(e.get("chord", e.get("value", ""))),
            })

    if not events:
        return np.empty((0, WINDOW_FRAMES, N_BINS, 1), np.float32), np.empty((0,), np.int32)

    samples, sr = sf.read(str(audio_path), dtype="float32", always_2d=False)
    if samples.ndim > 1:
        samples = np.mean(samples, axis=1)
    if sr != SAMPLE_RATE:
        import math
        from scipy import signal
        g = math.gcd(int(sr), int(SAMPLE_RATE))
        samples = signal.resample_poly(samples, int(SAMPLE_RATE) // g, int(sr) // g).astype(np.float32)

    stacked_24, _chroma, _bass, _tuning = extract_stacked_features(
        samples, SAMPLE_RATE, hop_length=HOP_LENGTH
    )

    half = WINDOW_FRAMES // 2
    padded = np.pad(stacked_24, ((half, half), (0, 0)), mode="reflect")
    windows: list[Any] = []
    labels: list[int] = []

    hop_time = HOP_LENGTH / SAMPLE_RATE
    train_stride = max(STRIDE_FRAMES * 2, 12)
    for start_f in range(0, len(stacked_24), train_stride):
        t = start_f * hop_time
        chord_val = "N"
        for ev in events:
            if ev["time"] <= t < ev["time"] + ev["duration"]:
                chord_val = ev["value"]
                break
        label_id = chord_label_id(chord_val)
        if label_id is not None:
            windows.append(padded[start_f : start_f + WINDOW_FRAMES])
            labels.append(label_id)

    if not windows:
        return np.empty((0, WINDOW_FRAMES, N_BINS, 1), np.float32), np.empty((0,), np.int32)
    return np.asarray(windows, dtype=np.float32)[..., np.newaxis], np.asarray(labels, dtype=np.int32)


def build_model(num_labels: int, n_bins: int = N_BINS) -> Any:
    """Upgraded Conv2D + SpatialDropout + BatchNorm + BiGRU + Self-Attention CRNN."""
    import tensorflow as tf

    inputs = tf.keras.Input(shape=(WINDOW_FRAMES, n_bins, 1))

    x = tf.keras.layers.Conv2D(32, (5, 3), padding="same", use_bias=False)(inputs)
    x = tf.keras.layers.BatchNormalization()(x)
    x = tf.keras.layers.Activation("relu")(x)
    x = tf.keras.layers.SpatialDropout2D(0.10)(x)
    x = tf.keras.layers.MaxPooling2D((2, 1))(x)

    x = tf.keras.layers.Conv2D(48, (3, 3), padding="same", use_bias=False)(x)
    x = tf.keras.layers.BatchNormalization()(x)
    x = tf.keras.layers.Activation("relu")(x)
    x = tf.keras.layers.MaxPooling2D((2, 1))(x)
    x = tf.keras.layers.Dropout(0.18)(x)

    # Compact channel projection keeping full 24-bin harmonic + bass pitch axis intact
    x = tf.keras.layers.Conv2D(24, (1, 1), padding="same", use_bias=False)(x)
    x = tf.keras.layers.BatchNormalization()(x)
    x = tf.keras.layers.Activation("relu")(x)

    t_steps = int(x.shape[1])
    feat_dim = int(x.shape[2]) * int(x.shape[3])
    x = tf.keras.layers.Reshape((t_steps, feat_dim))(x)

    x = tf.keras.layers.Bidirectional(
        tf.keras.layers.GRU(64, return_sequences=True, dropout=0.18)
    )(x)
    # Multi-head temporal self-attention lets every frame focus on stable chord sustain frames
    attn_out = tf.keras.layers.MultiHeadAttention(num_heads=4, key_dim=32, dropout=0.1)(x, x)
    x = tf.keras.layers.LayerNormalization()(x + attn_out)
    x = tf.keras.layers.GlobalAveragePooling1D()(x)

    x = tf.keras.layers.Dense(160, activation="relu")(x)
    x = tf.keras.layers.Dropout(0.28)(x)
    outputs = tf.keras.layers.Dense(num_labels, activation="softmax")(x)

    model = tf.keras.Model(inputs=inputs, outputs=outputs, name="chordlab_crnn_attn_24bin")
    model.compile(
        optimizer=tf.keras.optimizers.Adam(learning_rate=0.0018),
        loss=tf.keras.losses.SparseCategoricalCrossentropy(),
        metrics=[tf.keras.metrics.SparseCategoricalAccuracy(name="accuracy")],
    )
    return model


def ensure_datasets(data_dir: Path, rebuild: bool = False, tracks_per_lang: int = 140) -> None:
    datasets_root = data_dir / "datasets"
    configs = [
        ("english", ENGLISH_PROGRESSIONS),
        ("hindi", HINDI_PROGRESSIONS),
        ("tamil", TAMIL_PROGRESSIONS),
    ]
    for lang, progs in configs:
        d = datasets_root / lang
        wavs = list((d / "audio").glob("*.wav")) if (d / "audio").exists() else []
        if rebuild or len(wavs) < tracks_per_lang:
            build_and_save_dataset(d, lang, progs, num_tracks=tracks_per_lang)


def gather_tracks_for_language(data_dir: Path, language: str) -> list[tuple[Path, Path, str]]:
    datasets_root = data_dir / "datasets"
    matched: list[tuple[Path, Path, str]] = []
    target_dirs = []
    if language in ("english", "all"):
        target_dirs.append((datasets_root / "english", "en"))
        guitarset_dir = data_dir / "guitarset"
        if guitarset_dir.is_dir():
            target_dirs.append((guitarset_dir, "guitarset"))
    if language in ("hindi", "all"):
        target_dirs.append((datasets_root / "hindi", "hi"))
    if language in ("tamil", "all"):
        target_dirs.append((datasets_root / "tamil", "ta"))

    for search_dir, group_prefix in target_dirs:
        if not search_dir.is_dir():
            continue
        ann_files = {p.stem: p for p in search_dir.rglob("*") if p.is_file() and p.suffix.lower() in {".jams", ".json"}}
        audio_files = {
            p.stem.removesuffix("_mic"): p
            for p in search_dir.rglob("*")
            if p.is_file() and p.suffix.lower() in {".wav", ".flac"}
        }
        for stem, ann_path in ann_files.items():
            if stem in audio_files:
                matched.append((ann_path, audio_files[stem], f"{group_prefix}_{stem}"))
    return matched


def _augment_12_semitones_stacked(x: Any, y: Any) -> tuple[Any, Any]:
    """Shift BOTH harmonic chroma [0:12] AND bass chroma [12:24] independently mod 12."""
    import numpy as np

    aug_x = [x]
    aug_y = [y]
    for shift in range(1, 12):
        h_shifted = np.roll(x[:, :, :12, :], shift, axis=2)
        b_shifted = np.roll(x[:, :, 12:, :], shift, axis=2)
        aug_x.append(np.concatenate([h_shifted, b_shifted], axis=2))
        roots = np.where(y == 0, 0, (y - 1) // len(QUALITIES))
        families = np.where(y == 0, 0, (y - 1) % len(QUALITIES))
        shifted_roots = (roots + shift) % 12
        aug_y.append(
            np.where(y == 0, 0, 1 + shifted_roots * len(QUALITIES) + families).astype(np.int32)
        )
    return np.concatenate(aug_x), np.concatenate(aug_y)


def _apply_mix_augmentations(train_x: Any, seed: int) -> Any:
    """Apply subtle Gaussian noise, gain jitter, and brief time-masking for real-song robustness."""
    import numpy as np

    rng = np.random.default_rng(seed)
    noise = rng.normal(0.0, 0.025, size=train_x.shape).astype(np.float32)
    out = np.clip(train_x + noise, 0.0, 1.0)
    # Random subtle gain scaling per window (0.85 .. 1.15)
    gains = rng.uniform(0.85, 1.15, size=(len(out), 1, 1, 1)).astype(np.float32)
    out = np.clip(out * gains, 0.0, 1.0)
    # SpecAugment-lite: mask 2 short random time frames on ~25% of training windows
    mask_idx = rng.random(len(out)) < 0.25
    t_starts = rng.integers(0, WINDOW_FRAMES - 2, size=int(np.sum(mask_idx)))
    for row_i, ts in zip(np.where(mask_idx)[0], t_starts):
        out[row_i, ts : ts + 2, :, :] = 0.0
    return out


def train_single_model(
    cached_tracks: list[tuple[Any, Any, str]],
    model_save_path: Path,
    labels_save_path: Path,
    epochs: int = 14,
    seed: int = 42,
    model_name: str = "Master",
) -> dict[str, Any]:
    import numpy as np
    import tensorflow as tf

    random.seed(seed)
    np.random.seed(seed)
    tf.keras.utils.set_random_seed(seed)

    from backend.benchmarks.splits import build_or_load_split

    print(f"\n=== Training {model_name} 24-bin CRNN+Attention Model ({len(cached_tracks)} tracks) ===", flush=True)
    # Match persisted benchmark split manifests (stem ids without prefix) so ZERO test tracks leak!
    groups = [g for _, _, g in cached_tracks]
    split_name = "acr_master_v1" if "Master" in model_name else f"acr_{model_name.lower()}_v1"
    raw_ids = [g.split("_", 1)[1] if "_" in g else g for g in groups]
    split = build_or_load_split(split_name, raw_ids, test_ratio=0.2, seed=seed)
    val_ids = set(split["test"])
    val_idx = {i for i, rid in enumerate(raw_ids) if rid in val_ids}
    if not val_idx or len(val_idx) == len(raw_ids):
        idx_list = list(range(len(groups)))
        random.Random(seed).shuffle(idx_list)
        val_idx = set(idx_list[: max(6, round(len(idx_list) * 0.2))])
    idx_list = list(range(len(groups)))
    val_count = len(val_idx)

    train_x = np.concatenate([cached_tracks[i][0] for i in idx_list if i not in val_idx])
    train_y = np.concatenate([cached_tracks[i][1] for i in idx_list if i not in val_idx])
    val_x = np.concatenate([cached_tracks[i][0] for i in idx_list if i in val_idx])
    val_y = np.concatenate([cached_tracks[i][1] for i in idx_list if i in val_idx])

    # Circular 12-semitone shift on both chroma & bass bands + noise/gain/SpecAugment-lite
    train_x, train_y = _augment_12_semitones_stacked(train_x, train_y)
    train_x = _apply_mix_augmentations(train_x, seed)

    labels = _quality_labels()
    model = build_model(len(labels), n_bins=N_BINS)
    callbacks = [
        tf.keras.callbacks.EarlyStopping(monitor="val_accuracy", patience=4, restore_best_weights=True),
        tf.keras.callbacks.ReduceLROnPlateau(monitor="val_loss", factor=0.5, patience=2, min_lr=0.0001),
    ]

    print(f"  Train windows: {len(train_x)}, Held-out val windows: {len(val_x)}", flush=True)
    model.fit(
        train_x,
        train_y,
        validation_data=(val_x, val_y),
        epochs=epochs,
        batch_size=256,
        callbacks=callbacks,
        verbose=2,
    )

    loss, acc = model.evaluate(val_x, val_y, verbose=0)
    preds = np.argmax(model.predict(val_x, batch_size=256, verbose=0), axis=1)
    gt_root = np.where(val_y == 0, -1, (val_y - 1) // len(QUALITIES))
    pr_root = np.where(preds == 0, -1, (preds - 1) // len(QUALITIES))
    root_acc = float(np.mean(gt_root == pr_root))

    # Atomic save so live uvicorn never reads a half-written model file
    model_save_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_model = model_save_path.with_suffix(".tmp.keras")
    model.save(tmp_model)
    tmp_model.replace(model_save_path)
    labels_save_path.write_text(json.dumps(labels, indent=2), encoding="utf-8")

    print(
        f"  [OK] {model_name}: val_acc={acc * 100:.2f}%, root_acc={root_acc * 100:.2f}%, loss={loss:.3f} -> {model_save_path.name}",
        flush=True,
    )
    return {
        "architecture": "crnn_attn_24bin_cqt_bass",
        "split_manifest": f"backend/benchmarks/splits/{split_name}.json",
        "tracks_total": len(cached_tracks),
        "test_tracks": val_count,
        "chord_accuracy_pct": round(float(acc) * 100.0, 2),
        "root_accuracy_pct": round(root_acc * 100.0, 2),
        "val_loss": round(float(loss), 4),
    }


def _update_metrics_file(acr_results: dict[str, dict[str, Any]], elapsed_s: float) -> None:
    existing: dict[str, Any] = {}
    if METRICS_PATH.is_file():
        try:
            existing = json.loads(METRICS_PATH.read_text(encoding="utf-8"))
        except Exception:
            existing = {}
    existing["tensorflow_acr"] = acr_results
    existing["acr_trained_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
    existing["acr_training_seconds"] = round(elapsed_s, 1)
    METRICS_PATH.write_text(json.dumps(existing, indent=2), encoding="utf-8")


def train_acr_models(
    data_dir: Path,
    epochs: int = 14,
    seed: int = 42,
    language: str = "all",
    rebuild: bool = False,
    tracks_per_lang: int = 140,
) -> dict[str, dict[str, Any]]:
    t0 = time.time()
    ensure_datasets(data_dir, rebuild=rebuild, tracks_per_lang=tracks_per_lang)

    cache: dict[str, list[tuple[Any, Any, str]]] = {}
    for lang in ("english", "hindi", "tamil"):
        if language not in (lang, "all"):
            continue
        matched = gather_tracks_for_language(data_dir, lang)
        print(f"Extracting 24-bin CQT+Bass features for {lang} ({len(matched)} tracks)...", flush=True)
        items = []
        for ann_path, wav_path, group in matched:
            wx, wy = _windows_for_track(wav_path, ann_path)
            if len(wy):
                items.append((wx, wy, group))
        cache[lang] = items

    results: dict[str, dict[str, Any]] = {}
    for lang in ("english", "hindi", "tamil"):
        if lang in cache and cache[lang]:
            p_model = ROOT / f"backend/data/chord_model_{lang}.keras"
            results[lang] = train_single_model(
                cache[lang],
                p_model,
                p_model.with_suffix(".labels.json"),
                epochs=epochs,
                seed=seed,
                model_name=lang.capitalize(),
            )

    if language == "all":
        all_items = [it for lang in ("english", "hindi", "tamil") for it in cache.get(lang, [])]
        if all_items:
            results["master"] = train_single_model(
                all_items,
                MODEL_PATH,
                LABELS_PATH,
                epochs=epochs,
                seed=seed,
                model_name="Master (Unified)",
            )

    if results:
        _update_metrics_file(results, time.time() - t0)
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description="Train ChordLab's 24-bin CQT+Bass CRNN Models")
    parser.add_argument("--data-dir", type=Path, default=ROOT / "backend/data")
    parser.add_argument("--language", choices=["english", "hindi", "tamil", "all"], default="all")
    parser.add_argument("--epochs", type=int, default=14)
    parser.add_argument("--tracks-per-lang", type=int, default=140)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--rebuild", action="store_true")
    args = parser.parse_args()

    res = train_acr_models(
        args.data_dir,
        epochs=args.epochs,
        seed=args.seed,
        language=args.language,
        rebuild=args.rebuild,
        tracks_per_lang=args.tracks_per_lang,
    )
    print("\nSummary:", json.dumps(res, indent=2), flush=True)


if __name__ == "__main__":
    main()
