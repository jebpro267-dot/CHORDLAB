from __future__ import annotations

import argparse
import json
import os
import random
from pathlib import Path
from typing import Any

from backend.dataset_collector import SAMPLE_RATE, generate_stem_datasets

ROOT = Path(__file__).resolve().parent.parent
STEM_MODEL_PATH = Path(os.getenv("STEM_MODEL_PATH", ROOT / "backend/data/stem_classifier.keras"))
STEM_LABELS_PATH = STEM_MODEL_PATH.with_suffix(".labels.json")
STEM_NAMES = [
    "vocals",
    "piano",
    "drums",
    "bass_guitar",
    "acoustic_guitar",
    "electric_guitar",
    "flute",
    "violin",
    "ukulele",
]
N_MELS = 64
WINDOW_FRAMES = 64
HOP_LENGTH = 512
N_FFT = 2048


def build_stem_classifier(num_classes: int = len(STEM_NAMES)) -> Any:
    """Upgraded BatchNorm Conv2D stem classifier (9 instruments)."""
    import tensorflow as tf

    inputs = tf.keras.Input(shape=(WINDOW_FRAMES, N_MELS, 1))
    x = tf.keras.layers.Conv2D(32, (3, 3), padding="same", use_bias=False)(inputs)
    x = tf.keras.layers.BatchNormalization()(x)
    x = tf.keras.layers.Activation("relu")(x)
    x = tf.keras.layers.MaxPooling2D((2, 2))(x)
    x = tf.keras.layers.SpatialDropout2D(0.15)(x)

    x = tf.keras.layers.Conv2D(64, (3, 3), padding="same", use_bias=False)(x)
    x = tf.keras.layers.BatchNormalization()(x)
    x = tf.keras.layers.Activation("relu")(x)
    x = tf.keras.layers.MaxPooling2D((2, 2))(x)
    x = tf.keras.layers.SpatialDropout2D(0.20)(x)

    x = tf.keras.layers.Conv2D(128, (3, 3), padding="same", use_bias=False)(x)
    x = tf.keras.layers.BatchNormalization()(x)
    x = tf.keras.layers.Activation("relu")(x)
    x = tf.keras.layers.GlobalAveragePooling2D()(x)

    x = tf.keras.layers.Dense(128, activation="relu")(x)
    x = tf.keras.layers.Dropout(0.3)(x)
    outputs = tf.keras.layers.Dense(num_classes, activation="softmax")(x)

    model = tf.keras.Model(inputs=inputs, outputs=outputs, name="chordlab_stem_classifier_v2")
    model.compile(
        optimizer=tf.keras.optimizers.Adam(learning_rate=0.0012),
        loss=tf.keras.losses.SparseCategoricalCrossentropy(),
        metrics=[tf.keras.metrics.SparseCategoricalAccuracy(name="accuracy")],
    )
    return model


def extract_mel_windows(audio_input: Any) -> Any:
    """Extract sliding log-mel spectrogram windows from an audio file or sample array."""
    import librosa
    import numpy as np

    if isinstance(audio_input, np.ndarray):
        samples = audio_input
    else:
        audio_path = Path(audio_input)
        try:
            samples, sr = librosa.load(audio_path, sr=SAMPLE_RATE, mono=True)
        except Exception:
            import soundfile as sf
            samples, sr = sf.read(audio_path, dtype="float32", always_2d=False)
            if samples.ndim > 1:
                samples = np.mean(samples, axis=1)

    if len(samples) < N_FFT:
        return np.empty((0, WINDOW_FRAMES, N_MELS, 1), dtype=np.float32)

    mel = librosa.feature.melspectrogram(
        y=samples,
        sr=SAMPLE_RATE,
        n_fft=N_FFT,
        hop_length=HOP_LENGTH,
        n_mels=N_MELS,
        fmin=20,
        fmax=11000,
    )
    log_mel = librosa.power_to_db(mel, ref=np.max).T  # (frames, N_MELS)

    # Normalize to [0, 1] range approximately
    log_mel = (log_mel + 80.0) / 80.0
    log_mel = np.clip(log_mel, 0.0, 1.0)

    # Slice windows
    windows = []
    stride = 22  # frames stride
    for start in range(0, len(log_mel) - WINDOW_FRAMES + 1, stride):
        windows.append(log_mel[start : start + WINDOW_FRAMES])

    if not windows:
        # Pad if short
        padded = np.pad(log_mel, ((0, max(0, WINDOW_FRAMES - len(log_mel))), (0, 0)), mode="reflect")
        windows.append(padded[:WINDOW_FRAMES])

    return np.asarray(windows, dtype=np.float32)[..., np.newaxis]


def train_stem_classifier(data_dir: Path, epochs: int = 15, seed: int = 42) -> None:
    """Train the deep neural stem classifier on multi-track stem audio."""
    import numpy as np
    import tensorflow as tf

    random.seed(seed)
    np.random.seed(seed)
    tf.keras.utils.set_random_seed(seed)

    stems_dir = data_dir / "stems"
    wav_files_found = list(stems_dir.rglob("*.wav"))
    if not wav_files_found:
        print("Stem audio dataset not found; synthesizing multi-track stem corpus...")
        counts = generate_stem_datasets(stems_dir, num_stems_each=20)
        print("Generated stem datasets:", counts)

    from backend.benchmarks.splits import build_or_load_split

    all_tracks: list[tuple[str, Path, int]] = []
    print("Scanning stem datasets for leak-free track-level split...")
    for class_id, stem_name in enumerate(STEM_NAMES):
        class_dir = stems_dir / stem_name
        files = sorted(class_dir.glob("*.wav"))
        print(f"  Found {len(files)} track(s) for stem '{stem_name}'")
        for f in files:
            all_tracks.append((f"{stem_name}/{f.name}", f, class_id))

    if not all_tracks:
        raise RuntimeError("No stem training data could be extracted")

    split = build_or_load_split(
        "stems_v1",
        [tid for tid, _, _ in all_tracks],
        test_ratio=0.2,
        seed=seed,
    )
    val_set = set(split["test"])

    X_train_list, y_train_list = [], []
    X_val_list, y_val_list = [], []
    for tid, path, class_id in all_tracks:
        windows = extract_mel_windows(path)
        if not len(windows):
            continue
        labels_arr = np.full((len(windows),), class_id, dtype=np.int32)
        if tid in val_set:
            X_val_list.append(windows)
            y_val_list.append(labels_arr)
        else:
            X_train_list.append(windows)
            y_train_list.append(labels_arr)

    if not X_train_list or not X_val_list:
        raise RuntimeError("Insufficient tracks to form non-empty train and validation splits")

    X_train = np.concatenate(X_train_list, axis=0)
    y_train = np.concatenate(y_train_list, axis=0)
    X_val = np.concatenate(X_val_list, axis=0)
    y_val = np.concatenate(y_val_list, axis=0)

    train_idx = np.random.permutation(len(X_train))
    X_train, y_train = X_train[train_idx], y_train[train_idx]

    print(f"Stem training data (track-level split): {len(X_train)} train windows, {len(X_val)} val windows.")

    model = build_stem_classifier(len(STEM_NAMES))
    callbacks = [
        tf.keras.callbacks.EarlyStopping(monitor="val_loss", patience=5, restore_best_weights=True),
        tf.keras.callbacks.ReduceLROnPlateau(monitor="val_loss", factor=0.5, patience=2, min_lr=0.00005),
    ]

    # SpecAugment-lite noise + gain jitter on training mel windows only
    rng = np.random.default_rng(seed)
    X_train_aug = np.clip(X_train + rng.normal(0.0, 0.015, size=X_train.shape).astype(np.float32), 0.0, 1.0)

    print(f"Training upgraded BatchNorm stem classifier for {epochs} epochs...")
    model.fit(
        X_train_aug,
        y_train,
        validation_data=(X_val, y_val),
        epochs=epochs,
        batch_size=32,
        callbacks=callbacks,
        verbose=1,
    )

    loss, acc = model.evaluate(X_val, y_val, verbose=0)
    print(f"Stem model validation accuracy (track-level split): {acc * 100:.2f}%, loss: {loss:.4f}")

    STEM_MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp_model = STEM_MODEL_PATH.with_suffix(".tmp.keras")
    model.save(tmp_model)
    tmp_model.replace(STEM_MODEL_PATH)
    STEM_LABELS_PATH.write_text(json.dumps(STEM_NAMES, indent=2), encoding="utf-8")
    print(f"Successfully saved stem classifier to {STEM_MODEL_PATH}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Train ChordLab's Neural Stem Classifier")
    parser.add_argument("--data-dir", type=Path, default=ROOT / "backend/data", help="Data directory")
    parser.add_argument("--epochs", type=int, default=15, help="Training epochs")
    parser.add_argument("--seed", type=int, default=42, help="Random seed")
    args = parser.parse_args()

    train_stem_classifier(args.data_dir, epochs=args.epochs, seed=args.seed)


if __name__ == "__main__":
    main()
