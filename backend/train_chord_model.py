from __future__ import annotations

import argparse
import json
import random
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
    extract_harmonic_chroma,
)
from backend.dataset_collector import (
    ENGLISH_PROGRESSIONS,
    HINDI_PROGRESSIONS,
    TAMIL_PROGRESSIONS,
    build_and_save_dataset,
)

ROOT = Path(__file__).resolve().parent.parent


def _quality_labels() -> list[str]:
    return ["N"] + [pitch + quality for pitch in PITCH_NAMES for quality in QUALITIES]


def _windows_for_track(audio_path: Path, annotation_path: Path) -> tuple[Any, Any]:
    """Extract harmonic CQT chroma windows matching inference EXACTLY."""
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
            return np.empty((0, WINDOW_FRAMES, 12, 1), np.float32), np.empty((0,), np.int32)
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
        return np.empty((0, WINDOW_FRAMES, 12, 1), np.float32), np.empty((0,), np.int32)

    samples, sr = sf.read(str(audio_path), dtype="float32", always_2d=False)
    if samples.ndim > 1:
        samples = np.mean(samples, axis=1)
    if sr != SAMPLE_RATE:
        import math
        from scipy import signal
        g = math.gcd(int(sr), int(SAMPLE_RATE))
        samples = signal.resample_poly(samples, int(SAMPLE_RATE) // g, int(sr) // g).astype(np.float32)

    chroma, _bass, _tuning = extract_harmonic_chroma(samples, SAMPLE_RATE, hop_length=HOP_LENGTH)

    half = WINDOW_FRAMES // 2
    padded = np.pad(chroma, ((half, half), (0, 0)), mode="reflect")
    windows: list[Any] = []
    labels: list[int] = []

    hop_time = HOP_LENGTH / SAMPLE_RATE
    # Subsample slightly wider stride during training (no redundant overlapping clones!)
    train_stride = max(STRIDE_FRAMES * 2, 12)
    for start_f in range(0, len(chroma), train_stride):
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
        return np.empty((0, WINDOW_FRAMES, 12, 1), np.float32), np.empty((0,), np.int32)
    return np.asarray(windows, dtype=np.float32)[..., np.newaxis], np.asarray(labels, dtype=np.int32)


def build_model(num_labels: int) -> Any:
    """Compact BatchNorm Conv2D + GlobalAveragePooling architecture — faster & less overfit."""
    import tensorflow as tf

    inputs = tf.keras.Input(shape=(WINDOW_FRAMES, 12, 1))
    x = tf.keras.layers.Conv2D(24, (5, 3), padding="same", activation="relu")(inputs)
    x = tf.keras.layers.MaxPooling2D((2, 1))(x)
    x = tf.keras.layers.Dropout(0.15)(x)

    x = tf.keras.layers.Conv2D(48, (3, 3), padding="same", activation="relu")(x)
    x = tf.keras.layers.MaxPooling2D((2, 1))(x)
    x = tf.keras.layers.Dropout(0.18)(x)

    x = tf.keras.layers.Conv2D(64, (3, 3), padding="same", activation="relu")(x)
    # Pool only along time so pitch-class axis (12 semitones) stays 100% preserved!
    x = tf.keras.layers.Reshape((x.shape[1], x.shape[2] * x.shape[3]))(x)
    x = tf.keras.layers.GlobalAveragePooling1D()(x)

    x = tf.keras.layers.Dense(128, activation="relu")(x)
    x = tf.keras.layers.Dropout(0.25)(x)
    outputs = tf.keras.layers.Dense(num_labels, activation="softmax")(x)

    model = tf.keras.Model(inputs=inputs, outputs=outputs, name="chordlab_cqt_acr")
    model.compile(
        optimizer=tf.keras.optimizers.Adam(learning_rate=0.0025),
        loss=tf.keras.losses.SparseCategoricalCrossentropy(),
        metrics=[tf.keras.metrics.SparseCategoricalAccuracy(name="accuracy")],
    )
    return model


def ensure_datasets(data_dir: Path, rebuild: bool = False, tracks_per_lang: int = 75) -> None:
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


def _augment_12_semitones(x: Any, y: Any) -> tuple[Any, Any]:
    import numpy as np

    aug_x = [x]
    aug_y = [y]
    for shift in range(1, 12):
        aug_x.append(np.roll(x, shift, axis=2))
        roots = np.where(y == 0, 0, (y - 1) // len(QUALITIES))
        families = np.where(y == 0, 0, (y - 1) % len(QUALITIES))
        shifted_roots = (roots + shift) % 12
        aug_y.append(
            np.where(y == 0, 0, 1 + shifted_roots * len(QUALITIES) + families).astype(np.int32)
        )
    return np.concatenate(aug_x), np.concatenate(aug_y)


def train_single_model(
    cached_tracks: list[tuple[Any, Any, str]],
    model_save_path: Path,
    labels_save_path: Path,
    epochs: int = 12,
    seed: int = 42,
    model_name: str = "Master",
) -> dict[str, float]:
    import numpy as np
    import tensorflow as tf

    random.seed(seed)
    np.random.seed(seed)
    tf.keras.utils.set_random_seed(seed)

    print(f"\n=== Training {model_name} CQT-ACR Model ({len(cached_tracks)} tracks) ===")
    groups = [g for _, _, g in cached_tracks]
    idx_list = list(range(len(groups)))
    random.Random(seed).shuffle(idx_list)
    val_count = max(4, round(len(idx_list) * 0.2))
    val_idx = set(idx_list[:val_count])

    train_x = np.concatenate([cached_tracks[i][0] for i in idx_list if i not in val_idx])
    train_y = np.concatenate([cached_tracks[i][1] for i in idx_list if i not in val_idx])
    val_x = np.concatenate([cached_tracks[i][0] for i in idx_list if i in val_idx])
    val_y = np.concatenate([cached_tracks[i][1] for i in idx_list if i in val_idx])

    # Pitch-shift augmentation across all 12 semitones + light Gaussian noise jitter
    train_x, train_y = _augment_12_semitones(train_x, train_y)
    rng = np.random.default_rng(seed)
    train_x = np.clip(train_x + rng.normal(0.0, 0.025, size=train_x.shape).astype(np.float32), 0.0, 1.0)

    labels = _quality_labels()
    model = build_model(len(labels))
    callbacks = [
        tf.keras.callbacks.EarlyStopping(monitor="val_accuracy", patience=4, restore_best_weights=True),
        tf.keras.callbacks.ReduceLROnPlateau(monitor="val_loss", factor=0.5, patience=2, min_lr=0.0001),
    ]

    print(f"  Train windows: {len(train_x)}, Held-out val windows: {len(val_x)}")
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
    # Also compute root accuracy on held-out windows
    preds = np.argmax(model.predict(val_x, batch_size=256, verbose=0), axis=1)
    gt_root = np.where(val_y == 0, -1, (val_y - 1) // len(QUALITIES))
    pr_root = np.where(preds == 0, -1, (preds - 1) // len(QUALITIES))
    root_acc = float(np.mean(gt_root == pr_root))

    model_save_path.parent.mkdir(parents=True, exist_ok=True)
    model.save(model_save_path)
    labels_save_path.write_text(json.dumps(labels, indent=2), encoding="utf-8")
    print(f"  [OK] {model_name}: val_acc={acc * 100:.2f}%, root_acc={root_acc * 100:.2f}%, loss={loss:.3f} -> {model_save_path.name}")
    return {
        "test_tracks": val_count,
        "chord_accuracy_pct": round(float(acc) * 100.0, 2),
        "root_accuracy_pct": round(root_acc * 100.0, 2),
        "val_loss": round(float(loss), 4),
    }


def train_acr_models(data_dir: Path, epochs: int = 12, seed: int = 42, language: str = "all", rebuild: bool = False, tracks_per_lang: int = 75) -> dict[str, dict[str, float]]:
    ensure_datasets(data_dir, rebuild=rebuild, tracks_per_lang=tracks_per_lang)

    # Extract CQT features ONCE per track and reuse across language + Master models!
    cache: dict[str, list[tuple[Any, Any, str]]] = {}
    for lang in ("english", "hindi", "tamil"):
        if language not in (lang, "all"):
            continue
        matched = gather_tracks_for_language(data_dir, lang)
        print(f"Extracting harmonic CQT features for {lang} ({len(matched)} tracks)...")
        items = []
        for ann_path, wav_path, group in matched:
            wx, wy = _windows_for_track(wav_path, ann_path)
            if len(wy):
                items.append((wx, wy, group))
        cache[lang] = items

    results: dict[str, dict[str, float]] = {}
    for lang in ("english", "hindi", "tamil"):
        if lang in cache and cache[lang]:
            p_model = ROOT / f"backend/data/chord_model_{lang}.keras"
            results[lang] = train_single_model(cache[lang], p_model, p_model.with_suffix(".labels.json"), epochs=epochs, seed=seed, model_name=lang.capitalize())

    if language == "all":
        all_items = [it for lang in ("english", "hindi", "tamil") for it in cache.get(lang, [])]
        if all_items:
            results["master"] = train_single_model(all_items, MODEL_PATH, LABELS_PATH, epochs=epochs, seed=seed, model_name="Master (Unified)")

    return results


def main() -> None:
    parser = argparse.ArgumentParser(description="Train ChordLab's CQT-ACR TensorFlow Models")
    parser.add_argument("--data-dir", type=Path, default=ROOT / "backend/data")
    parser.add_argument("--language", choices=["english", "hindi", "tamil", "all"], default="all")
    parser.add_argument("--epochs", type=int, default=12)
    parser.add_argument("--tracks-per-lang", type=int, default=75)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--rebuild", action="store_true")
    args = parser.parse_args()

    res = train_acr_models(args.data_dir, epochs=args.epochs, seed=args.seed, language=args.language, rebuild=args.rebuild, tracks_per_lang=args.tracks_per_lang)
    print("\nSummary:", json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
